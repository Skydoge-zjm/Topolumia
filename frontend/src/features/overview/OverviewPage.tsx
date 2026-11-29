import { ArrowRight, BookOpen, FlaskConical, GitBranch, MessageSquarePlus, NotebookPen, Plus } from "lucide-react";
import { Link } from "react-router-dom";

import { historyKinds, historyOutcomes } from "@domain/research/research-history";
import type { OverviewAttention, ResearchOverview } from "@domain/research/research-overview";
import { nodeUrl, objectUrl, text } from "@/features/research/model";
import { useResearchPermissions } from "@/features/research/useResearch";
import { PageBar, PageSplitShell } from "@/shared/layout/PageSplitShell";
import { projectId } from "@/shared/lib/api";
import { useUiStore } from "@/shared/state/ui";
import { LoadingSkeleton } from "@/shared/ui/LoadingSkeleton";
import { OverviewGoal, OverviewPlan } from "./OverviewEditors";
import { useResearchOverview } from "./overviewQueries";
import styles from "./OverviewPage.module.css";

const startSessionUrl = "/agents?new=1";
const recordUrl = (id: string) => "/records/" + encodeURIComponent(id);

export function OverviewPage() {
  const project = projectId();
  return <OverviewWorkspace key={project} project={project} />;
}

function OverviewWorkspace({ project }: { project: string }) {
  const en = useUiStore(state => state.locale) === "en";
  const permissions = useResearchPermissions();
  const query = useResearchOverview(project);
  const overview = query.data;
  const decisions = overview?.attention.filter(item => item.kind !== "running") ?? [];
  const runningCount = (overview?.attention.length ?? 0) - decisions.length;
  const reviewedNodes = new Set(decisions.flatMap(item =>
    "object" in item && item.object.kind === "node" ? [item.object.id] : [],
  ));
  const outputs = overview?.artifacts.filter(item => item.source === "record" || !reviewedNodes.has(item.id)) ?? [];
  const shownTitles = new Set([
    ...decisions.map(item => text(item.title, en)),
    ...outputs.map(item => text(item.title, en)),
    ...(overview?.actions ?? []).map(item => item.text),
    ...(overview?.upcoming ?? []).map(item => item.title),
  ]);

  return (
    <PageSplitShell>
      <section className="wb-page" translate="no">
        <h1 className="visually-hidden">{en ? "Research overview" : "研究总览"}</h1>
        <PageBar
          left={overview && !query.isError && <OverviewStatus reviewCount={decisions.length} runningCount={runningCount} en={en} />}
          right={<>
            <Link className="button" to="/topology">
              <GitBranch size={16} aria-hidden="true" />{en ? "Open topology" : "打开拓扑"}
            </Link>
            {permissions.startAgent && (
              <Link className="button primary" to={startSessionUrl}>
                <MessageSquarePlus size={16} aria-hidden="true" />{en ? "Start session" : "发起会话"}
              </Link>
            )}
          </>}
        />
        <div className={styles.page}>
          {query.isPending && <LoadingSkeleton label={en ? "Loading research overview…" : "正在读取研究总览…"} />}
          {query.isError && (
            <div className={styles.errorLine} role="alert">
              <span>{en ? "Could not load the latest overview." : "未能读取最新的研究总览。"} {query.error.message}</span>
              <button className="button" type="button" onClick={() => void query.refetch()}>{en ? "Retry" : "重试"}</button>
            </div>
          )}
          {overview && (
            <div className={styles.columns}>
              <div className={styles.brief}>
                <OverviewGoal project={project} goal={overview.goal} canEdit={permissions.nodes} en={en} />
                {overview.empty ? (
                  <Kickoff canCreate={permissions.nodes} canStart={permissions.startAgent} en={en} />
                ) : (
                  <>
                    <DecisionInbox items={decisions} en={en} />
                    <OverviewPlan project={project} actions={overview.actions} upcoming={overview.upcoming} canEdit={permissions.records} en={en} />
                    <ResearchOutputs items={outputs} canCreate={permissions.nodes} en={en} />
                  </>
                )}
              </div>
              <aside className={styles.context} aria-label={en ? "Project context" : "项目概况与动态"}>
                <OverviewCounts counts={overview.counts} en={en} />
                {!overview.empty && (
                  <RecentSessions items={overview.sessions} attention={overview.attention} canStart={permissions.startAgent} en={en} />
                )}
                <RecentProgress items={overview.activity} shownTitles={shownTitles} en={en} />
              </aside>
            </div>
          )}
        </div>
      </section>
    </PageSplitShell>
  );
}

