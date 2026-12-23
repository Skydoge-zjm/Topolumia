import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileText, GitPullRequest, Layers, Network, Trash2 } from "lucide-react";
import { historyKinds, historyCategories, historyOutcomes } from "@domain/research/research-history";
import { api, projectId } from "@/shared/lib/api";
import { useDebouncedValue } from "@/shared/lib/useDebouncedValue";
import { SelectMenu } from "@/shared/ui/SelectMenu";
import { text } from "../model";
import { outcomeTone, type HistoryEvent } from "./model";
import { LoadingSkeleton } from "@/shared/ui/LoadingSkeleton";
import { ResearchPagination } from "../components/ResearchPagination";

const pageSize = 40;

function queryOffset(value: string | null) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

export function ResearchHistoryPanel({ en }: { en: boolean }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const search = params.get("history-q") ?? "";
  const querySearch = useDebouncedValue(search);
  const category = params.get("history-category") ?? "";
  const actor = params.get("history-actor") ?? "";
  const outcome = params.get("history-outcome") ?? "";
  const offset = queryOffset(params.get("history-offset"));
  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "history-offset") next.delete("history-offset");
    setParams(next, { replace: true });
  };
  const query = useQuery({
    queryKey: ["research-history", projectId(), querySearch, category, actor, outcome, offset],
    queryFn: ({ signal }) => api<{ items: HistoryEvent[]; total: number; nextOffset: number | null }>(
      `/api/research-history?${new URLSearchParams({ q: querySearch, category, actor, outcome, offset: String(offset) })}`,
      { signal },
    ),
    refetchInterval: 10000,
  });
  return <div><div className="research-toolbar">
    <input aria-label={en ? "Search research history" : "搜索科研历程"} placeholder={en ? "Search actions, objects or participants…" : "搜索行为、科研对象或参与者…"} value={search} onChange={event => updateFilter("history-q", event.target.value)} />
    <SelectMenu ariaLabel={en ? "History category" : "科研事件类型"} value={category} onChange={value => updateFilter("history-category", value)} options={[{ value: "", label: en ? "All research events" : "全部科研事件" }, ...Object.entries(historyCategories).map(([value, labels]) => ({ value, label: labels[en ? 1 : 0] }))]} />
    <SelectMenu ariaLabel={en ? "Participants" : "事件参与方"} value={actor} onChange={value => updateFilter("history-actor", value)} options={[{ value: "", label: en ? "All participants" : "全部参与方" }, { value: "human", label: en ? "Researchers" : "研究者" }, { value: "agent", label: "Agent" }, { value: "system", label: en ? "System" : "系统" }]} />
    <SelectMenu ariaLabel={en ? "Event outcome" : "科研事件结果"} value={outcome} onChange={value => updateFilter("history-outcome", value)} options={[{ value: "", label: en ? "All outcomes" : "全部结果" }, ...Object.entries(historyOutcomes).map(([value, labels]) => ({ value, label: labels[en ? 1 : 0] }))]} />
    <span className="research-toolbar-count" aria-live="polite">{query.data && (en ? `${query.data.total} events` : `${query.data.total} 项事件`)}</span>
  </div>
    {query.error && <p role="alert">{query.error.message}<button className="button" onClick={() => void query.refetch()}>{en ? "Retry" : "重试"}</button></p>}
    {query.isPending && <LoadingSkeleton layout="list-rows" label={en ? "Reading research history…" : "载入科研历程…"} />}
    <div className="research-history-list">{query.data?.items.map(event => <HistoryEntry key={event.id} event={event} en={en} search={location.search} />)}</div>
    {!query.isPending && !query.error && !query.data?.items.length && <div className="research-empty research-record-empty"><Network size={30} /><h2>{en ? "No research events" : "暂无科研事件"}</h2></div>}
    <ResearchPagination page={query.data} offset={offset} pageSize={pageSize} onChange={nextOffset => updateFilter("history-offset", String(nextOffset))} en={en} />
  </div>;
}

export function HistoryEntry({ event, en, search = "" }: { event: HistoryEvent; en: boolean; search?: string }) {
  const Icon = event.kind.endsWith("deleted") ? Trash2 : event.category === "proposals" ? GitPullRequest : event.category === "groups" ? Layers : event.category === "records" || event.category === "series" ? FileText : Network;
  const subjects = event.changes.slice(0, 3).map(change => text(change.subject.label, en)).join(" · ");
  const initiator = event.initiatedBy && (event.initiatedBy.id !== event.actor.id || event.initiatedBy.type !== event.actor.type) ? event.initiatedBy : null;
  return <Link to={{ pathname: `/records/history/${event.id}`, search }} className={`research-history-entry outcome-${event.outcome}`}><span className="research-history-icon" aria-hidden="true"><Icon size={17} /></span><div><header><strong title={event.actor.name}>{event.actor.name}</strong><span className="research-history-action">{historyKinds[event.kind]?.[en ? "en" : "zh"] ?? event.kind}</span><time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString(en ? "en-GB" : "zh-CN")}</time><span className="research-badge" data-tone={outcomeTone(event.outcome)}>{historyOutcomes[event.outcome]?.[en ? 1 : 0] ?? event.outcome}</span></header>
    <div className="research-history-details"><span className="research-history-subjects" title={subjects}>{subjects}{event.changeCount > 3 && ` +${event.changeCount - 3}`}</span>{event.reason && <span className="research-history-reason" title={event.reason}>{event.reason}</span>}{event.proposal && <span className="research-history-proposal">v{event.proposal.revision}</span>}{initiator && <span className="research-history-origin">{en ? `Started by ${initiator.name}` : `发起方：${initiator.name}`}</span>}</div></div></Link>;
}
