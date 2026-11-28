import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction, RefObject } from "react";
import type { AgentSession, AgentImageAttachment } from "@/shared/types/api";
import type { AgentSubmission } from "./components/AgentComposer";
import { AgentTurnInputSchema } from "@/shared/types/schemas";
import { findAgentCommand, parseAgentCommand } from "@domain/agents/agent-commands";
import {
  agentStorageKey,
  readAgentStorage,
  writeAgentStorage,
} from "../sessions/agentStorage";

type Failure = { input: AgentSubmission; error: string; fromReply?: boolean };
type Requester = <T>(path: string, options?: RequestInit) => Promise<T>;
type Options = {
  activeId?: string;
  activeRef: RefObject<string | undefined>;
  session?: AgentSession;
  draft: string;
  images: AgentImageAttachment[];
  model: string;
  effort: string;
  uploadingImages: boolean;
  en: boolean;
  storageScope: string;
  key: string;
  setDraft: (text: string) => void;
  setImages: Dispatch<SetStateAction<AgentImageAttachment[]>>;
  setDraftState: Dispatch<SetStateAction<{ key: string; value: string }>>;
  put: (session: AgentSession) => void;
  refresh: (id?: string) => Promise<unknown>;
  request: Requester;
  setError: (text: string) => void;
};
export function useAgentSubmission({
  activeId,
  activeRef,
  session,
  draft,
  images,
  model,
  effort,
  uploadingImages,
  en,
  storageScope,
  key,
  setDraft,
  setImages,
  setDraftState,
  put,
  refresh,
  request,
  setError,
}: Options) {
  const [sending, setSending] = useState<string[]>([]),
    sendingIds = useRef(new Set<string>());
  const [failures, setFailures] = useState<Record<string, Failure>>({});
  useEffect(() => {
    if (!activeId || !session || sendingIds.current.has(activeId)) return;
    const outboxKey = agentStorageKey("outbox", activeId, storageScope),
      value = readAgentStorage<Failure | undefined>(outboxKey, undefined);
    if (!value?.input?.clientMessageId) return;
    const accepted = [
      ...(session.turns ?? []),
      ...(session.queuedMessages ?? []),
    ].some(
      (message) =>
        (message as { clientMessageId?: string }).clientMessageId ===
        value.input.clientMessageId,
    );
    if (accepted) {
      writeAgentStorage(outboxKey, undefined);
      const acceptedImages = new Set(
        value.input.attachments?.map((image) => image.id),
      );
      if (!value.fromReply && acceptedImages.size)
        setImages((current) =>
          current.filter((image) => !acceptedImages.has(image.id)),
        );
      if (!value.fromReply && readAgentStorage(key, "") === value.input.text) {
        writeAgentStorage(key, "");
        setDraftState({ key, value: "" });
      }
      setFailures((current) => {
        if (!current[activeId]) return current;
        const next = { ...current };
        delete next[activeId];
        return next;
      });
    } else
      setFailures((current) =>
        current[activeId]?.input.clientMessageId === value.input.clientMessageId
          ? current
          : { ...current, [activeId]: value },
      );
  }, [activeId, session, key, storageScope, setImages, setDraftState]);
  const submit = async (
    input: AgentSubmission,
    target: AgentSession,
    { retry = false, fromReply = false }: { retry?: boolean; fromReply?: boolean } = {},
  ) => {
    const id = target.id,
      currentSession = id === activeId,
      capturedKey = agentStorageKey("draft", id, storageScope),
      capturedImagesKey = agentStorageKey("images", id, storageScope),
      outboxKey = agentStorageKey("outbox", id, storageScope);
    if (target.archived || sendingIds.current.has(id))
      return;
    sendingIds.current.add(id);
    setSending((current) => [...current, id]);
    writeAgentStorage(outboxKey, {
      input,
      fromReply,
      error: en
        ? "Previous submission status is uncertain. Retry with the original message ID."
        : "上一条消息的提交状态需要确认，可用原标识重试。",
    });
    if (!fromReply && currentSession && (!retry || draft === input.text)) setDraft("");
    const submittedImages = new Set(
      input.attachments?.map((image) => image.id),
    );
    if (!fromReply && currentSession && submittedImages.size)
      setImages((current) =>
        current.filter((image) => !submittedImages.has(image.id)),
      );
    try {
      if (["detached", "failed", "closed"].includes(target.status))
        put(
          await request<AgentSession>(
            `/api/agent-sessions/${encodeURIComponent(id)}/resume`,
            {
              method: "POST",
              body: JSON.stringify({
                model: input.model,
                reasoningEffort: input.reasoningEffort,
              }),
            },
          ),
        );
      await request(`/api/agent-sessions/${encodeURIComponent(id)}/${input.command ? "commands" : "turns"}`, {
        method: "POST",
        body: JSON.stringify(input.command ? {
          ...input.command,
          id: input.clientMessageId,
          model: input.model,
          reasoningEffort: input.reasoningEffort,
        } : {
          text: input.text,
          model: input.model,
          reasoningEffort: input.reasoningEffort,
          clientMessageId: input.clientMessageId,
          attachmentIds:
            input.attachments?.map((image) => image.id) ?? input.attachmentIds,
        }),
      });
      writeAgentStorage(outboxKey, undefined);
      setFailures((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      if (activeRef.current === id) setError("");
      await refresh(id);
    } catch (cause) {
      const message =
        cause instanceof Error
          ? cause.message
          : en
            ? "Message submission failed"
            : "消息发送失败";
      writeAgentStorage(outboxKey, { input, error: message, fromReply });
      setFailures((current) => ({
        ...current,
        [id]: { input, error: message, fromReply },
      }));
      if (!fromReply && !readAgentStorage(capturedKey, "")) {
        writeAgentStorage(capturedKey, input.text);
        if (activeRef.current === id)
          setDraftState({ key: capturedKey, value: input.text });
      }
      if (
        !fromReply &&
        input.attachments?.length &&
        !readAgentStorage<AgentImageAttachment[]>(capturedImagesKey, []).length
      ) {
        writeAgentStorage(capturedImagesKey, input.attachments);
        if (activeRef.current === id) setImages(input.attachments);
      }
    } finally {
      sendingIds.current.delete(id);
      setSending((current) => current.filter((value) => value !== id));
    }
  };
  const send = () => {
    if (!session || (!draft.trim() && !images.length) || uploadingImages)
      return;
    try {
      const input = AgentTurnInputSchema.parse({
        text: draft,
        attachmentIds: images.map((image) => image.id),
        model: model || undefined,
        reasoningEffort: effort,
      });
      const parsed = parseAgentCommand(input.text);
      const command = parsed && findAgentCommand(session.capabilities?.commands ?? [], parsed.name);
      if (parsed && (!command || images.length)) {
        setError(images.length
          ? en ? "Agent commands cannot include images." : "Agent 命令不能附带图片。"
          : en ? "This Agent does not support that command." : "当前 Agent 不支持该命令。");
        return;
      }
      void submit({
        ...input,
        reasoningEffort: effort,
        clientMessageId: crypto.randomUUID(),
        attachments: images,
        ...(parsed && command ? { command: { name: command.name, arguments: parsed.arguments } } : {}),
      }, session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "输入无效");
    }
  };
  const failure = activeId ? failures[activeId] : undefined;
  const isSubmitting = Boolean(activeId && sending.includes(activeId));
  const canRegenerate = Boolean(session && !session.archived && !failure && !isSubmitting &&
    !session.queuedMessages?.length && !session.pendingApprovals?.length &&
    ["ready", "detached", "closed", "failed"].includes(session.status));
  const regenerate = (prompt: { text?: string; attachments?: AgentImageAttachment[] }) => {
    if (!session || !canRegenerate) return;
    try {
      const input = AgentTurnInputSchema.parse({
        text: prompt.text ?? "",
        attachmentIds: prompt.attachments?.map(image => image.id),
        model: model || undefined,
        reasoningEffort: effort,
      });
      void submit({
        ...input,
        reasoningEffort: effort,
        clientMessageId: crypto.randomUUID(),
        attachments: prompt.attachments,
      }, session, { fromReply: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "输入无效");
    }
  };
  const recover = () => {
    if (!failure) return;
    setDraft(failure.input.text);
    setImages(failure.input.attachments ?? []);
    writeAgentStorage(agentStorageKey("outbox", activeId, storageScope), undefined);
    setFailures((current) => {
      const next = { ...current };
      delete next[activeId!];
      return next;
    });
  };
  return {
    send,
    sendFirst: (target: AgentSession, text: string) =>
      submit({ text, model: model || undefined, reasoningEffort: effort, clientMessageId: crypto.randomUUID() }, target),
    failure,
    recover,
    regenerate,
    canRegenerate,
    retry: () => {
      if (failure && session) void submit(failure.input, session, { retry: true, fromReply: failure.fromReply });
    },
    isSubmitting,
  };
}