function OverviewStatus({ reviewCount, runningCount, en }: { reviewCount: number; runningCount: number; en: boolean }) {
  const label = reviewCount ? (en ? reviewCount + " awaiting review" : reviewCount + " 项待你拍板")
    : runningCount ? (en ? runningCount + " running" : runningCount + " 个会话运行中")
    : (en ? "Nothing awaiting review" : "无待审事项");
  return (
    <p className={styles.headerStatus}>
      <span className={styles.dot} data-status={reviewCount ? "review" : "running"} aria-hidden="true" />
      <span className={styles.statusText} title={label}>{label}</span>
    </p>
  );
}

function Kickoff({ canCreate, canStart, en }: { canCreate: boolean; canStart: boolean; en: boolean }) {
  if (!canCreate && !canStart) return null;
  return (
    <section className={styles.section} aria-labelledby="overview-kickoff">
      <h2 id="overview-kickoff" className={styles.sectionTitle}>{en ? "Start your research" : "开始研究"}</h2>
      <div className={styles.kickoff}>
        {canCreate && <>
          <Link to="/topology/new?kind=paper"><BookOpen size={16} aria-hidden="true" />{en ? "Add a paper" : "导入文献"}<ArrowRight size={14} aria-hidden="true" /></Link>
          <Link to="/topology/new?kind=experiment"><FlaskConical size={16} aria-hidden="true" />{en ? "Create an experiment" : "新建实验"}<ArrowRight size={14} aria-hidden="true" /></Link>
        </>}
        {canStart && (
          <Link to={startSessionUrl}><MessageSquarePlus size={16} aria-hidden="true" />{en ? "Start an Agent session" : "发起 Agent 会话"}<ArrowRight size={14} aria-hidden="true" /></Link>
        )}
      </div>
    </section>
  );
}

function OverviewCounts({ counts, en }: { counts: ResearchOverview["counts"]; en: boolean }) {
  const items = [
    { label: en ? "Papers" : "文献", count: counts.paper, to: "/topology?kind=paper" },
    { label: en ? "Experiments" : "实验", count: counts.experiment, to: "/topology?kind=experiment" },
    { label: en ? "Research notes" : "研究笔记", count: counts.note, to: "/topology?kind=note" },
    { label: en ? "Research relations" : "科研关系", count: counts.relations, to: "/topology?connections=relations" },
  ];
  return (
    <section className={styles.section} aria-labelledby="overview-structure">
      <h2 id="overview-structure" className={styles.contextTitle}>{en ? "Research structure" : "研究结构"}</h2>
      <nav className={styles.counts} aria-label={en ? "Research objects and relations" : "科研对象与关系"}>
        {items.map(({ label, count, to }) => <Link key={to} to={to}><span>{label}</span><strong>{count}</strong></Link>)}
      </nav>
    </section>
  );
}

function attentionDetails(item: OverviewAttention, en: boolean) {
  if (item.kind === "candidate") return {
    title: item.title || (en ? "Research proposal" : "科研提议"),
    label: item.deferred ? (en ? "Deferred" : "已暂缓") : (en ? "Change to review" : "待审变更"),
    detail: (en ? "Proposal" : "提议") + " v" + item.revision,
    to: "/agents?candidate=" + encodeURIComponent(item.id),
    action: en ? "Review change" : "审阅变更",
  };
  if ("object" in item) return {
    title: text(item.title, en),
    label: item.kind === "premise" ? (en ? "Premise challenged" : "实验前提受质疑") : (en ? "Contradicted" : "存在反驳"),
    detail: item.kind === "premise"
      ? (en ? "Depends on " : "依赖 ") + text(item.related, en)
      : (en ? "Challenged by " : "反驳来自 ") + text(item.related, en),
    to: objectUrl(item.object),
    action: en ? "View object" : "查看对象",
  };
  return {
    title: item.title,
    label: en ? "Approval required" : "等待审批",
    detail: item.detail,
    to: "/agents?session=" + encodeURIComponent(item.id) + "&approval=1",
    action: en ? "Open session" : "打开会话",
  };
}

