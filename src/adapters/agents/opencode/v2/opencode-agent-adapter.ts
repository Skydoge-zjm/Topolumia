import type { FormInfo, FormInfo1, ModelRef, OpenCodeClient, SessionMessageInfo, SessionMessageAssistant, SessionInfo } from "@opencode/client";
import { randomBytes } from "node:crypto";
import type { AgentProfile, AgentDriverOptions, AgentStartInput, AgentPromptInput, AgentTurnResult, DriverEvent } from "../../../../domain/agents/agent-types.js";
import type { AgentModelCatalog } from "../../../../domain/agents/agent-model-catalog.js";
import type { AgentQuestionAnswers, AgentQuestionRequest } from "../../../../domain/agents/agent-question.js";
import { AgentAdapter } from "../../shared/agent-adapter.js";
import { contentToText } from "../../shared/agent-driver.js";
import { promptImages } from "../../shared/prompt-images.js";
import { AppError } from "../../../../lib/errors.js";
import { OpenCodeV2Server, openCodeV2Error } from "./opencode-server.js";
import { readOpenCodeV2Catalog, openCodeV2ModelRef } from "./opencode-catalog.js";
import { bindOpenCodeV2Mcp } from "./opencode-mcp.js";
import { setOpenCodeV2Instructions } from "./opencode-instructions.js";
import { OpenCodeV2Permissions, openCodeV2Permissions } from "./opencode-permissions.js";
import { OpenCodeV2EventStream, type OpenCodeV2Event } from "./opencode-event-stream.js";
import { OpenCodeV2Trace } from "./opencode-trace.js";
import { readOpenCodeV2Messages, openCodeV2Parents, sameOpenCodeV2Directory } from "./opencode-history.js";
import { commandArguments, normalizeAgentCommandName, openCodeAgentCommands, type AgentCommand, type AgentCommandInput, type AgentCommandResult } from "../../../../domain/agents/agent-commands.js";

interface Options extends AgentDriverOptions { serverFactory?: () => OpenCodeV2Server }
interface Turn {
  id: string; messageID: string; accepted: boolean; cancelled: boolean; terminal?: "succeeded" | "failed" | "interrupted";
  resolve: (result: AgentTurnResult) => void; reject: (error: Error) => void; abort: AbortController;
  cancelTimer?: ReturnType<typeof setTimeout>; abortSent?: boolean;
  kind?: "compact" | "command"; nativeLinked?: boolean; baseline?: Set<string>; compactionCompleted?: boolean; failure?: Error;
}

export class OpenCodeV2AgentAdapter extends AgentAdapter {
  private server: OpenCodeV2Server;
  private client?: OpenCodeClient;
  private catalog?: AgentModelCatalog;
  private trace: OpenCodeV2Trace;
  private stream?: OpenCodeV2EventStream;
  private permissions?: OpenCodeV2Permissions;
  private forms = new Map<string, AgentQuestionRequest>();
  private turn?: Turn;
  private userTurns = new Map<string, string>();
  private parents = new Map<string, string>();
  private cwd: string;
  private reconcileTask?: Promise<void>;
  private reconcileAgain = false;
  private closeTask?: Promise<void>;
  private availableCommands = new Set<string>();
  nativeSessionId: string | null = null;
  closed = false;

  constructor(profile: AgentProfile, options: Options = {}) {
    super(profile, options);
    this.server = options.serverFactory?.() ?? new OpenCodeV2Server();
    this.cwd = options.cwd ?? process.cwd();
    this.trace = new OpenCodeV2Trace(event => this.emit(event), model => this.contextLimit(model));
  }

  private emit(event: DriverEvent): void {
    this.onEvent({ ...event, payload: { ...event.payload, nativeSessionId: this.nativeSessionId } });
  }

  private contextLimit(model: ModelRef): number | undefined {
    return this.catalog?.models.find(choice => choice.id === model.providerID + "/" + model.id)?.contextWindow;
  }

