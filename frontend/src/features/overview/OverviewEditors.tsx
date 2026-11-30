import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Pencil, Plus } from "lucide-react";
import { Link } from "react-router-dom";

import { researchGoalLimit } from "@domain/research/research-overview";
import type { OverviewAction, ResearchOverview } from "@domain/research/research-overview";
import type { ResearchRecord } from "@/features/research/model";
import { useUnsavedChanges } from "@/features/research/useResearch";
import { api, ApiClientError } from "@/shared/lib/api";
import { overviewKey } from "./overviewQueries";
import styles from "./OverviewPage.module.css";

export function OverviewGoal({ project, goal, canEdit, en }: { project: string; goal: string; canEdit: boolean; en: boolean }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ expectedGoal: string; value: string }>();
  const save = useMutation({
    mutationFn: ({ value, expectedGoal }: { value: string; expectedGoal: string }) => api<{ goal: string }>("/api/research-overview/goal", {
      method: "PATCH",
      headers: { "x-rw-project-id": project },
      body: JSON.stringify({ goal: value.trim(), expectedGoal }),
    }),
    onSuccess: async result => {
      const queryKey = overviewKey(project);
      await client.cancelQueries({ queryKey });
      client.setQueryData<ResearchOverview>(queryKey, current => current && { ...current, goal: result.goal });
      setDraft(undefined);
      await client.invalidateQueries({ queryKey: ["research-context", project] });
    },
    onError: async error => {
      if (error instanceof ApiClientError && error.code === "RESEARCH_GOAL_CONFLICT") {
        await client.invalidateQueries({ queryKey: overviewKey(project) });
      }
    },
  });
  const conflict = draft && draft.expectedGoal !== goal;
  const dirty = draft && draft.value.trim() !== draft.expectedGoal;
  useUnsavedChanges(Boolean(dirty && !save.isPending));
  const cancel = () => {
    setDraft(undefined);
    save.reset();
  };
  const heading = en ? "Research goal" : "研究目标";
  const placeholder = en ? "Write the question you want to answer" : "写下这个课题想解决的问题";

  return (
    <section className={styles.goal} aria-labelledby="overview-goal">
      <h2 id="overview-goal">{heading}</h2>
      {draft && canEdit ? (
        <form className={styles.editor} onSubmit={event => {
          event.preventDefault();
          if (dirty && !conflict && !save.isPending) save.mutate(draft);
        }}>
          <div className={styles.formRow}>
            <input
              autoFocus
              aria-label={heading}
              value={draft.value}
              placeholder={placeholder}
              maxLength={researchGoalLimit}
              readOnly={save.isPending}
              onChange={event => setDraft({ ...draft, value: event.target.value })}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) {
                  if (event.key === "Enter") event.preventDefault();
                  return;
                }
                if (event.key === "Escape" && !save.isPending) cancel();
              }}
            />
            <div className={styles.formButtons}>
              <button className="button" type="button" disabled={save.isPending} onClick={cancel}>{en ? "Cancel" : "取消"}</button>
              <button className="button primary" type="submit" disabled={!dirty || Boolean(conflict) || save.isPending}>
                {save.isPending ? (en ? "Saving…" : "保存中…") : (en ? "Save goal" : "保存目标")}
              </button>
            </div>
          </div>
          {conflict ? (
            <div className={styles.errorLine} role="alert">
              <span>{en ? "The goal changed while you were editing." : "研究目标在编辑期间更新了。"} {goal || (en ? "The current goal is empty." : "当前目标为空。")}</span>
              <button className="button" type="button" disabled={save.isPending} onClick={() => {
                save.reset();
                setDraft({ ...draft, expectedGoal: goal });
              }}>{en ? "Keep my draft" : "保留我的草稿"}</button>
            </div>
          ) : save.error && <p className={styles.formError} role="alert">{save.error.message}</p>}
        </form>
      ) : canEdit ? (
        <button
          className={styles.goalButton}
          type="button"
          aria-label={en ? "Edit research goal" : "编辑研究目标"}
          onClick={() => setDraft({ expectedGoal: goal, value: goal })}
        >
          <span data-empty={!goal || undefined}>{goal || placeholder}</span>
          <Pencil size={14} aria-hidden="true" />
        </button>
      ) : (
        <p className={styles.readOnlyGoal} data-empty={!goal || undefined}>{goal || (en ? "No goal recorded." : "尚未填写研究目标。")}</p>
      )}
    </section>
  );
}

type PlanUpdate = { title: string; requestId: string } | { action: OverviewAction };

