import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { api, projectId } from "@/shared/lib/api";
import { useUiStore } from "@/shared/state/ui";
import { useAgentSessions } from "@/features/agents/sessions/agentQueries";
import type { FirstRunState, GettingStartedTask } from "./firstRun";
import styles from "./GettingStartedChecklist.module.css";

type Checklist = Extract<FirstRunState, { stage: "checklist" }>;
type Candidate = { id: string; status: string; reviews?: Array<{ decision: string; reviewer?: { actorId?: string } }> };
type ResearchProgress = { topology: { nodes: unknown[] }; candidates: Candidate[] };

export function GettingStartedChecklist({ state, actorId, onChange }: {
  state: Checklist;
  actorId: string;
  onChange: (state?: FirstRunState) => void;
}) {
  const en = useUiStore(value => value.locale === "en");
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const research = useQuery({
    queryKey: ["research-context", projectId()],
    queryFn: () => api<ResearchProgress>("/api/research/context"),
  });
  const sessions = useAgentSessions();
  const nodes = research.data?.topology?.nodes?.length ?? 0;
  const topologyDone = nodes > 0 && (!state.examples || nodes > 2 || pathname === "/topology");
  const agentDone = sessions.data?.sessions.some(session => session.ownerUserId === actorId && (session.latestMessageCursor ?? 0) > 0) ?? false;
  const reviewDone = research.data?.candidates.some(candidate => candidate.reviews?.some(review =>
    review.reviewer?.actorId === actorId && (review.decision === "accept" || review.decision === "reject"),
  )) ?? false;

  useEffect(() => {
    const completed = new Set(state.completed);
    if (topologyDone) completed.add("topology");
    if (agentDone) completed.add("agent");
    if (reviewDone) completed.add("review");
    if (completed.size === state.completed.length) return;
    onChange(completed.size === 3 ? undefined : { ...state, completed: [...completed] });
  }, [state, topologyDone, agentDone, reviewDone, onChange]);

  if (pathname !== "/overview") return null;
  const pending = research.data?.candidates.find(candidate => candidate.status === "pending" || candidate.status === "deferred");
  const tasks: Array<{ key: GettingStartedTask; title: string; path: string }> = [
    { key: "topology", title: en ? "Explore the research topology" : "建立第一条研究脉络", path: "/topology" },
    { key: "agent", title: en ? "Send your first message to an Agent" : "发起一次科研对话", path: "/agents" },
    { key: "review", title: en ? "Review a proposed change" : "审阅一条科研候选", path: pending ? "/agents?candidate=" + encodeURIComponent(pending.id) : "/agents" },
  ];
  const label = en ? "Getting started" : "快速上手";
  return (
    <aside className={styles.panel} aria-label={label} translate="no">
      <header className={styles.header}>
        <button className={styles.heading} type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>
          <ChevronDown size={15} aria-hidden />
          <strong>{label}</strong><span>{state.completed.length}/3</span>
        </button>
        <button className={styles.dismiss} type="button" aria-label={en ? "Dismiss getting started" : "关闭新手引导"}
          title={en ? "Dismiss for this account" : "不再显示"} onClick={() => onChange()}>
          <X size={15} aria-hidden />
        </button>
      </header>
      {!collapsed && <ul className={styles.list}>
        {tasks.map(task => {
          const done = state.completed.includes(task.key);
          return (
            <li key={task.key}>
              <button className={styles.task} type="button" onClick={() => navigate(task.path)}>
                <span className={styles.marker} data-done={done} data-review={task.key === "review"} aria-hidden="true">
                  {done && <Check size={11} />}
                </span>
                <span>{task.title}{done && <span className="visually-hidden">{en ? ", complete" : "，已完成"}</span>}</span>
                <ChevronRight className={styles.arrow} size={14} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>}
    </aside>
  );
}