  async start(input: AgentStartInput = {}) {
    this.cwd = input.cwd ?? this.cwd;
    try {
      this.client = await this.server.start(this.profile, this.cwd, {}, () => this.retire(new Error("原生服务已退出。")), this.options.env);
      if (this.closed) throw new AppError("OPENCODE_V2_CLOSED", "OpenCode 2 会话已关闭。", { status: 409 });
      if (input.researchMcp) await bindOpenCodeV2Mcp(this.client, this.cwd, input.researchMcp);
      this.catalog = await readOpenCodeV2Catalog(this.client, this.cwd, this.profile.model ?? undefined);
      const permissions = openCodeV2Permissions(this.profile, input.researchMcp?.name);
      const session = input.resumeThreadId ? await this.client.session.get({ sessionID: input.resumeThreadId }) : await this.client.session.create({
        title: "Topolumia", location: { directory: this.cwd }, permissions,
        model: openCodeV2ModelRef(this.catalog, this.catalog.model!, this.profile.reasoningEffort),
      });
      this.validateSession(session);
      this.nativeSessionId = session.id;
      if (input.resumeThreadId) await this.client.session.update({ sessionID: session.id, permissions });
      await setOpenCodeV2Instructions(this.client, session.id, input.developerInstructions ?? "");
      this.permissions = new OpenCodeV2Permissions(this.client, session.id, event => this.emit(event));
      if (input.resumeThreadId) this.indexHistory(await readOpenCodeV2Messages(this.client, session.id));
      this.stream = new OpenCodeV2EventStream(this.client, session.id, event => this.handle(event),
        async () => { await this.reconcile(); await this.permissions?.sync(this.turn?.id ?? null); await this.syncForms(); },
        error => this.retire(error), () => this.emit({ type: "connection.status", payload: { status: "reconnecting" } }));
      await this.stream.start();
      return { nativeSessionId: session.id, model: this.catalog.model,
        capabilities: { streaming: true, tools: true, permissions: true, session: { resume: true, sync: true },
          approval: { interactive: true, policy: this.profile.approvalPolicy ?? "on-request" } },
        agentInfo: { name: "OpenCode 2", version: this.server.version, transport: "opencode-v2-http-sse" }, authMethods: [] };
    } catch (error) { await this.close(); throw openCodeV2Error(error); }
  }

  private validateSession(session: SessionInfo): void {
    if (!session?.id || !session.location || !sameOpenCodeV2Directory(session.location.directory, this.cwd)) throw new AppError("OPENCODE_SESSION_DIRECTORY_MISMATCH", "OpenCode 2 原生会话不属于当前项目目录。", { status: 409 });
  }

  private selectedModel(input: Pick<AgentPromptInput, "model" | "reasoningEffort">) {
    return openCodeV2ModelRef(this.catalog!, input.model || this.catalog!.model!, input.reasoningEffort || this.profile.reasoningEffort);
  }

  async prompt(input: AgentPromptInput): Promise<AgentTurnResult> {
    if (!this.client || !this.nativeSessionId || this.closed) throw new AppError("OPENCODE_NOT_READY", "OpenCode 2 会话未连接。", { status: 409 });
    if (this.turn) throw new AppError("AGENT_TURN_ACTIVE", "当前会话已有运行中的任务。", { status: 409 });
    const model = this.selectedModel(input);
    const { turn, result } = this.createTurn(input.turnId);
    this.turn = turn;
    this.linkInput(turn, turn.messageID);
    const messageID = turn.messageID;
    let submitted = false;
    try {
      const images = await promptImages(input.content);
      if (this.turn !== turn) return result;
      if (turn.cancelled) { this.settle({ stopReason: "cancelled" }); return result; }
      await this.client.session.switchModel({ sessionID: this.nativeSessionId, model }, { signal: turn.abort.signal });
      if (turn.cancelled) { this.settle({ stopReason: "cancelled" }); return result; }
      submitted = true;
      const admitted = await this.client.session.prompt({ sessionID: this.nativeSessionId, id: messageID, text: contentToText(input.content),
        files: images.map(image => ({ uri: `data:${image.mimeType};base64,${image.data}`, source: { type: "inline" as const }, name: image.name })),
        metadata: { topolumiaTurnId: input.turnId }, delivery: "queue" }, { signal: turn.abort.signal });
      if (admitted.id !== messageID) throw new Error("原生消息标识不匹配。");
      if (this.turn === turn) { turn.accepted = true; if (turn.cancelled) this.cancel(); }
      await this.reconcile();
    } catch (error) {
      if (this.turn === turn) { this.settle(undefined, openCodeV2Error(error)); if (submitted) void this.close(); }
    }
    return result;
  }

