import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelLeftOpen,
  PanelRight,
  Plus,
  Search,
  ShieldCheck,
  FileCheck2,
  ChevronDown,
} from "lucide-react";
import { api, ApiClientError, projectId } from "@/shared/lib/api";
import {
  agentStorageKey,
  agentStorageScope,
  readAgentStorage,
  writeAgentStorage,
} from "@/features/agents/sessions/agentStorage";
import {
  useAgentDetail,
  useAgentProfiles,
  useAgentSessions,
} from "@/features/agents/sessions/agentQueries";
import {
  agentIsStopping,
  mergeAgentSnapshot,
  useAgentSessionStream,
} from "@/features/agents/conversation/model/agentSession";
import { liveSessionStatus } from "@/features/agents/conversation/model/agentPresentation";
import { useUiStore } from "@/shared/state/ui";
import { desktop } from "@/shared/platform/desktop";
import { useUnsavedChanges } from "@/features/research/useResearch";
import { PageBar } from "@/shared/layout/PageSplitShell";
import type { AgentSession, ResearchContext } from "@/shared/types/api";
import { useAgentAttachmentDraft } from "./conversation/useAgentAttachmentDraft";
import {
  AgentComposer,
} from "@/features/agents/conversation/components/AgentComposer";
import { AgentSessionRail } from "@/features/agents/sessions/AgentSessionRail";
import { AgentResearchDrawer } from "@/features/agents/research/AgentResearchDrawer";
import { AgentTranscript } from "@/features/agents/conversation/components/AgentTranscript";
import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { AgentIcon } from "@/features/agents/icons/AgentIcon";
import { AgentHistoryStatus } from "./sessions/AgentHistoryStatus";
import { useAgentSubmission } from "./conversation/useAgentSubmission";
import { SelectMenu } from "@/shared/ui/SelectMenu";
import { AgentExecutionLocation } from "./AgentExecutionLocation";
import { AgentConversationStart } from "./conversation/components/AgentConversationStart";
import { awaitingResearchReview, useSessionResearch } from "./research/useSessionResearch";
import { AgentTurnInputSchema } from "@/shared/types/schemas";

const effortLabels: Record<string, [string, string]> = {
  minimal: ["极简", "Minimal"],
  low: ["低", "Low"],
  medium: ["中", "Medium"],
  high: ["高", "High"],
  xhigh: ["很高", "Very high"],
  max: ["最高", "Max"],
  ultra: ["极高", "Ultra"],
};

export function AgentPage() {
  return <AgentConversationPage key={agentStorageScope()} />;
}

