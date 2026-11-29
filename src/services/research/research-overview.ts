import type { ProjectRuntime } from "../../application/project-runtime.js";
import { extractContentBlockText } from "../../domain/research/content-blocks.js";
import { nodeRef, objectKey } from "../../domain/research/object-ref.js";
import type { ResearchObjectRef } from "../../domain/research/object-ref.js";
import type { OverviewAttention, ResearchOverview } from "../../domain/research/research-overview.js";
import type { LocalizedText, ResearchActor, ResearchTopology } from "../../domain/research/types.js";
import { storedResearchNodeKind } from "../../domain/research/node-kinds.js";

function excerpt(value: string) {
  const line = value.trim().replace(/^#{1,6}\s+/, "").replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ");
  return line.length > 180 ? line.slice(0, 179) + "…" : line;
}

function localizedExcerpt(value: LocalizedText): LocalizedText {
  return typeof value === "string" ? excerpt(value) : { zh: excerpt(value.zh), en: excerpt(value.en) };
}

function conflicts(graph: ResearchTopology): OverviewAttention[] {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const groups = new Map(graph.groups.map(group => [group.id, group.core.nodeName]));
  const label = (ref: ResearchObjectRef) => (ref.kind === "node" ? nodes.get(ref.id)?.label : groups.get(ref.id)) ?? ref.id;
  const contradictions = graph.edges.filter(edge => edge.type === "contradicts");
  const challenged = new Set(contradictions.map(edge => objectKey(edge.to)));
  const premises = graph.edges.filter(edge =>
    (edge.type === "depends_on" || edge.type === "requires") &&
    edge.from.kind === "node" &&
    nodes.get(edge.from.id)?.kind === "experiment" &&
    challenged.has(objectKey(edge.to)),
  );
  return [
    ...contradictions.map(edge => ({ kind: "contradiction" as const, id: edge.id, object: edge.to, title: label(edge.to), related: label(edge.from) })),
    ...premises.map(edge => ({ kind: "premise" as const, id: edge.id, object: edge.from, title: label(edge.from), related: label(edge.to) })),
  ];
}

export function readResearchOverview(runtime: ProjectRuntime, actor: ResearchActor): ResearchOverview {
  const { researchCommands, notebook, history, agentSessionGateway, agentProfileRegistry } = runtime;
  const graph = researchCommands.formalTopology();
  const counts = { paper: 0, experiment: 0, note: 0, relations: graph.edges.length };
  for (const node of graph.nodes) {
    const kind = storedResearchNodeKind(node.kind);
    if (kind) counts[kind]++;
  }
  const attention: OverviewAttention[] = researchCommands.store.all("candidates")
    .filter(candidate => ["pending", "deferred"].includes(candidate.status) && researchCommands.visibleCandidate(candidate, actor))
    .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))
    .map(candidate => ({
      id: candidate.id,
      kind: "candidate",
      title: excerpt(candidate.reason),
      revision: candidate.revision,
      deferred: candidate.status === "deferred",
    }));
  const allSessions = agentSessionGateway.list({ summary: true });
  const liveSessions = allSessions.filter(session => !session.archived);
  for (const session of liveSessions) {
    if (session.pendingApprovals.length || session.status === "awaiting_permission") {
      attention.push({ kind: "approval", id: session.id, title: session.title, detail: session.pendingApprovals[0]?.toolName });
    }
  }
  attention.push(...conflicts(graph));
  for (const session of liveSessions) {
    if (session.status === "running" && !session.pendingApprovals.length) {
      attention.push({ kind: "running", id: session.id, title: session.title });
    }
  }

  const sessions = liveSessions.slice(0, 3).map(session => {
    const message = agentSessionGateway.latestConversationMessage(session.id);
    return {
      id: session.id,
      title: session.title,
      engine: agentProfileRegistry.profiles.get(session.profileId)?.label ?? session.provider ?? session.profileId,
      status: session.status,
      updatedAt: session.updatedAt,
      snippet: excerpt(message?.text ?? ""),
      eventId: message?.eventId,
    };
  });

  const records = notebook.list("record");
  const activeRecords = records.filter(record => record.status !== "cancelled");
  const actions = activeRecords.flatMap(record => record.actions
    .filter(action => action.id && action.status === "open")
    .map(action => ({
      id: action.id!, text: action.text, assignee: action.assignee, dueDate: action.dueDate,
      recordId: record.id, revision: record.revision,
    })))
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))
    .slice(0, 5);
  const now = Date.now();
  const upcoming = activeRecords.flatMap(record => record.status === "planned" && record.scheduledAt && Date.parse(record.scheduledAt) >= now
    ? [{ id: record.id, title: record.title, scheduledAt: record.scheduledAt }]
    : []).sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt)).slice(0, 2);

  const recentReviews = activeRecords.filter(record =>
    record.type === "experimentReview" && (record.decisions.some(decision => decision.trim()) || record.body.trim()),
  ).map<ResearchOverview["artifacts"][number]>(record => ({
    id: record.id, source: "record", kind: "experiment", title: record.title,
    summary: excerpt(record.decisions.find(decision => decision.trim()) ?? record.body), updatedAt: record.updatedAt,
  })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const storedNodes = new Map(researchCommands.store.all("nodes").map(node => [node.id, node]));
  const nodes = graph.nodes.flatMap<ResearchOverview["artifacts"][number]>(node => {
    const kind = storedResearchNodeKind(node.kind);
    if (kind !== "note" && kind !== "experiment") return [];
    const stored = storedNodes.get(node.id);
    return [{
      id: node.id, source: "node", kind, title: node.label, summary: localizedExcerpt(node.summary),
      updatedAt: stored?.updatedAt ?? stored?.createdAt ?? node.data.createdAt ?? "",
    }];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const artifacts = [...recentReviews.slice(0, 2), ...nodes].slice(0, 4).map(item => {
    if (item.kind !== "note") return item;
    const body = researchCommands.store.blocksForOwner(nodeRef(item.id))
      .find(block => block.role === "body" && block.lifecycle === "active");
    const summary = body && excerpt(extractContentBlockText(body.type, body.payload));
    return summary ? { ...item, summary } : item;
  });
  const activity = history.list({ limit: 4 }).items.map(event => {
    const subject = event.changes[0]?.subject;
    const reason = event.proposalReason || (event.proposal ? event.reason : "");
    const label = subject?.label;
    const title = typeof label === "string" && label !== subject?.id ? label
      : label && typeof label === "object" && "zh" in label && "en" in label &&
        typeof label.zh === "string" && typeof label.en === "string" ? { zh: label.zh, en: label.en }
      : event.reason ?? "";
    return { id: event.id, kind: event.kind, title: localizedExcerpt(reason || title), outcome: event.outcome, occurredAt: event.occurredAt };
  });

  return {
    goal: researchCommands.researchGoal(),
    empty: !graph.nodes.length && !graph.groups.length && !allSessions.length && !attention.length && !records.length && !activity.length,
    counts, attention, artifacts, sessions, actions, upcoming, activity,
  };
}