export function OverviewPlan({ project, actions, upcoming, canEdit, en }: {
  project: string;
  actions: OverviewAction[];
  upcoming: ResearchOverview["upcoming"];
  canEdit: boolean;
  en: boolean;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ title: string; requestId?: string }>();
  const save = useMutation({
    mutationFn(update: PlanUpdate) {
      const body = "action" in update
        ? { actionId: update.action.id, recordId: update.action.recordId, status: "done", expectedRevision: update.action.revision }
        : update;
      return api<ResearchRecord>("/api/research-overview/actions", {
        method: "action" in update ? "PATCH" : "POST",
        headers: { "x-rw-project-id": project },
        body: JSON.stringify(body),
      });
    },
    onSuccess: async (record, update) => {
      if ("title" in update) setDraft(undefined);
      await Promise.all([
        client.invalidateQueries({ queryKey: overviewKey(project) }),
        client.invalidateQueries({ queryKey: ["research-records", project] }),
        client.invalidateQueries({ queryKey: ["research-record", project, record.id] }),
        client.invalidateQueries({ queryKey: ["research-record-revisions", project, record.id] }),
        client.invalidateQueries({ queryKey: ["research-history", project] }),
      ]);
    },
    onError: async error => {
      if (error instanceof ApiClientError && (error.status === 409 || error.status === 404)) {
        await client.invalidateQueries({ queryKey: overviewKey(project) });
      }
    },
  });
  useUnsavedChanges(Boolean(draft?.title.trim() && !save.isPending));
  if (!canEdit && !actions.length && !upcoming.length) return null;

  const cancel = () => {
    setDraft(undefined);
    save.reset();
  };
  const today = new Date().toLocaleDateString("sv-SE");
  const label = en ? "Add a next step" : "添加下一步";
  const locale = en ? "en-GB" : "zh-CN";
  return (
    <section className={styles.section} aria-labelledby="overview-plan">
      <header className={styles.sectionHead}>
        <h2 className={styles.sectionTitle} id="overview-plan">{en ? "Next steps" : "下一步计划"}</h2>
        {canEdit && !draft && (
          <button className={styles.textAction} type="button" disabled={save.isPending} onClick={() => { save.reset(); setDraft({ title: "" }); }}>
            <Plus size={14} aria-hidden="true" />{label}
          </button>
        )}
      </header>
      {(actions.length > 0 || upcoming.length > 0) && (
        <ul className={styles.list}>
          {actions.map(action => {
            const checking = save.isPending && save.variables && "action" in save.variables && save.variables.action.id === action.id;
            return (
              <li key={action.recordId + ":" + action.id} className={styles.actionRow}>
                {canEdit && (
                  <input
                    className={styles.actionCheck}
                    type="checkbox"
                    checked={Boolean(checking)}
                    disabled={save.isPending}
                    aria-label={(en ? "Complete " : "完成 ") + action.text}
                    onChange={() => save.mutate({ action })}
                  />
                )}
                <Link to={"/records/" + encodeURIComponent(action.recordId)} className={styles.actionLink} title={action.text}>{action.text}</Link>
                {action.dueDate && (
                  <small className={styles.statusLabel} data-status={action.dueDate < today ? "review" : undefined}>
                    {action.dueDate < today ? (en ? "Overdue" : "已逾期") : <time dateTime={action.dueDate}>{action.dueDate}</time>}
                  </small>
                )}
              </li>
            );
          })}
          {upcoming.map(item => (
            <li key={item.id} className={styles.actionRow}>
              <CalendarClock size={15} aria-hidden="true" />
              <Link to={"/records/" + encodeURIComponent(item.id)} className={styles.actionLink}>{item.title}</Link>
              <time className={styles.meta} dateTime={item.scheduledAt}>{new Date(item.scheduledAt).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
            </li>
          ))}
        </ul>
      )}
      {canEdit && draft && (
        <form className={styles.formRow} onSubmit={event => {
          event.preventDefault();
          if (!draft.title.trim() || save.isPending) return;
          const requestId = draft.requestId ?? crypto.randomUUID();
          setDraft({ ...draft, requestId });
          save.mutate({ title: draft.title.trim(), requestId });
        }}>
          <input autoFocus aria-label={label} placeholder={en ? "Write one concrete action" : "写下一个具体行动"} value={draft.title} maxLength={240}
            readOnly={save.isPending} onChange={event => setDraft({ title: event.target.value })}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) {
                if (event.key === "Enter") event.preventDefault();
                return;
              }
              if (event.key === "Escape" && !save.isPending) cancel();
            }} />
          <div className={styles.formButtons}>
            <button className="button" type="button" disabled={save.isPending} onClick={cancel}>{en ? "Cancel" : "取消"}</button>
            <button className="button primary" type="submit" disabled={!draft.title.trim() || save.isPending}>{en ? "Add" : "添加"}</button>
          </div>
        </form>
      )}
      {save.error && <p className={styles.formError} role="alert">{save.error.message}</p>}
      {save.isSuccess && <p className={styles.confirmation} role="status">{"action" in save.variables ? (en ? "Action completed" : "行动已完成") : (en ? "Action added" : "已添加下一步")}</p>}
    </section>
  );
}