function AgentConversationPage() {
  const [params, setParams] = useSearchParams();
  const focusedCandidateId = params.get("candidate") ?? undefined;
  const linkedSession = params.get("session") || undefined;
  const linkedNew = params.get("new") === "1";
  const project = projectId(),
    client = useQueryClient();
  const storageScope = agentStorageScope();
  const selectionKey = agentStorageKey("selected", "", storageScope);
  const draftEngineKey = agentStorageKey("new-engine", "", storageScope);
  const profiles = useAgentProfiles(),
    sessions = useAgentSessions();
  const rows = sessions.data?.sessions ?? [];
  const [selected, setSelected] = useState(() =>
    readAgentStorage<string | null | undefined>(
      selectionKey,
      undefined,
    ),
  );
  const initialSession = rows.find((row) => !row.archived) ?? rows[0];
  const activeId = linkedNew ? undefined
    : linkedSession ?? (selected === undefined ? initialSession?.id : selected ?? undefined);
  const detail = useAgentDetail(activeId),
    session = detail.data?.id === activeId ? detail.data : undefined;
  const summary = rows.find(row => row.id === activeId);
  const loadingSession = activeId ? detail.isPending : sessions.isPending;
  const newConversation = !activeId && !sessions.isPending && !sessions.error;
  const research = useSessionResearch(session, session?.conversationEvents ?? session?.events);
  const projectResearch = useQuery({
    queryKey: ["research-context", project],
    queryFn: ({ signal }) => api<ResearchContext>("/api/research/context", { signal }),
    enabled: newConversation,
  });
  const reviewCount = (newConversation ? projectResearch.data : research.data)
    ?.candidates?.filter(awaitingResearchReview).length ?? 0;
  const {
    locale,
    agentFocus,
    toggleAgentFocus,
    sessionRailCollapsed,
    toggleSessionRail,
  } = useUiStore();
  const en = locale === "en",
    disconnected = useAgentSessionStream(activeId, Boolean(session));
  const {
    images,
    setImages,
    upload: uploadImages,
    uploading: uploadingImages,
    error: imageError,
    remove: removeImage,
  } = useAgentAttachmentDraft(activeId, en);
  const [creating, setCreating] = useState(false),
    [title, setTitle] = useState("");
  const dialogAttempt = useRef<{ input: string; id: string } | null>(null);
  const [startingDraft, setStartingDraft] = useState(false);
  const [draftEngineId, setDraftEngineId] = useState(() => readAgentStorage(draftEngineKey, ""));
  const [profileId, setProfileId] = useState(""),
    [model, setModel] = useState(""),
    [effort, setEffort] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const actionLock = useRef(false);
  const [contextOpen, setContextOpen] = useState(Boolean(focusedCandidateId)),
    [tab, setTab] = useState<"context" | "changes" | "runtime">(
      focusedCandidateId ? "changes" : "context",
    );
  useEffect(() => {
    if (focusedCandidateId) {
      setContextOpen(true);
      setTab("changes");
    }
  }, [focusedCandidateId]);
  const [source, setSource] = useState<{ ref: string; version?: string }>();
  const [searchTarget, setSearchTarget] = useState<{
    sessionId: string;
    eventId: string;
    sequence: number;
  }>();
  const [openAt, setOpenAt] = useState<{ sessionId: string; sequence: number; target: "approval" | "latest" }>();
  const navigationSequence = useRef(0);
  const rememberSelection = useCallback((id: string | null) => {
    setSelected(id);
    writeAgentStorage(selectionKey, id);
  }, [selectionKey]);
  const clearSessionLink = useCallback(() => {
    setParams(current => {
      const next = new URLSearchParams(current);
      for (const key of ["session", "new", "message", "approval"]) next.delete(key);
      return next;
    }, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (linkedNew) {
      rememberSelection(null);
    } else {
      if (!linkedSession || session?.id !== linkedSession) return;
      rememberSelection(linkedSession);
      const eventId = params.get("message");
      const sequence = ++navigationSequence.current;
      if (eventId) {
        setOpenAt(undefined);
        setSearchTarget({ sessionId: linkedSession, eventId, sequence });
      } else {
        setSearchTarget(undefined);
        setOpenAt({ sessionId: linkedSession, sequence, target: params.get("approval") === "1" ? "approval" : "latest" });
      }
    }
    clearSessionLink();
  }, [linkedNew, linkedSession, session?.id, params, rememberSelection, clearSessionLink]);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 900),
    [railOverlay, setRailOverlay] = useState(false);
  const [searchSession, setSearchSession] = useState<string>();
  const railHidden = narrow ? !railOverlay : agentFocus || sessionRailCollapsed;
  const searching = Boolean(activeId) && searchSession === activeId;
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const changesTrigger = useRef<HTMLButtonElement>(null);
  const expandRail = () => {
    if (narrow) setRailOverlay(true);
    else {
      if (agentFocus) toggleAgentFocus();
      if (sessionRailCollapsed) toggleSessionRail();
    }
  };
  const openCreate = () => {
    if (creating || actionLock.current) return;
    dialogAttempt.current = null;
    setTitle("");
    setError("");
    setProfileId(session?.profileId ?? profile?.id ?? "");
    setCreating(true);
  };
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth <= 900);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (!railOverlay) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setRailOverlay(false);
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".conversation-head .session-rail-toggle")?.focus());
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [railOverlay]);
  const contextTrigger = useRef<HTMLButtonElement>(null),
    activeRef = useRef(activeId);
  activeRef.current = activeId;
  const key = agentStorageKey("draft", activeId, storageScope);
  const [draftState, setDraftState] = useState(() => ({
    key,
    value: readAgentStorage(key, ""),
  }));
  const draft =
    draftState.key === key ? draftState.value : readAgentStorage(key, "");
  useUnsavedChanges(Boolean(desktop && (draft.trim() || images.length || uploadingImages)), { guardNavigation: false });
  const setDraft = useCallback(
    (value: string) => {
      writeAgentStorage(key, value);
      setDraftState({ key, value });
    },
    [key],
  );
  const available = profiles.data?.profiles ?? [];
  const defaultEngine = available.find((item) => item.id === profiles.data?.defaultProfileId);
  const draftEngine = available.find((item) => item.id === draftEngineId) ??
    (defaultEngine?.availability === "ready" ? defaultEngine : undefined) ??
    available.find((item) => item.availability === "ready") ??
    defaultEngine ??
    available[0];
  const boundEngineId = session?.profileId ?? summary?.profileId;
  const boundEngine = available.find((item) => item.id === boundEngineId);
  const boundProvider = session?.provider ?? summary?.provider;
  const headerEngine = activeId ? boundEngine?.label ?? boundProvider ?? boundEngineId : draftEngine?.label;
  const profile = creating
    ? available.find((item) => item.id === profileId) ?? draftEngine
    : boundEngineId ? boundEngine : draftEngine;
  const canStart = Boolean(newConversation && draftEngine?.availability === "ready");
  const models = profile?.models?.length
    ? profile.models
    : profile?.model
      ? [{ id: profile.model, label: profile.model }]
      : [{ id: "", label: en ? "Default model" : "默认模型" }];
  const reasoning =
    profile?.models?.find((item) => item.id === model)?.reasoningEfforts ??
    profile?.reasoningEfforts ??
    [];
  const reasoningKey = reasoning.join("|");
  const initialEffort = (!creating && session?.reasoningEffort) || profile?.reasoningEffort || "";
  useEffect(() => {
    if (effort && effort !== initialEffort && reasoningKey && !reasoningKey.split("|").includes(effort)) setEffort("");
  }, [effort, initialEffort, reasoningKey]);
  const initialModel = profile?.model || "";
  const modelSession = creating ? undefined : activeId;
  const modelDefault = (!creating && session?.model) || initialModel;
  useEffect(() => {
    setModel(modelDefault);
    setEffort(initialEffort);
  }, [
    modelSession,
    profile?.id,
    modelDefault,
    initialEffort,
    creating,
  ]);
  useEffect(() => {
    if (!profileId && profile?.id) setProfileId(profile.id);
  }, [profile?.id, profileId]);
  useEffect(() => {
    setError("");
    setSource(undefined);
  }, [activeId]);
  const select = (id: string, eventId?: string) => {
    rememberSelection(id);
    setRailOverlay(false);
    if (linkedSession || linkedNew) clearSessionLink();
    if (eventId) {
      setOpenAt(undefined);
      setSearchTarget({ sessionId: id, eventId, sequence: ++navigationSequence.current });
    }
  };
  const put = useCallback(
    (value: AgentSession) => {
      client.setQueryData<AgentSession>(
        ["agent-session", project, value.id],
        (current) => mergeAgentSnapshot(value, current),
      );
    },
    [client, project],
  );
  const refresh = useCallback(
    async (id = activeRef.current) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["agent-sessions", project] }),
        ...(id
          ? [
              client.invalidateQueries({
                queryKey: ["agent-session", project, id],
              }),
            ]
          : []),
      ]);
    },
    [client, project],
  );
  const request = useCallback(
    <T,>(path: string, options: RequestInit = {}) =>
      api<T>(path, { ...options, headers: { "x-rw-project-id": project } }),
    [project],
  );
  const run = async (action: () => Promise<void>) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  };
  const createSession = async (
    input: { profileId: string; title: string; model?: string; reasoningEffort?: string },
    clientSessionId: string,
  ) => {
    const session = await request<AgentSession>("/api/agent-sessions", {
      method: "POST",
      body: JSON.stringify({ ...input, clientSessionId }),
    });
    if (!session.id) throw new Error(en ? "The session response was incomplete. Try again." : "会话创建响应不完整，请重试。");
    return session;
  };
  const defaultTitle = en ? "Research conversation" : "研究会话";
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (profile?.availability !== "ready") return;
    await run(async () => {
      const input = {
        profileId: profile.id,
        title: title.trim() || defaultTitle,
        model: model || undefined,
        reasoningEffort: effort,
      };
      const signature = JSON.stringify(input);
      const previous = dialogAttempt.current;
      const clientSessionId = previous?.input === signature ? previous.id : crypto.randomUUID();
      dialogAttempt.current = { input: signature, id: clientSessionId };
      const value = await createSession(input, clientSessionId);
      dialogAttempt.current = null;
      enterSession(value);
      setCreating(false);
      setTitle("");
      await refresh(value.id);
    });
  };
  const enterSession = (value: AgentSession) => {
    put(value);
    client.setQueryData<{ sessions: AgentSession[] }>(
      ["agent-sessions", project],
      (current) => ({ ...current, sessions: [value, ...(current?.sessions ?? []).filter((item) => item.id !== value.id)] }),
    );
    select(value.id);
  };
  const { send: sendCurrent, sendFirst, failure, retry, recover, isSubmitting, regenerate, canRegenerate } = useAgentSubmission({ activeId, activeRef, session, draft, images, model, effort, uploadingImages, en, storageScope, key, setDraft, setImages, setDraftState, put, refresh, request, setError });
  const send = () => {
    if (session) {
      sendCurrent();
      return;
    }
    if (!canStart || !draftEngine || actionLock.current || !draft.trim() || draft.trimStart().startsWith("/")) return;
    setStartingDraft(true);
    rememberSelection(null);
    void run(async () => {
      const input = AgentTurnInputSchema.parse({ text: draft, model: model || undefined, reasoningEffort: effort });
      const attemptKey = agentStorageKey("new-session", draftEngine.id, storageScope);
      const clientSessionId = readAgentStorage(attemptKey, "") || crypto.randomUUID();
      writeAgentStorage(attemptKey, clientSessionId);
      const value = await createSession({
        profileId: draftEngine.id,
        title: defaultTitle,
        model: input.model,
        reasoningEffort: input.reasoningEffort,
      }, clientSessionId);
      writeAgentStorage(attemptKey, undefined);
      setDraft("");
      const submitted = sendFirst(value, { ...input, reasoningEffort: effort, clientMessageId: clientSessionId });
      enterSession(value);
      setStartingDraft(false);
      requestAnimationFrame(() => composerInput.current?.focus());
      await submitted;
    }).finally(() => setStartingDraft(false));
  };
  const cancel = () =>
    void run(async () => {
      if (!activeId) return;
      const cacheKey = ["agent-session", project, activeId],
        turnId = session?.activeTurnId ?? "pending";
      client.setQueryData<AgentSession>(cacheKey, (current) =>
        current ? { ...current, cancellingTurnId: turnId } : current,
      );
      try {
        await request(
          `/api/agent-sessions/${encodeURIComponent(activeId)}/cancel`,
          { method: "POST" },
        );
        await refresh();
      } catch (cause) {
        client.setQueryData<AgentSession>(cacheKey, (current) =>
          current?.cancellingTurnId === turnId
            ? { ...current, cancellingTurnId: null }
            : current,
        );
        throw cause;
      }
    });
  const updateSession = async (
    id: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ) => {
    const value = await request<AgentSession>(
      `/api/agent-sessions/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
    put(value);
    await refresh(id);
    if (patch.archived && id === activeId) {
      const next = rows.find((row) => row.id !== id && !row.archived);
      if (next) select(next.id);
    }
  };
  const editQueue = async (id: string, text: string) => {
    await request(
      `/api/agent-sessions/${encodeURIComponent(activeId!)}/queue/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ text }) },
    );
    await refresh();
  };
  const resumeQueue = () =>
    void run(async () => {
      if (!activeId) return;
      if (["detached", "failed", "closed"].includes(session?.status ?? ""))
        put(
          await request<AgentSession>(
            `/api/agent-sessions/${encodeURIComponent(activeId)}/resume`,
            { method: "POST", body: "{}" },
          ),
        );
      await request(
        `/api/agent-sessions/${encodeURIComponent(activeId)}/queue/resume`,
        { method: "POST", body: "{}" },
      );
      await refresh();
    });
  const onSource = useCallback((ref: string, version?: string) => {
    setSource({ ref, version });
    setTab("context");
    setContextOpen(true);
  }, []);
  const toggleDrawer = (next: "changes" | "context") => {
    setContextOpen(!contextOpen || tab !== next);
    setTab(next);
  };
  const onReview = useCallback(
    async (id: string, decision: string, revision: unknown) => {
      try {
        await request(
          `/api/research/candidates/${encodeURIComponent(id)}/review`,
          {
            method: "POST",
            body: JSON.stringify({ decision, expectedRevision: revision }),
          },
        );
      } catch (error) {
        if (
          error instanceof ApiClientError &&
          error.code === "CANDIDATE_REVISION_CONFLICT"
        ) {
          await Promise.all(
            [
              "agent-research-context",
              "agent-research-changes",
              "research-context",
              "candidate-preview",
            ].map((name) =>
              client.invalidateQueries({ queryKey: [name, project] }),
            ),
          );
          throw new Error(
            en
              ? "The proposal has changed. Review its latest content before deciding."
              : "候选已更新，请查看最新内容后重新审批。",
          );
        }
        throw error;
      }
      await Promise.all(
        [
          "agent-research-context",
          "agent-research-changes",
          "research-context",
          "research-state",
          "topology",
          "research-notes",
          "research-note",
          "research-node",
          "research-group",
          "group-members",
          "research-blocks",
          "research-block",
          "object-relations",
          "experiment-runs",
          "experiment-data-overview",
          "experiment-data-metrics",
          "experiment-data-table",
          "research-experiments",
          "experiment-record-plot",
          "temporary-experiment-compare",
          "candidate-preview",
        ].map((name) =>
          client.invalidateQueries({ queryKey: [name, project] }),
        ),
      );
    },
    [client, project, request, en],
  );
  const stopping = agentIsStopping(session),
    executing = ["running", "awaiting_permission"].includes(
      session?.status ?? "",
    );
  const liveStatus = stopping ? undefined : liveSessionStatus(session ?? summary);
  const modelOptions = models.filter((item) => item.id).map((item) => ({
    value: item.id,
    label: item.label,
  }));
  const effectiveModel = model || (!creating ? session?.model : undefined) || initialModel;
  if (effectiveModel && !modelOptions.some((option) => option.value === effectiveModel))
    modelOptions.unshift({ value: effectiveModel, label: effectiveModel });
  if (!initialModel && (creating || !session?.model))
    modelOptions.unshift({ value: "", label: en ? "Default model" : "默认模型" });
  const effectiveEffort = effort || "";
  const effortLevels = [...new Set([...reasoning, ...(effectiveEffort ? [effectiveEffort] : [])])];
  const effortOptions = [
    { value: "", label: en ? "Default reasoning" : "默认推理" },
    ...effortLevels.map((value) => ({
      value,
      label: en ? `${effortLabels[value]?.[1] ?? value} reasoning` : `${effortLabels[value]?.[0] ?? value}推理`,
    })),
  ];
  const changesLabel = en ? "Research changes" : "研究变更";
  const changesActive = contextOpen && tab === "changes";
  const contextActive = contextOpen && tab === "context";
  return (
    <section
      className={`agent-page agent-workbench ${agentFocus ? "is-focused" : ""}`}
    >
      <h1 className="agent-page-title">
        {en ? "Agent conversations" : "Agent 会话"}
      </h1>
      {!creating &&
        (error || profiles.error || sessions.error) && (
          <div className="form-error" role="alert">
            {error ||
              profiles.error?.message ||
              sessions.error?.message}
            {(profiles.error || sessions.error) && <button className="button" disabled={profiles.isFetching || sessions.isFetching} onClick={() => { if (profiles.error) void profiles.refetch(); if (sessions.error) void sessions.refetch(); }}>{en ? "Retry" : "重试"}</button>}
          </div>
        )}
      {disconnected && (
        <div className="agent-connection-warning" role="status">
          {en
            ? "Connection interrupted. Reconnecting…"
            : "连接已中断，正在重新连接…"}
        </div>
      )}
      <div
        className={`agent-grid ${agentFocus || sessionRailCollapsed || narrow ? "rail-collapsed" : ""}`}
      >
        {narrow && railOverlay && (
          <button
            className="session-rail-backdrop"
            aria-label={en ? "Close conversation list" : "关闭会话列表"}
            onClick={() => setRailOverlay(false)}
          />
        )}
        <AgentSessionRail
          sessions={rows}
          profiles={available}
          activeId={activeId}
          activeStatus={liveStatus}
          collapsed={railHidden}
          floating={narrow && railOverlay}
          en={en}
          pending={busy}
          loading={sessions.isPending && !sessions.data}
          failed={Boolean(sessions.error)}
          onSelect={select}
          onCreate={openCreate}
            onToggle={() => {
              if (narrow) setRailOverlay(false);
              else toggleSessionRail();
              requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".conversation-head .session-rail-toggle")?.focus());
            }}
          onUpdate={updateSession}
        />
        <section className="agent-panel conversation wb-canvas">
          <PageBar className="conversation-head" left={<>
            {railHidden && <>
              <button type="button" className="icon-button session-rail-toggle" aria-label={en ? "Expand sessions" : "展开会话列表"} title={en ? "Expand sessions" : "展开会话列表"} aria-expanded={false} onClick={expandRail}><PanelLeftOpen size={16} aria-hidden /></button>
              <button type="button" className="icon-button" aria-label={en ? "New session" : "新建会话"} title={en ? "New session" : "新建会话"} onClick={openCreate}><Plus size={16} aria-hidden /></button>
            </>}
            <div className="conversation-title">
              <span className="conversation-mark" role={headerEngine ? "img" : undefined} aria-label={headerEngine} title={headerEngine}>
                {loadingSession ? <Skeleton width={15} height={15} /> : (
                  <AgentIcon profile={activeId ? boundEngine ?? { id: boundEngineId, provider: boundProvider } : draftEngine} size={15} />
                )}
              </span>
              <h2 translate="no" aria-label={newConversation ? draftEngine?.label : undefined} title={session?.title ?? summary?.title}>
                {newConversation && available.length ? (
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button type="button" className="agent-engine-trigger" disabled={startingDraft || creating} aria-label={en ? `Choose engine for new conversation · ${draftEngine?.label ?? ""}` : `选择新会话引擎 · ${draftEngine?.label ?? ""}`}>
                        <span>{draftEngine?.label}</span><ChevronDown size={13} aria-hidden />
                      </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content className="agent-menu agent-engine-menu" align="start" sideOffset={5}>
                        <DropdownMenu.RadioGroup value={draftEngine?.id} onValueChange={(id) => {
                          setDraftEngineId(id);
                          writeAgentStorage(draftEngineKey, id);
                        }}>
                          {available.map((item) => (
                            <DropdownMenu.RadioItem value={item.id} key={item.id} disabled={item.availability !== "ready"}>
                              <AgentIcon profile={item} size={14} />
                              <span>{item.label}</span>
                              {item.id === defaultEngine?.id && <small>{en ? "Default" : "默认"}</small>}
                              {item.availability !== "ready" && <small>{en ? "Unavailable" : "不可用"}</small>}
                            </DropdownMenu.RadioItem>
                          ))}
                        </DropdownMenu.RadioGroup>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                ) : session?.title ?? summary?.title ?? (
                  loadingSession || profiles.isPending ? <Skeleton width={128} height={16} /> : en ? "Choose an Agent" : "选择 Agent"
                )}
              </h2>
              <span
                className="conversation-status"
                data-session-status={loadingSession ? "loading" : stopping ? "stopping" : (session?.status ?? "unavailable")}
                data-live-status={liveStatus}
                hidden={!liveStatus}
              >
                {liveStatus === "running" && (en ? "Running" : "运行中")}
                {liveStatus === "awaiting_permission" && (en ? "Awaiting approval" : "待审批")}
              </span>
            </div>
            </>} right={
            <div className="conversation-actions">
              <button type="button" ref={searchTrigger} className="icon-button" disabled={!session} aria-label={en ? "Search this conversation" : "搜索当前会话"} title={en ? "Search this conversation" : "搜索当前会话"} aria-expanded={searching} onClick={() => setSearchSession(searching ? undefined : activeId)}><Search size={15} aria-hidden /></button>
              {session?.permissionGrants?.length ? (
                <button
                  className="permission-mode-chip"
                  onClick={() => {
                    setTab("runtime");
                    setContextOpen(true);
                  }}
                >
                  <ShieldCheck size={13} />
                  {session.permissionGrants.some(
                    (grant) => grant.mode === "acceptEdits",
                  )
                    ? en
                      ? "Edits allowed"
                      : "已允许会话编辑"
                    : en
                      ? "Session grants"
                      : "会话已授权"}
                </button>
              ) : null}
              {session &&
                ["closed", "failed"].includes(session.status) &&
                !session.archived && (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        put(
                          await request<AgentSession>(
                            `/api/agent-sessions/${encodeURIComponent(activeId!)}/resume`,
                            {
                              method: "POST",
                              body: JSON.stringify({
                                model: model || undefined,
                                reasoningEffort: effort,
                              }),
                            },
                          ),
                        );
                        await refresh();
                      })
                    }
                  >
                    {en ? "Continue session" : "继续会话"}
                  </button>
                )}
              <button
                ref={changesTrigger}
                className={`button conversation-context-button ${changesActive ? "is-active" : ""}`}
                aria-label={changesLabel}
                aria-description={reviewCount ? (en ? `${reviewCount} awaiting review` : `${reviewCount} 项待审阅`) : undefined}
                title={changesLabel}
                aria-expanded={changesActive}
                onClick={() => toggleDrawer("changes")}
              >
                <FileCheck2 size={15} />
                <span className="conversation-action-label">{changesLabel}</span>
                {reviewCount > 0 && <span className="conversation-review-count" aria-hidden="true">{reviewCount}</span>}
              </button>
              <button
                ref={contextTrigger}
                className={`button conversation-context-button ${contextActive ? "is-active" : ""}`}
                aria-label={en ? "Context" : "上下文"}
                title={en ? "Context" : "上下文"}
                aria-expanded={contextActive}
                disabled={!session}
                onClick={() => toggleDrawer("context")}
              >
                <PanelRight size={15} />
                <span className="conversation-action-label">{en ? "Context" : "上下文"}</span>
              </button>
              <button
                className="icon-button"
                onClick={toggleAgentFocus}
                aria-label={
                  agentFocus
                    ? en
                      ? "Exit focus mode"
                      : "退出专注模式"
                    : en
                      ? "Focus conversation"
                      : "专注会话"
                }
                title={en ? "Focus conversation" : "专注会话"}
              >
                {agentFocus ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
              {session && (
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <button
                      className="icon-button"
                      aria-label={
                        en ? "More conversation actions" : "更多会话操作"
                      }
                    >
                      <MoreHorizontal size={17} />
                    </button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      className="agent-menu"
                      align="end"
                      sideOffset={6}
                    >
                      <DropdownMenu.Item asChild>
                        <Link
                          to={`/agents/trace/${encodeURIComponent(session.id)}`}
                        >
                          {en ? "Trace" : "运行 Trace"}
                        </Link>
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        disabled={busy || executing}
                        onSelect={() =>
                          void run(async () => {
                            if (session.capabilities?.session?.sync)
                              await request(
                                `/api/agent-sessions/${encodeURIComponent(session.id)}/sync`,
                                { method: "POST", body: "{}" },
                              );
                            await refresh();
                          })
                        }
                      >
                        {session.capabilities?.session?.sync
                          ? en
                            ? "Sync"
                            : "同步"
                          : en
                            ? "Refresh records"
                            : "刷新记录"}
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        disabled={busy || session.status === "closed"}
                        onSelect={() =>
                          void run(async () => {
                            put(
                              await request<AgentSession>(
                                `/api/agent-sessions/${encodeURIComponent(session.id)}/close`,
                                { method: "POST" },
                              ),
                            );
                            await refresh();
                          })
                        }
                      >
                        {en
                          ? "End runtime · keep history"
                          : "结束运行 · 保留历史"}
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              )}
            </div>
          } />
          {session?.archived && (
            <div className="archived-session-banner">
              {en ? "This conversation is archived." : "此会话已归档。"}
              <button
                className="button"
                onClick={() =>
                  void updateSession(session.id, { archived: false })
                }
              >
                {en ? "Restore conversation" : "恢复会话"}
              </button>
            </div>
          )}
          <AgentHistoryStatus session={session} en={en} />
          <AgentTranscript
            key={`transcript:${activeId}`}
            sessionId={activeId}
            session={session}
            ready={Boolean(session)}
            loading={loadingSession}
            loadError={detail.error?.message}
            onRetry={() => void detail.refetch()}
            en={en}
            working={
              session?.status === "running" && !stopping && !disconnected
            }
            onSource={onSource}
            onReview={onReview}
            onRegenerate={regenerate}
            regenerateDisabled={!canRegenerate || stopping || disconnected}
            searchOpen={searching}
            research={research}
            start={newConversation && (
              <AgentConversationStart
                en={en}
                engine={draftEngine?.label}
                isDefault={Boolean(draftEngine && draftEngine.id === defaultEngine?.id)}
                ready={canStart}
                starting={startingDraft}
                onPick={(prompt) => {
                  setDraft([draft.trimEnd(), prompt].filter(Boolean).join("\n\n").slice(0, 10_000));
                  composerInput.current?.focus();
                }}
              />
            )}
            onCloseSearch={() => {
              setSearchSession(undefined);
              searchTrigger.current?.focus();
            }}
            searchTarget={
              searchTarget?.sessionId === activeId ? searchTarget : undefined
            }
            openAt={openAt?.sessionId === activeId ? openAt : undefined}
          />
          <AgentComposer
            key={`composer:${activeId}`}
            session={session}
            inputRef={composerInput}
            newConversation={newConversation}
            canStart={canStart && !creating}
            starting={startingDraft}
            loading={loadingSession || profiles.isPending}
            draft={draft}
            setDraft={setDraft}
            images={images}
            onAddImages={(files) => void uploadImages(files)}
            onRemoveImage={id => void removeImage(id)}
            uploading={uploadingImages}
            imageError={imageError}
            en={en}
            submitting={isSubmitting}
            stopping={stopping}
            model={effectiveModel}
            effort={effort}
            models={modelOptions}
            efforts={effortOptions}
            setModel={setModel}
            setEffort={setEffort}
            onSend={send}
            commands={session?.capabilities?.commands ?? []}
            onStop={cancel}
            onRemove={(id) =>
              void run(async () => {
                await request(
                  `/api/agent-sessions/${encodeURIComponent(activeId!)}/queue/${encodeURIComponent(id)}`,
                  { method: "DELETE" },
                );
                await refresh();
              })
            }
            onEdit={editQueue}
            onResume={resumeQueue}
            failed={failure}
            onRetry={retry}
            onRecover={recover}
          />
        </section>
        <AgentResearchDrawer
          open={contextOpen}
          focusedCandidateId={focusedCandidateId}
          session={session}
          en={en}
          tab={tab}
          setTab={setTab}
          source={source}
          setSource={setSource}
          onClose={() => {
            setContextOpen(false);
            (tab === "changes" ? changesTrigger : contextTrigger).current?.focus();
          }}
          onReview={onReview}
          busy={busy}
          onReset={() =>
            void run(async () => {
              put(
                await request<AgentSession>(
                  `/api/agent-sessions/${encodeURIComponent(activeId!)}/permissions/reset`,
                  { method: "POST", body: "{}" },
                ),
              );
              await refresh();
            })
          }
        />
      </div>
      <Dialog.Root
        open={creating}
        onOpenChange={(value) => {
          if (value || actionLock.current) return;
          dialogAttempt.current = null;
          setCreating(false);
          setError("");
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content aria-describedby={undefined} className="dialog-content">
            <Dialog.Title>
              {en ? "New Agent session" : "新建 Agent 会话"}
            </Dialog.Title>

            <form onSubmit={create}>
              {creating && <AgentExecutionLocation en={en} />}
              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}
              <label className="form-field">
                {en ? "Agent adapter" : "Agent 适配器"}
                <SelectMenu
                  value={profileId || profile?.id || ""}
                  onChange={setProfileId}
                  ariaLabel={en ? "Agent adapter" : "Agent 适配器"}
                  options={available.map((item) => ({
                    value: item.id,
                    label: item.label,
                  }))}
                />
              </label>
              <label className="form-field">
                {en ? "Session title" : "会话标题"}
                <input
                  autoFocus
                  value={title}
                  maxLength={120}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className="form-field">
                {en ? "Model" : "模型"}
                <SelectMenu
                  value={model}
                  onChange={setModel}
                  ariaLabel={en ? "Session model" : "会话模型"}
                  options={modelOptions}
                />
              </label>
              <label className="form-field">
                {en ? "Reasoning effort" : "推理强度"}
                <SelectMenu
                  value={effort}
                  onChange={setEffort}
                  ariaLabel={en ? "Session reasoning effort" : "会话推理强度"}
                  options={effortOptions}
                />
              </label>
              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="button">
                    {en ? "Cancel" : "取消"}
                  </button>
                </Dialog.Close>
                <button
                  className="button primary"
                  disabled={busy || profile?.availability !== "ready"}
                >
                  {busy
                    ? en
                      ? "Creating…"
                      : "正在创建…"
                    : en
                      ? "Create"
                      : "创建"}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