function DecisionInbox({ items, en }: { items: OverviewAttention[]; en: boolean }) {
  if (!items.length) return null;
  return (
    <section className={styles.inbox} aria-labelledby="overview-inbox">
      <header className={styles.inboxHead}>
        <span className={styles.dot} data-status="review" aria-hidden="true" />
        <h2 id="overview-inbox" className={styles.sectionTitle}>{en ? "Needs your decision" : "待你拍板"}</h2>
        <span className={styles.inboxCount} aria-hidden="true">{items.length}</span>
      </header>
      <ul className={styles.list}>
        {items.map(item => {
          const row = attentionDetails(item, en);
          return (
            <li className={styles.inboxRow} key={item.kind + ":" + item.id}>
              <div className={styles.itemText}>
                <div className={styles.inboxItemTitle}>
                  <span className={styles.statusLabel} data-status="review">{row.label}</span>
                  <strong>{row.title}</strong>
                </div>
                {row.detail && <small className={styles.meta} title={row.detail}>{row.detail}</small>}
              </div>
              <Link className={styles.textAction} to={row.to} aria-label={row.action + " · " + row.title}>
                {row.action}<ArrowRight size={14} aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ResearchOutputs({ items, canCreate, en }: { items: ResearchOverview["artifacts"]; canCreate: boolean; en: boolean }) {
  if (!items.length && !canCreate) return null;
  return (
    <section className={`${styles.section} ${styles.outputs}`} aria-labelledby="overview-outputs">
      <header className={styles.sectionHead}>
        <h2 id="overview-outputs" className={styles.sectionTitle}>{en ? "Key notes and experiments" : "关键笔记与实验"}</h2>
        {canCreate && (
          <div className={styles.headActions}>
            <Link className={styles.textAction} to="/topology/new?kind=note" aria-label={en ? "Create research note" : "新建研究笔记"}>
              <Plus size={14} aria-hidden="true" />{en ? "Note" : "笔记"}
            </Link>
            <Link className={styles.textAction} to="/topology/new?kind=experiment" aria-label={en ? "Create experiment" : "新建实验"}>
              <Plus size={14} aria-hidden="true" />{en ? "Experiment" : "实验"}
            </Link>
          </div>
        )}
      </header>
      {items.length > 0 && (
        <ul className={styles.list}>
          {items.map(item => {
            const Icon = item.kind === "note" ? NotebookPen : FlaskConical;
            const summary = text(item.summary, en);
            const label = item.source === "record" ? (en ? "Experiment review" : "实验复盘")
              : item.kind === "note" ? (en ? "Note" : "笔记") : (en ? "Experiment" : "实验");
            return (
              <li key={item.source + ":" + item.id}>
                <Link className={styles.itemLink} to={item.source === "node" ? nodeUrl(item.id) : recordUrl(item.id)}>
                  <Icon size={15} aria-hidden="true" />
                  <span className={styles.itemText}>
                    <strong>{text(item.title, en)}</strong>
                    <small className={styles.meta} title={summary}>{label}{summary && " · " + summary}</small>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RecentSessions({ items, attention, canStart, en }: {
  items: ResearchOverview["sessions"];
  attention: OverviewAttention[];
  canStart: boolean;
  en: boolean;
}) {
  const awaitingApproval = new Set(attention.filter(item => item.kind === "approval").map(item => item.id));
  const recent = items.filter(item => !awaitingApproval.has(item.id));
  const olderRunning = attention.filter(item => item.kind === "running" && !items.some(session => session.id === item.id));
  const hasSessions = recent.length > 0 || olderRunning.length > 0;
  if (!hasSessions && awaitingApproval.size > 0) return null;
  return (
    <section className={styles.section} aria-labelledby="overview-sessions">
      <h2 id="overview-sessions" className={styles.contextTitle}>{en ? "Recent sessions" : "最近会话"}</h2>
      {hasSessions ? (
        <ul className={styles.list}>
          {recent.map(session => {
            const params = new URLSearchParams({ session: session.id });
            if (session.eventId) params.set("message", session.eventId);
            const running = session.status === "running";
            return (
              <li key={session.id}>
                <Link className={styles.itemLink} to={"/agents?" + params.toString()}>
                  <span className={styles.dot} data-status={running ? "running" : undefined} aria-hidden="true" />
                  <span className={styles.itemText}>
                    <strong title={session.title}>{session.title}</strong>
                    {session.snippet && <small className={styles.meta} title={session.snippet}>{session.snippet}</small>}
                    <span className={`${styles.meta} ${styles.contextMeta}`}>
                      <span title={session.engine}>{session.engine}</span>
                      {running && <span className={styles.statusLabel} data-status="running">{en ? "Running" : "运行中"}</span>}
                      <OverviewTime value={session.updatedAt} en={en} />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
          {olderRunning.map(session => (
            <li key={session.id}>
              <Link className={styles.itemLink} to={"/agents?session=" + encodeURIComponent(session.id)}>
                <span className={styles.dot} data-status="running" aria-hidden="true" />
                <span className={styles.itemText}>
                  <strong>{text(session.title, en)}</strong>
                  <small className={styles.statusLabel} data-status="running">{en ? "Running" : "运行中"}</small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.emptyContext}>
          {en ? "No sessions yet." : "暂无会话记录"}
          {canStart && <Link className={styles.textAction} to={startSessionUrl}>{en ? "Start a session" : "发起 Agent 会话"}<ArrowRight size={14} aria-hidden="true" /></Link>}
        </p>
      )}
    </section>
  );
}

function RecentProgress({ items, shownTitles, en }: { items: ResearchOverview["activity"]; shownTitles: Set<string>; en: boolean }) {
  if (!items.length) return null;
  return (
    <section className={styles.section} aria-labelledby="overview-progress">
      <header className={styles.sectionHead}>
        <h2 id="overview-progress" className={styles.contextTitle}>{en ? "Recent activity" : "近期动态"}</h2>
        <Link className={styles.textAction} to="/records">{en ? "Full history" : "全部历程"}<ArrowRight size={14} aria-hidden="true" /></Link>
      </header>
      <ul className={styles.list}>
        {items.map(item => {
          const verb = historyKinds[item.kind]?.[en ? "en" : "zh"] ?? (en ? "Research update" : "科研更新");
          const title = text(item.title, en);
          const showTitle = title && !shownTitles.has(title);
          const status = ["pending", "deferred", "rejected"].includes(item.outcome) ? historyOutcomes[item.outcome]?.[en ? 1 : 0] : undefined;
          return (
            <li key={item.id}>
              <Link className={styles.itemLink} to={"/records/history/" + encodeURIComponent(item.id)} title={title || undefined}>
                <span className={styles.itemText}>
                  <strong>{showTitle ? title : verb}</strong>
                  {!showTitle && title && <span className="visually-hidden">{title}</span>}
                  <span className={`${styles.meta} ${styles.contextMeta}`}>
                    {showTitle && <span>{verb}</span>}
                    {status && <span className={styles.statusLabel} data-status={item.outcome === "rejected" ? undefined : "review"}>{status}</span>}
                    <OverviewTime value={item.occurredAt} en={en} />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function OverviewTime({ value, en }: { value: string; en: boolean }) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const locale = en ? "en-GB" : "zh-CN";
  const elapsed = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  const time = { hour: "2-digit", minute: "2-digit" } as const;
  const label = elapsed === 0 ? (en ? "Just now" : "刚刚")
    : elapsed < 60 ? new Intl.RelativeTimeFormat(locale, { style: "short" }).format(-elapsed, "minute")
    : date.toLocaleString(locale, { month: "short", day: "numeric", ...time });
  return <time className={styles.meta} dateTime={value} title={date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}>{label}</time>;
}