  private createTurn(id: string, kind?: Turn["kind"]) {
    const messageID = `msg_${Date.now().toString(16).padStart(12, "0")}${randomBytes(8).toString("hex")}`;
    let resolve!: Turn["resolve"], reject!: Turn["reject"];
    const result = new Promise<AgentTurnResult>((accept, fail) => { resolve = accept; reject = fail; });
    void result.catch(() => {});
    const turn: Turn = { id, kind, messageID, nativeLinked: kind !== "command", accepted: false, cancelled: false, resolve, reject, abort: new AbortController() };
    return { turn, result };
  }

  private linkInput(turn: Turn, messageID: string): void {
    turn.messageID = messageID; turn.nativeLinked = true;
    this.userTurns.set(messageID, turn.id);
    this.parents.set("current", messageID);
    this.emit({ type: "turn.native-linked", turnId: turn.id, payload: { nativeMessageId: messageID } });
  }

  async listCommands(): Promise<AgentCommand[]> {
    const commands = structuredClone(openCodeAgentCommands);
    if (!this.client) return commands;
    try {
      const discovered = await this.client.command.list({ location: { directory: this.cwd } });
      for (const command of discovered.data ?? []) if (command.name && !commands.some(item => item.name === command.name))
        commands.push({ name: command.name, label: `/${command.name}`, description: command.description ?? "OpenCode 自定义命令。", source: "custom", execution: "native", risk: "workspace" });
    } catch { /* Command discovery is optional for runtimes without project commands. */ }
    this.availableCommands = new Set(commands.map(command => command.name));
    return commands;
  }

  async executeCommand(input: AgentCommandInput): Promise<AgentCommandResult> {
    const name = normalizeAgentCommandName(input.name);
    if (!openCodeAgentCommands.some(command => command.name === name) && !this.availableCommands.has(name))
      throw new AppError("AGENT_COMMAND_UNSUPPORTED", "当前 OpenCode 2 会话不支持该命令。", { status: 422 });
    if (!this.client || !this.nativeSessionId || this.closed)
      throw new AppError("OPENCODE_NOT_READY", "OpenCode 2 会话未连接。", { status: 409 });
    if (this.turn) throw new AppError("AGENT_COMMAND_BUSY", "OpenCode 2 当前已有运行中的回合。", { status: 409 });
    const args = commandArguments(input.arguments);
    if (name === "compact" || !openCodeAgentCommands.some(command => command.name === name)) {
      const model = this.selectedModel(input);
      const { turn, result } = this.createTurn(input.id ?? `command_${Date.now()}`, name === "compact" ? "compact" : "command");
      this.turn = turn;
      if (turn.nativeLinked) this.linkInput(turn, turn.messageID);
      let submitted = false;
      try {
        if (turn.kind === "command") turn.baseline = new Set((await readOpenCodeV2Messages(this.client, this.nativeSessionId)).map(message => message.id));
        if (this.turn !== turn) return { stopReason: "cancelled" };
        if (turn.cancelled) { this.settle({ stopReason: "cancelled" }); return { stopReason: "cancelled" }; }
        await this.client.session.switchModel({ sessionID: this.nativeSessionId, model }, { signal: turn.abort.signal });
        if (this.turn !== turn) return { stopReason: "cancelled" };
        if (turn.cancelled) { this.settle({ stopReason: "cancelled" }); return { stopReason: "cancelled" }; }
        submitted = true;
        if (name === "compact") {
          const admitted = await this.client.session.compact({ sessionID: this.nativeSessionId, id: turn.messageID, delivery: "queue" }, { signal: turn.abort.signal });
          if (admitted.id !== turn.messageID) throw new Error("原生压缩标识不匹配。");
        } else await this.client.session.command({ sessionID: this.nativeSessionId, name, text: args, delivery: "queue" }, { signal: turn.abort.signal });
        if (this.turn === turn) { turn.accepted = true; if (turn.cancelled) this.cancel(); }
        await this.reconcile();
      } catch (error) {
        if (this.turn === turn) { this.settle(undefined, openCodeV2Error(error)); if (submitted) void this.close(); }
      }
      const completed = await result;
      return { ...completed, nativeSessionId: this.nativeSessionId,
        stopReason: completed.stopReason === "cancelled" || completed.stopReason === "incomplete" ? completed.stopReason : "end_turn" };
    } else if (name === "undo" || name === "redo") {
      const [session, messages] = await Promise.all([
        this.client.session.get({ sessionID: this.nativeSessionId }), readOpenCodeV2Messages(this.client, this.nativeSessionId),
      ]);
      const boundary = session.revert?.messageID;
      const cursor = boundary ? messages.findIndex(message => message.id === boundary) : messages.length;
      if (cursor < 0) throw new AppError("AGENT_COMMAND_INVALID", "无法定位当前撤销位置，请同步会话后重试。", { status: 409 });
      if (name === "redo" && !boundary) throw new AppError("AGENT_COMMAND_INVALID", "当前会话没有可恢复的消息。", { status: 422 });
      const target = name === "undo" ? messages.slice(0, cursor).reverse().find(message => message.type === "user")
        : messages.slice(cursor + 1).find(message => message.type === "user");
      if (target) await this.client.session.revert.stage({ sessionID: this.nativeSessionId, messageID: target.id, files: true });
      else if (name === "redo") await this.client.session.revert.clear({ sessionID: this.nativeSessionId });
      else throw new AppError("AGENT_COMMAND_INVALID", "当前会话没有可撤销的消息。", { status: 422 });
    } else if (name === "fork") {
      return this.forkSession();
    }
    return { stopReason: "end_turn", nativeSessionId: this.nativeSessionId };
  }

