import type { AgentProfile, AgentDriverOptions, AgentStartInput, AgentPromptInput, AgentTurnResult } from "../../../domain/agents/agent-types.js";
import { randomUUID } from "node:crypto";
import { codexMessageSchema, type CodexMessage, type CodexItem, type CodexParams, type CodexTurn } from "../shared/native-protocol.js";
import type { ProcessCloseDetail } from "../shared/jsonl-process.js";
import { AppError } from "../../../lib/errors.js";
import { codexMcpConfig } from "../../../agent/research-mcp-binding.js";
import { codexReasoningParts } from "./codex-reasoning.js";
import { AgentDriver, errorFromMessage, normalizeStopReason } from "../shared/agent-driver.js";
import { JsonlProcess } from "../shared/jsonl-process.js";
import { codexApproval } from "./codex-approvals.js";
import { codexAsyncQuestionReply, codexAsyncQuestions, codexInputQuestions } from "./codex-questions.js";
import type { AgentQuestionAnswers, AgentQuestionRequest } from "../../../domain/agents/agent-question.js";
import { contextWindowUsage, type AgentUsageSnapshot } from "../../../domain/agents/agent-usage.js";
import { codexConfigurationArgs } from "../../../services/agents/configuration/native-format.js";
import { mergeNativeConfig } from "../shared/native-config.js";
import { codexAgentCommands, normalizeAgentCommandName, commandArguments, type AgentCommand, type AgentCommandInput, type AgentCommandResult } from "../../../domain/agents/agent-commands.js";

const CODEX_CLIENT_VERSION = "0.1.0";

function isCodexToolItem(item: CodexItem) {
  const type = String(item?.type ?? "").toLowerCase();
  return ["commandexecution", "filechange", "mcptoolcall", "dynamictoolcall", "collabagenttoolcall", "subagentactivity", "websearch", "imageview", "imagegeneration"].includes(type);
}

function codexToolStatus(value: unknown) {
  const status = String(value ?? "").toLowerCase();
  if (["failed", "declined", "error"].includes(status)) return "failed";
  return "completed";
}

async function readCodexHistory(processRef: JsonlProcess, threadId: string) {
  const thread = await processRef.request<{ thread?: { id?: string; sessionId?: string } }>("thread/read", { threadId }, 60_000);
  const readPages = async <T>(method: string, options: Record<string, unknown>) => {
    const data: T[] = [];
    const cursors = new Set<string>();
    let cursor: string | null | undefined;
    do {
      const page = await processRef.request<{ data?: T[]; nextCursor?: string | null }>(method, { threadId, sortDirection: "asc", ...options, ...(cursor ? { cursor } : {}) }, 60_000);
      data.push(...(page.data ?? []));
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw errorFromMessage("CODEX_HISTORY_CURSOR_REPEATED", "Codex 历史分页游标重复，未完成同步。");
      if (cursor) cursors.add(cursor);
      if (cursors.size > 10_000) throw errorFromMessage("CODEX_HISTORY_PAGE_LIMIT", "Codex 历史分页超出限制，未完成同步。");
    } while (cursor);
    return { data, nextCursor: null };
  };
  const turns = await readPages<CodexTurn>("thread/turns/list", { limit: 100, itemsView: "full" });
  const items = await readPages<{ turnId?: string; item?: CodexItem }>("thread/items/list", { limit: 1_000 });
  return { thread, turns, items, syncedAt: new Date().toISOString() };
}

export class CodexAppServerDriver extends AgentDriver {
  process!: JsonlProcess;
  pendingApprovals: Map<string, { id: string | number; method: string; params: CodexParams; results: ReturnType<typeof codexApproval>["results"] }>;
  private pendingQuestions = new Map<string, string | number>();
  itemDetails: Map<string, CodexItem>; itemTypes: Map<string, string | undefined>;
  turnWait: { turnId: string; resolve: (result: AgentTurnResult) => void; reject: (error: unknown) => void; cancelTimer?: ReturnType<typeof setTimeout>; interruptSent?: boolean } | null;
  cancelRequested: boolean; nativeTurns: Map<string, string>; pendingTurnEvents: CodexMessage[]; nativeTurnId: string | null = null;
  private notificationTurn = false;
  constructor(profile: AgentProfile, options: AgentDriverOptions = {}) {
    super(profile, options);
    this.pendingApprovals = new Map();
    this.itemDetails = new Map();
    this.itemTypes = new Map();
    this.turnWait = null;
    this.cancelRequested = false;
    this.nativeTurns = new Map();
    this.pendingTurnEvents = [];
  }