  private async forkSession(): Promise<AgentCommandResult> {
    let nextStream: OpenCodeV2EventStream | undefined;
    try {
      const client = this.client!;
      const forked = await client.session.fork({ sessionID: this.nativeSessionId! });
      this.validateSession(forked);
      const check = () => { if (this.closed) throw new AppError("OPENCODE_V2_CLOSED", "OpenCode 2 会话已关闭。", { status: 409 }); };
      check();
      const messages = await readOpenCodeV2Messages(client, forked.id);
      check();
      const permissions = new OpenCodeV2Permissions(client, forked.id, event => this.emit(event));
      const current = () => !this.closed && this.nativeSessionId === forked.id;
      let streamError: unknown;
      nextStream = new OpenCodeV2EventStream(client, forked.id, event => { if (current()) this.handle(event); },
        async () => { if (current()) { await this.reconcile(); await permissions.sync(this.turn?.id ?? null); await this.syncForms(); } },
        error => { streamError = error; if (current()) this.retire(error); },
        () => { if (current()) this.emit({ type: "connection.status", payload: { status: "reconnecting" } }); });
      await nextStream.start();
      check();
      if (streamError) throw streamError;
      await this.stream?.close();
      check();
      if (streamError) throw streamError;
      this.userTurns.clear();
      this.parents.clear();
      this.indexHistory(messages);
      this.permissions = permissions;
      this.stream = nextStream;
      this.nativeSessionId = forked.id;
      return { stopReason: "end_turn", nativeSessionId: forked.id };
    } catch (error) {
      await nextStream?.close().catch(() => {});
      this.retire(error);
      await this.close();
      throw openCodeV2Error(error);
    }
  }