  async start({ cwd, developerInstructions = null, resumeThreadId = null, researchMcp = null }: AgentStartInput = {}) {
    this.cwd = cwd ?? process.cwd();
    this.process = new JsonlProcess({
      command: this.profile.command,
      args: [...(this.profile.args ?? ["app-server", "--listen", "stdio://"]), ...codexConfigurationArgs(this.profile.nativeConfig)],
      cwd: this.cwd,
      env: this.environment,
      label: this.profile.label,
      requestTimeoutMs: this.requestTimeoutMs,
      onMessage: (message) => this.#onMessage(message),
      onClose: (detail) => this.#onClose(detail),
    });
    await this.process.start();
    const initialized = await this.process.request<{ userAgent?: string }>("initialize", {
      clientInfo: { name: "research-workbench", title: "Topolumia", version: CODEX_CLIENT_VERSION },
      capabilities: { experimentalApi: true },
    }, 60_000);
    this.process.notify("initialized", {});
    const nativeVersion = initialized.userAgent?.match(/\/(\d+)\.(\d+)\.\d+/);
    const asyncInput = nativeVersion && (Number(nativeVersion[1]) > 0 || Number(nativeVersion[2]) >= 172);
    const questionDefaults = { features: {
      default_mode_request_user_input: true,
      ...(asyncInput ? { send_message_to_user_async: true } : {}),
    } };
    const config = mergeNativeConfig(mergeNativeConfig(questionDefaults, this.profile.nativeConfig), {
      shell_environment_policy: { set: this.environment },
    });
    if (researchMcp) config.mcp_servers = { ...config.mcp_servers, [researchMcp.name]: codexMcpConfig(researchMcp, config.mcp_servers?.[researchMcp.name]) };
    const policy = this.profile.nativeConfig ? {
      ...(this.profile.approvalPolicy !== undefined ? { approvalPolicy: this.profile.approvalPolicy } : {}),
      ...(!config.default_permissions && this.profile.sandbox !== undefined ? { sandbox: this.profile.sandbox } : {}),
    } : { approvalPolicy: this.profile.approvalPolicy ?? "on-request", sandbox: this.profile.sandbox ?? "workspace-write" };
    const instructions = [this.profile.nativeConfig?.developer_instructions, developerInstructions].filter(Boolean).join("\n\n");
    const started = resumeThreadId
      ? await this.process.request<{ thread?: { id?: string; sessionId?: string } }>("thread/resume", { threadId: resumeThreadId, cwd: this.cwd,
        model: this.profile.model ?? null, ...policy,
        ...(config ? { config } : {}), ...(instructions ? { developerInstructions: instructions } : {}) }, 60_000)
      : await this.process.request<{ thread?: { id?: string; sessionId?: string } }>("thread/start", {
        cwd: this.cwd,
        model: this.profile.model ?? null,
        ...policy,
        ephemeral: this.profile.ephemeral ?? false,
        serviceName: "topolumia",
        ...(config ? { config } : {}),
        ...(instructions ? { developerInstructions: instructions } : {}),
      }, 60_000);
    this.nativeSessionId = started?.thread?.id ?? started?.thread?.sessionId ?? null;
    if (!this.nativeSessionId) {
      throw errorFromMessage("CODEX_THREAD_START_FAILED", "Codex app-server 没有返回 thread id。", {}, 502);
    }
    this.agentInfo = {
      name: "codex",
      title: this.profile.label,
      version: initialized?.userAgent ?? null,
    };
    this.capabilities = {
      protocol: "codex-app-server",
      promptCapabilities: { embeddedContext: true },
      session: { resume: true, close: true, sync: true },
      stream: true,
      cancel: true,
      approval: { interactive: this.profile.approvalPolicy !== "never", policy: this.profile.approvalPolicy ?? "on-request", command: true, fileChange: true, permissions: true },
    };
    this.authMethods = [];
    return {
      nativeSessionId: this.nativeSessionId,
      capabilities: this.capabilities,
      agentInfo: this.agentInfo,
      authMethods: this.authMethods,
    };
  }