  private handle(event: OpenCodeV2Event): void {
    if (this.closed) return;
    if (event.type === "permission.asked") { this.permissions?.asked(event.data, this.turn?.id ?? null); return; }
    if (event.type === "permission.replied") { this.permissions?.replied(event.data.requestID, event.data.reply); return; }
    if (event.type === "form.created") {
      this.showForm(event.data.form);
      return;
    }
    if (event.type === "form.replied" || event.type === "form.cancelled") {
      this.finishForm(event.data.id, event.type === "form.replied"
        ? { status: "answered", answers: this.formAnswers(event.data.answer) }
        : { status: "skipped" });
      return;
    }
    if (event.type === "session.inbox.delivered" || event.type === "session.inbox.enqueued") {
      const turn = this.turn;
      if (turn?.kind === "command" && !turn.nativeLinked && !turn.baseline?.has(event.data.inboxID)) this.linkInput(turn, event.data.inboxID);
      if (turn?.kind === "command" && turn.messageID === event.data.inboxID) { turn.accepted = true; if (turn.cancelled) this.cancel(); }
      if (this.userTurns.has(event.data.inboxID)) this.parents.set("current", event.data.inboxID);
    }
    const messageID = "assistantMessageID" in event.data && typeof event.data.assistantMessageID === "string" ? event.data.assistantMessageID
      : "messageID" in event.data && typeof event.data.messageID === "string" ? event.data.messageID : undefined;
    const parent = messageID ? this.parents.get(messageID) ?? this.turn?.messageID ?? this.parents.get("current") : this.turn?.messageID;
    if (messageID && parent) this.parents.set(messageID, parent);
    const turnId = parent ? this.userTurns.get(parent) ?? null : null;
    if (turnId) this.trace.event(event, turnId, parent);
    const turn = this.turn;
    if (!turn) return;
    if (turn.kind === "compact" && event.type === "session.compaction.ended" && event.data.reason === "manual") turn.compactionCompleted = true;
    if (turn.kind === "compact" && event.type === "session.compaction.failed" && (!event.data.inputID || event.data.inputID === turn.messageID)) turn.failure = openCodeV2Error(event.data.error);
    if (turn.kind === "compact" && ["session.compaction.ended", "session.compaction.failed"].includes(event.type) && turn.accepted)
      void this.reconcile().catch(error => this.retire(error));
    if (event.type === "session.execution.failed") { this.settle(undefined, openCodeV2Error(event.data.error)); return; }
    if (event.type === "session.execution.succeeded" || event.type === "session.execution.interrupted") {
      turn.terminal = event.type === "session.execution.succeeded" ? "succeeded" : "interrupted";
      if (turn.accepted) void this.reconcile().catch(error => this.retire(error));
    }
  }

  private indexHistory(messages: SessionMessageInfo[]): Map<string, string> {
    const parents = openCodeV2Parents(messages);
    for (const message of messages) {
      if (message.type === "user" && typeof message.metadata?.topolumiaTurnId === "string") this.userTurns.set(message.id, message.metadata.topolumiaTurnId);
      const parent = parents.get(message.id); if (parent) this.parents.set(message.id, parent);
    }
    return parents;
  }

  private reconcile(): Promise<void> {
    if (this.reconcileTask) { this.reconcileAgain = true; return this.reconcileTask; }
    const pending = (async () => { do { this.reconcileAgain = false; await this.reconcileNow(); } while (this.reconcileAgain && !this.closed); })().finally(() => { if (this.reconcileTask === pending) this.reconcileTask = undefined; });
    this.reconcileTask = pending; return pending;
  }

  private async reconcileNow(): Promise<void> {
    const turn = this.turn;
    if (!turn || !this.client || !this.nativeSessionId) return;
    const [messages, active] = await Promise.all([readOpenCodeV2Messages(this.client, this.nativeSessionId), this.client.session.active()]);
    if (this.turn !== turn) return;
    const idle = !active[this.nativeSessionId];
    if (turn.kind === "compact") {
      const compaction = messages.find(message => message.id === turn.messageID && message.type === "compaction");
      if (compaction?.type === "compaction") {
        if (compaction.status === "completed") turn.compactionCompleted = true;
        if (compaction.status === "failed") turn.failure = openCodeV2Error(compaction.error);
      }
      if (turn.accepted && idle && (turn.compactionCompleted || turn.failure || turn.terminal)) {
        this.settle({ stopReason: turn.cancelled || turn.terminal === "interrupted" ? "cancelled" : "end_turn" }, turn.cancelled ? undefined : turn.failure);
      }
      return;
    }
    if (turn.kind === "command" && !turn.nativeLinked) {
      const admitted = messages.find(message => message.type === "user" && !turn.baseline?.has(message.id));
      if (admitted) this.linkInput(turn, admitted.id);
      else if (turn.accepted && idle) { this.settle({ stopReason: turn.cancelled ? "cancelled" : "end_turn" }); return; }
    }
    const parents = this.indexHistory(messages);
    const current = messages.filter(message => parents.get(message.id) === turn.messageID);
    for (const message of current) if (message.type === "assistant" && message.time.completed) this.trace.message(message, turn.id, turn.messageID);
    const error = current.find((message): message is SessionMessageAssistant => message.type === "assistant" && Boolean(message.error));
    if (error?.error && !turn.cancelled) { this.settle(undefined, openCodeV2Error(error.error)); return; }
    const completed = current.some(message => message.type === "assistant" && message.time.completed && message.finish !== "tool-calls");
    if (turn.accepted && current.some(message => message.id === turn.messageID) && idle && (completed || turn.cancelled || turn.terminal)) {
      const session = await this.client.session.get({ sessionID: this.nativeSessionId });
      if (this.turn !== turn) return;
      this.trace.session(session, turn.id);
      this.settle({ stopReason: turn.cancelled || turn.terminal === "interrupted" ? "cancelled" : current.some(message => message.type === "assistant" && message.finish === "length") ? "incomplete" : "end_turn" });
    }
  }

  async resolvePermission(requestId: string, optionId: string | null, cancelled = false): Promise<void> {
    if (!this.permissions) throw new AppError("AGENT_APPROVAL_NOT_FOUND", "审批请求已失效。", { status: 404 });
    await this.permissions.reply(requestId, optionId, cancelled);
  }

  private showForm(form: FormInfo | FormInfo1) {
    const turn = this.turn;
    if (this.forms.has(form.id)) return;
    if (!turn || turn.cancelled) {
      void this.client!.session.form.cancel({
        sessionID: this.nativeSessionId!, formID: form.id, message: "当前回合已结束。",
      }).catch(() => {});
      return;
    }
    const fields = form.fields.filter(field => !("hidden" in field && field.hidden));
    const supported = fields.filter(field => field.type === "string" || field.type === "multiselect");
    if (!supported.length || supported.length !== fields.length || supported.some(field => field.when?.length)) {
      void this.client!.session.form.cancel({
        sessionID: this.nativeSessionId!, formID: form.id, message: "Topolumia 暂不支持此表单类型。",
      }).catch(error => this.retire(error));
      this.emit({ type: "agent.question.unsupported", turnId: turn.id, payload: {} });
      return;
    }
    const questions = supported.map(field => ({
      id: field.key,
      text: field.description || field.title || field.key,
      options: (field.options ?? []).map(({ value, label, description }) => ({ value, label, description })),
      multiple: field.type === "multiselect", allowCustom: field.custom,
      required: field.required,
      ...(field.type === "multiselect" ? { minChoices: field.minItems, maxChoices: field.maxItems } : {}),
    }));
    const question = { requestId: form.id, title: form.title, questions, blocking: true, turnId: turn.id };
    this.forms.set(form.id, question);
    this.emit({ type: "question.requested", turnId: turn.id, payload: { question } });
  }