  async readSnapshot() {
    if (!this.process || this.process.closed || !this.nativeSessionId) throw errorFromMessage("CODEX_SESSION_NOT_STARTED", "Codex app-server session 尚未启动。", {}, 409);
    return readCodexHistory(this.process, this.nativeSessionId);
  }

  async prompt({ turnId, content, model, reasoningEffort }: AgentPromptInput): Promise<AgentTurnResult> {
    return this.#runTurn(turnId, () => this.process.request<{ turn?: CodexTurn }>("turn/start", {
      threadId: this.nativeSessionId,
      input: [
        ...(this.contextText(content) ? [{ type: "text", text: this.contextText(content) }] : []),
        ...(content ?? []).filter(part => part.type === "image").map(part => ({ type: "localImage", path: part.path })),
      ],
      ...(model ? { model } : {}),
      ...((reasoningEffort ?? this.profile.reasoningEffort) ? { effort: reasoningEffort ?? this.profile.reasoningEffort } : {}),
    }, Math.min(60_000, this.requestTimeoutMs)));
  }

  async #runTurn(turnId: string, start: () => Promise<{ turn?: CodexTurn }>, notificationTurn = false): Promise<AgentTurnResult> {
    if (this.closed || !this.process || this.process.closed || !this.nativeSessionId) {
      throw errorFromMessage("CODEX_SESSION_NOT_STARTED", "Codex app-server session 尚未启动。", {}, 409);
    }
    if (this.turnWait) throw errorFromMessage("AGENT_TURN_ALREADY_RUNNING", "Codex 当前已有运行中的 turn。", {}, 409);
    this.activeTurnId = turnId;
    this.cancelRequested = false;
    this.nativeTurnId = null;
    this.pendingTurnEvents = [];
    this.notificationTurn = notificationTurn;
    const completion = new Promise<AgentTurnResult>((resolve, reject) => {
      this.turnWait = { turnId, resolve, reject };
    });
    void completion.catch(() => {});
    let startCompleted = false;
    try {
      const started = await start();
      startCompleted = true;
      if (started.turn?.id && this.turnWait) this.#linkTurn(started.turn.id);
      if (this.turnWait && !this.nativeTurnId && !notificationTurn) throw errorFromMessage("CODEX_TURN_ID_MISSING", "Codex 没有返回原生回合 ID。");
      if (this.cancelRequested && this.turnWait) this.cancel();
      return await completion;
    } catch (error) {
      if (!startCompleted && !this.turnWait) return await completion;
      const rejected = error instanceof AppError && error.code === "AGENT_REMOTE_ERROR";
      const uncertain = !startCompleted && (!rejected || this.nativeTurnId !== null)
        || error instanceof AppError && error.code === "CODEX_TURN_ID_MISSING";
      if (uncertain && !this.process.closed) {
        this.closed = true;
        await this.process.kill();
      }
      if (this.cancelRequested) { this.#settleTurn({ stopReason: "cancelled" }); return await completion; }
      this.#settleTurn(null, error);
      throw error;
    } finally {
      if (this.activeTurnId === turnId) this.activeTurnId = null;
    }
  }

  #linkTurn(nativeTurnId: string) {
    if (!this.turnWait) return;
    this.nativeTurnId = nativeTurnId;
    this.nativeTurns.set(nativeTurnId, this.turnWait.turnId);
    this.emit("turn.native-linked", { nativeTurnId }, this.turnWait.turnId);
    const pending = this.pendingTurnEvents;
    this.pendingTurnEvents = [];
    for (const event of pending) this.#onMessage(event);
    if (this.cancelRequested && this.turnWait) this.cancel();
  }

  async listCommands(): Promise<AgentCommand[]> {
    return structuredClone(codexAgentCommands);
  }

  async executeCommand(input: AgentCommandInput): Promise<AgentCommandResult> {
    const name = normalizeAgentCommandName(input.name);
    if (!codexAgentCommands.some(command => command.name === name))
      throw new AppError("AGENT_COMMAND_UNSUPPORTED", "当前 Codex 会话不支持该命令。", { status: 422 });
    if (!this.process || this.process.closed || !this.nativeSessionId)
      throw errorFromMessage("CODEX_SESSION_NOT_STARTED", "Codex app-server session 尚未启动。", {}, 409);
    if (this.turnWait)
      throw errorFromMessage("AGENT_COMMAND_BUSY", "Codex 当前已有运行中的回合。", {}, 409);
    const args = commandArguments(input.arguments);
    if (name === "rename" && !args) throw new AppError("AGENT_COMMAND_INVALID", "/rename 需要提供名称。", { status: 422 });
    const turnId = input.id ?? randomUUID();
    const timeout = Math.min(60_000, this.requestTimeoutMs);
    const result = await this.#runTurn(turnId, async () => {
      if (name === "compact") return this.process.request("thread/compact/start", { threadId: this.nativeSessionId }, timeout);
      if (name === "review") return this.process.request("review/start", { threadId: this.nativeSessionId,
        target: args ? { type: "custom", instructions: args } : { type: "uncommittedChanges" } }, timeout);
      let result: unknown;
      if (name === "rename") {
        await this.process.request("thread/name/set", { threadId: this.nativeSessionId, name: args }, timeout);
      } else if (args === "clear") result = await this.process.request("thread/goal/clear", { threadId: this.nativeSessionId, origin: "user" }, timeout);
      else if (args) result = await this.process.request("thread/goal/set", { threadId: this.nativeSessionId, objective: args, origin: "user" }, timeout);
      else {
        result = await this.process.request<{ goal?: { objective?: string } | null }>("thread/goal/get", { threadId: this.nativeSessionId }, timeout);
        const goal = (result as { goal?: { objective?: string } | null }).goal;
        this.emit("assistant.message.completed", { messageId: `goal:${turnId}`, text: goal?.objective ?? "当前会话未设置目标。" }, turnId);
      }
      this.#settleTurn({ stopReason: this.cancelRequested ? "cancelled" : "end_turn", nativeSessionId: this.nativeSessionId, ...(result !== undefined ? { result } : {}) });
      return {};
    }, name === "compact");
    if (result.stopReason === "error") throw errorFromMessage("CODEX_COMMAND_FAILED", "Codex 命令执行失败。");
    return { ...result, stopReason: result.stopReason === "cancelled" || result.stopReason === "incomplete" ? result.stopReason : "end_turn", nativeSessionId: this.nativeSessionId };
  }

  cancel() {
    if (!this.process || !this.nativeSessionId || !this.turnWait) return;
    this.cancelRequested = true;
    const wait = this.turnWait;
    const forceStop = () => {
      if (this.turnWait !== wait || this.closed) return;
      this.closed = true;
      void this.process.kill().finally(() => { if (this.turnWait === wait) this.#settleTurn({ stopReason: "cancelled" }); });
    };
    if (!wait.cancelTimer) { wait.cancelTimer = setTimeout(forceStop, 5_000); wait.cancelTimer.unref?.(); }
    // turn/start can still be in flight. Its response calls cancel again with
    // the real native turn ID; never interrupt a guessed local ID.
    if (!this.nativeTurnId || wait.interruptSent) return;
    wait.interruptSent = true;
    void this.process.request("turn/interrupt", {
      threadId: this.nativeSessionId,
      turnId: this.nativeTurnId,
    }, 5_000).catch(forceStop);
  }

  async resolvePermission(requestId: string, optionId: string | null, cancelled = false, selection: { permissionKeys?: string[] } = {}) {
    const pending = this.pendingApprovals.get(requestId);
    if (!pending) throw new AppError("AGENT_APPROVAL_NOT_FOUND", "没有找到 Codex approval 请求。", { status: 404 });
    const selectedId = cancelled ? pending.results.has("cancel") ? "cancel" : "reject_once" : optionId;
    const mapped = pending.results.get(selectedId ?? "");
    if (!mapped) throw new AppError("AGENT_APPROVAL_OPTION_INVALID", "Codex 未提供该审批选项。", { status: 422 });
    const result = structuredClone(mapped);
    if (pending.method === "item/permissions/requestApproval" && selectedId?.startsWith("allow_") && selection.permissionKeys !== undefined) {
      const keys = selection.permissionKeys;
      if (!Array.isArray(keys) || !keys.length || keys.some(key => !["network", "fileSystem"].includes(key) || pending.params.permissions?.[key] == null)) throw new AppError("AGENT_APPROVAL_PERMISSION_INVALID", "所选权限不是本次请求的子集。", { status: 422 });
      result.permissions = Object.fromEntries(keys.map(key => [key, pending.params.permissions![key]]));
    }
    this.process.send({ id: pending.id, result });
    this.pendingApprovals.delete(requestId);
    return { requestId, status: "resolved" };
  }

  async resolveQuestion(request: AgentQuestionRequest, answers: AgentQuestionAnswers | null) {
    const id = this.pendingQuestions.get(request.requestId);
    if (id !== undefined) {
      this.process.send({ id, result: {
        answers: Object.fromEntries(Object.entries(answers ?? {}).map(([questionId, values]) => [questionId, { answers: values }])),
      } });
      this.pendingQuestions.delete(request.requestId);
      return;
    }
    if (!request.requestId.startsWith("codex_async:") || this.process.closed || !this.nativeSessionId)
      throw new AppError("AGENT_QUESTION_NOT_FOUND", "Codex 问题已失效。", { status: 404 });
    if (answers === null) return;
    const text = codexAsyncQuestionReply(request.requestId.slice("codex_async:".length), request.questions, answers);
    if (!this.turnWait) return { followup: text };
    if (!this.nativeTurnId || this.cancelRequested)
      throw new AppError("AGENT_SESSION_NOT_READY", "请等当前 Codex 回合就绪后再提交回答。", { status: 409 });
    await this.process.request("turn/steer", {
      threadId: this.nativeSessionId, expectedTurnId: this.nativeTurnId, input: [{ type: "text", text, text_elements: [] }],
    });
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    await this.process?.kill();
    if (this.turnWait) this.#settleTurn({ stopReason: "cancelled" });
  }

  #onMessage(value: unknown) {
    const parsed = codexMessageSchema.safeParse(value);
    if (!parsed.success) {
      this.emit("provider.event", { kind: "protocol-error", detail: parsed.error.message });
      return;
    }
    const message = parsed.data;
    if (message?.method && message?.id !== undefined && message?.id !== null) {
      this.#onServerRequest(message);
      return;
    }
    const method = message?.method;
    const params = message?.params ?? {};
    if (!method) return;
    if (params.threadId && params.threadId !== this.nativeSessionId) return;
    if (method === "serverRequest/resolved") {
      for (const [id, pending] of this.pendingApprovals) if (pending.id === params.requestId) {
        this.pendingApprovals.delete(id); this.emit("approval.resolved", { requestId: id, decision: "external", status: "expired" });
      }
      for (const [requestId, id] of this.pendingQuestions) if (id === params.requestId) {
        this.pendingQuestions.delete(requestId);
        this.emit("question.resolved", { requestId, status: "expired" });
      }
      return;
    }
    const nativeTurnId = params.turnId ?? params.turn?.id;
    if (method === "turn/started" && this.notificationTurn && this.turnWait && !this.nativeTurnId && nativeTurnId) this.#linkTurn(nativeTurnId);
    if (nativeTurnId && !this.nativeTurns.has(nativeTurnId)) {
      if (this.turnWait && !this.nativeTurnId) this.pendingTurnEvents.push(message);
      return;
    }
    const localTurnId = nativeTurnId ? this.nativeTurns.get(nativeTurnId) : this.activeTurnId;
    if (nativeTurnId && (!this.turnWait || localTurnId !== this.turnWait.turnId)) return;
    const emit = (type: string, payload: Record<string, unknown> = {}) => this.emit(type, { nativeTurnId: nativeTurnId ?? this.nativeTurnId, ...payload }, localTurnId);
    if (method === "item/agentMessage/delta") {
      emit("assistant.message.delta", { messageId: params.itemId ?? null, nativeMessageId: params.itemId, blockId: params.itemId, delta: params.delta ?? "" });
      return;
    }
    if (method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") {
      const channel = method === "item/reasoning/summaryTextDelta" ? "summary" : "content";
      emit("reasoning.summary.delta", { messageId: params.itemId ?? null, nativeItemId: params.itemId ?? null,
        channel, summaryIndex: channel === "summary" ? params.summaryIndex ?? 0 : params.contentIndex ?? 0, delta: params.delta ?? "" });
      return;
    }
    if (method === "item/plan/delta") {
      emit("plan.updated", { itemId: params.itemId ?? null, delta: params.delta ?? "", updateKind: "delta" });
      return;
    }
    if (method === "turn/plan/updated") {
      emit("plan.updated", { planId: "turn-plan", entries: params.plan ?? [], explanation: params.explanation ?? null, updateKind: "snapshot" });
      return;
    }
    if (method === "item/commandExecution/outputDelta") {
      emit("tool.updated", {
        toolCallId: params.itemId,
        kind: "commandExecution",
        delta: params.delta ?? "",
      });
      return;
    }
    if (method === "item/started") {
      const item = params.item ?? {};
      if (!item.id) return;
      this.itemDetails.set(item.id, item);
      this.itemTypes.set(item.id, item.type);
      if (isCodexToolItem(item)) {
        emit("tool.started", { toolCallId: item.id, kind: item.type, status: item.status ?? "inProgress", item });
      }
      return;
    }
    if (method === "item/completed") {
      const item = params.item ?? {};
      if (!item.id) return;
      this.itemDetails.set(item.id, item);
      this.itemTypes.set(item.id, item.type);
      if (String(item.type ?? "").toLowerCase() === "agentmessage") {
        // Codex can emit several agent messages inside one turn. Preserve the
        // native item boundary so the gateway and UI can place each message
        // around the tool calls that occurred between them.
        emit("assistant.message.completed", {
          messageId: item.id ?? null,
          nativeItemId: item.id ?? null,
          nativeMessageId: item.id, blockId: item.id, phase: item.phase, delivery: item.delivery,
          text: item.text ?? "",
        });
        const questions = item.delivery === "async" ? codexAsyncQuestions(item.questions) : [];
        if (questions.length) emit("question.requested", {
          question: { requestId: "codex_async:" + item.id, questions, blocking: false },
        });
      } else if (String(item.type ?? "").toLowerCase() === "reasoning") {
        for (const part of codexReasoningParts(item)) emit("reasoning.summary.completed", {
          messageId: item.id, nativeItemId: item.id, channel: part.channel, summaryIndex: part.index, text: part.text,
        });
      } else if (String(item.type ?? "").toLowerCase() === "plan") {
        emit("plan.updated", { itemId: item.id, nativeItemId: item.id, text: item.text ?? "", updateKind: "snapshot", completion: "completed" });
      } else if (isCodexToolItem(item)) {
        const status = codexToolStatus(item.status);
        emit(status === "completed" ? "tool.completed" : "tool.failed", {
          toolCallId: item.id,
          nativeItemId: item.id ?? null,
          kind: item.type,
          status: item.status,
          item,
        });
      }
      return;
    }
    if (method === "thread/tokenUsage/updated") {
      const usage = params.tokenUsage as AgentUsageSnapshot["tokenUsage"];
      const contextWindow = contextWindowUsage(usage?.last?.totalTokens, usage?.modelContextWindow);
      emit("usage.updated", { ...params, scope: "step", lastScope: "step", costScope: "session", provider: "codex",
        ...(contextWindow ? { contextWindow } : {}) });
      return;
    }
    if (method === "turn/completed") {
      const turn = params.turn ?? {};
      this.#settleTurn({
        stopReason: this.cancelRequested ? "cancelled" : normalizeStopReason(turn.status),
        usage: turn.usage ?? null,
        nativeTurnId: turn.id ?? null,
      });
      return;
    }
    if (method === "error") {
      emit("provider.event", { kind: "error", params });
      if (params.willRetry) emit("turn.retrying", { message: params.error?.message ?? params.message ?? "Codex 正在重试。", error: params.error });
      else if (this.turnWait) this.#settleTurn(null, errorFromMessage("CODEX_TURN_FAILED", params.error?.message ?? params.message ?? "Codex turn failed.", params));
      return;
    }
    emit("provider.event", { method, params });
  }

  #onServerRequest(message: CodexMessage) {
    if (message.id == null || !message.method) return;
    const nativeTurnId = message.params?.turnId;
    if (!this.turnWait || message.params?.threadId && message.params.threadId !== this.nativeSessionId
      || nativeTurnId && this.nativeTurnId && nativeTurnId !== this.nativeTurnId
      || nativeTurnId && this.nativeTurns.has(nativeTurnId) && this.nativeTurns.get(nativeTurnId) !== this.activeTurnId) {
      this.process.send({ id: message.id, error: { code: -32600, message: "Request belongs to an inactive thread or turn" } });
      return;
    }
    if (message.method === "item/tool/requestUserInput") {
      if ([...this.pendingQuestions.values()].includes(message.id)) return;
      const questions = codexInputQuestions(message.params?.questions);
      if (!questions.length) {
        this.process.send({ id: message.id, error: { code: -32602, message: "Invalid user input questions" } });
        return;
      }
      const requestId = "codex_input:" + randomUUID();
      this.pendingQuestions.set(requestId, message.id);
      this.emit("question.requested", {
        question: { requestId, questions, blocking: message.params?.isBlocking !== false },
      });
      return;
    }
    const supported = new Set([
      "item/commandExecution/requestApproval",
      "item/fileChange/requestApproval",
      "item/permissions/requestApproval",
    ]);
    if (!supported.has(message.method)) {
      this.process.send({ id: message.id, error: { code: -32601, message: `Client method not supported: ${message.method}` } });
      return;
    }
    if ([...this.pendingApprovals.values()].some(pending => pending.id === message.id)) return;
    const { payload, results } = codexApproval(message, this.itemDetails.get(message.params?.itemId ?? ""));
    this.pendingApprovals.set(payload.requestId, { id: message.id, method: message.method, params: message.params ?? {}, results });
    this.emit("approval.requested", { ...payload });
  }

  #onClose(detail: ProcessCloseDetail) {
    this.emit("driver.process.closed", { ...detail });
    if (this.turnWait && !detail.expected) {
      this.#settleTurn(null, errorFromMessage("AGENT_PROCESS_CLOSED", "Codex app-server 进程已结束。", detail));
    }
  }

  #settleTurn(result: AgentTurnResult | null = null, error: unknown = null) {
    const wait = this.turnWait;
    if (!wait) return;
    this.turnWait = null;
    clearTimeout(wait.cancelTimer);
    for (const id of this.pendingApprovals.keys()) this.emit("approval.resolved", { requestId: id, decision: result?.stopReason === "cancelled" ? "cancelled" : "expired", status: "expired" }, wait.turnId);
    this.pendingApprovals.clear();
    for (const requestId of this.pendingQuestions.keys()) this.emit("question.resolved", { requestId, status: "expired" }, wait.turnId);
    this.pendingQuestions.clear();
    if (error) wait.reject(error);
    else wait.resolve(result ?? { stopReason: "cancelled" });
  }
}