  private formAnswers(answer: Record<string, unknown>): AgentQuestionAnswers {
    return Object.fromEntries(Object.entries(answer).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, [value]]] :
        Array.isArray(value) && value.every(item => typeof item === "string") ? [[key, value]] : []));
  }

  private finishForm(requestId: string, payload: { status: "answered" | "skipped" | "expired"; answers?: AgentQuestionAnswers }) {
    const question = this.forms.get(requestId);
    if (!question) return;
    this.forms.delete(requestId);
    this.emit({ type: "question.resolved", turnId: question.turnId, payload: { requestId, ...payload } });
  }

  private async syncForms() {
    const turn = this.turn;
    if (!turn || turn.cancelled || !this.client || !this.nativeSessionId) return;
    const formApi = this.client.session.form;
    const sessionID = this.nativeSessionId;
    const pending = await formApi.list({ sessionID });
    if (this.turn !== turn) return;
    for (const form of pending) this.showForm(form);
    const pendingIds = new Set(pending.map(form => form.id));
    for (const id of this.forms.keys()) {
      if (pendingIds.has(id)) continue;
      const detail = await formApi.get({ sessionID, formID: id }).catch(() => null);
      if (this.turn !== turn) return;
      const state = detail?.state;
      this.finishForm(id, state?.status === "answered" ? { status: "answered", answers: this.formAnswers(state.answer) }
        : { status: "expired" });
    }
  }

  async resolveQuestion(request: AgentQuestionRequest, answers: AgentQuestionAnswers | null) {
    if (!this.forms.has(request.requestId) || !this.client || !this.nativeSessionId)
      throw new AppError("AGENT_QUESTION_NOT_FOUND", "OpenCode 2 问题已失效。", { status: 404 });
    const formApi = this.client.session.form;
    const form = { sessionID: this.nativeSessionId, formID: request.requestId };
    try {
      if (answers === null) {
        await formApi.cancel({ ...form, message: "用户跳过了这组问题。" });
        this.finishForm(request.requestId, { status: "skipped" });
      } else {
        const answer = Object.fromEntries(request.questions.flatMap(question => {
          const values = answers[question.id];
          return values?.length ? [[question.id, question.multiple ? values : values[0]]] : [];
        }));
        await formApi.reply({ ...form, answer });
        this.finishForm(request.requestId, { status: "answered", answers });
      }
    } catch (error) { throw openCodeV2Error(error); }
  }

  cancel(): void {
    const turn = this.turn;
    if (!turn || !this.client || !this.nativeSessionId) return;
    turn.cancelled = true;
    if (!turn.cancelTimer) { turn.cancelTimer = setTimeout(() => this.retire(new Error("停止请求超时，运行实例已关闭。")), 5_000); turn.cancelTimer.unref?.(); }
    if (!turn.accepted || turn.abortSent) return;
    turn.abortSent = true;
    // Admission can return before execution starts. Remove any parked input before interrupting.
    const sessionID = this.nativeSessionId;
    void this.client.session.inbox.cancel({ sessionID, inboxID: turn.messageID }, { signal: AbortSignal.timeout(5_000) })
      .then(() => this.client!.session.interrupt({ sessionID }, { signal: AbortSignal.timeout(5_000) }))
      .then(() => { if (this.turn === turn) this.settle({ stopReason: "cancelled" }); }).catch(error => this.retire(error));
  }

  async readSnapshot({ nativeSessionId = this.nativeSessionId }: { nativeSessionId?: string | null } = {}) {
    if (!nativeSessionId) throw new AppError("AGENT_SESSION_SOURCE_NOT_FOUND", "没有找到 OpenCode 2 原生会话。", { status: 404 });
    let temporary: OpenCodeV2Server | undefined;
    try {
      const client = this.client && !this.closed ? this.client : await (temporary = new OpenCodeV2Server()).start(this.profile, this.cwd, {}, undefined, this.options.env);
      const [session, messages] = await Promise.all([client.session.get({ sessionID: nativeSessionId }), readOpenCodeV2Messages(client, nativeSessionId)]);
      this.validateSession(session);
      const parents = this.indexHistory(messages), events: DriverEvent[] = [];
      const trace = new OpenCodeV2Trace(event => events.push({ ...event, payload: { ...event.payload, nativeSessionId } }));
      for (const message of messages) {
        const parent = parents.get(message.id), turnId = parent ? this.userTurns.get(parent) ?? null : null;
        if (message.type === "user") events.push({ type: "user.message", turnId, payload: { nativeItemId: message.id, nativeParentId: message.id, text: message.text } });
        trace.message(message, turnId, parent);
      }
      trace.session(session, null);
      return { format: "agent-native-events.v1", syncedAt: new Date().toISOString(), events, native: { session, messages } };
    } catch (error) { throw openCodeV2Error(error); }
    finally { await temporary?.close(); }
  }

  private settle(result?: AgentTurnResult, error?: Error): void {
    const turn = this.turn; if (!turn) return;
    this.turn = undefined; clearTimeout(turn.cancelTimer); turn.abort.abort();
    this.permissions?.clear(result?.stopReason === "cancelled");
    this.forms.clear();
    if (error) turn.reject(error); else turn.resolve(result ?? { stopReason: "cancelled" });
  }

  private retire(error: unknown): void {
    if (this.closed) return;
    this.settle(undefined, openCodeV2Error(error));
    this.emit({ type: "driver.process.closed", payload: { expected: false } });
    void this.close();
  }

  close(): Promise<void> {
    if (this.closeTask) return this.closeTask;
    const turn = this.turn;
    this.closed = true; this.settle({ stopReason: "cancelled" });
    this.closeTask = (async () => {
      if (turn?.accepted && this.client && this.nativeSessionId) {
        try {
          await this.client.session.inbox.cancel({ sessionID: this.nativeSessionId, inboxID: turn.messageID }, { signal: AbortSignal.timeout(2_000) });
          await this.client.session.interrupt({ sessionID: this.nativeSessionId }, { signal: AbortSignal.timeout(2_000) });
        } catch { /* The owned process is stopped below even if it no longer responds. */ }
      }
      await this.server.close(); await this.stream?.close();
    })();
    return this.closeTask;
  }
}