export class CodexAppServerReader {
  profile: AgentProfile; environment: Record<string, string>; requestTimeoutMs: number; process: JsonlProcess | null;
  constructor(profile: AgentProfile, options: AgentDriverOptions = {}) {
    this.profile = profile;
    this.environment = { ...(profile.env ?? {}), ...(options.env ?? {}) };
    this.requestTimeoutMs = options.requestTimeoutMs ?? 60_000;
    this.process = null;
  }

  async readThread({ threadId }: { threadId?: string | null } = {}) {
    if (!threadId) throw errorFromMessage("CODEX_THREAD_REQUIRED", "需要提供 Codex native thread id。", {}, 422);
    const processRef = new JsonlProcess({
      command: this.profile.command,
      args: [...(this.profile.args ?? ["app-server", "--listen", "stdio://"]), ...codexConfigurationArgs(this.profile.nativeConfig)],
      cwd: this.profile.cwd ?? process.cwd(),
      env: this.environment,
      label: this.profile.label ?? "Codex",
      requestTimeoutMs: this.requestTimeoutMs,
    });
    this.process = processRef;
    try {
      await processRef.start();
      await processRef.request("initialize", { clientInfo: { name: "topolumia-sync", title: "Topolumia Sync", version: CODEX_CLIENT_VERSION } }, 60_000);
      processRef.notify("initialized", {});
      return await readCodexHistory(processRef, threadId);
    } finally {
      await processRef.kill();
    }
  }
}
