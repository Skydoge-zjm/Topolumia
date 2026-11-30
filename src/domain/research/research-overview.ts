import type { ResearchObjectRef } from "./object-ref.js";
import type { LocalizedText } from "./types.js";

export const researchGoalLimit = 240;

export type OverviewAttention =
  | { id: string; kind: "candidate"; title: string; revision: number; deferred: boolean }
  | { id: string; kind: "approval" | "running"; title: string; detail?: string }
  | { id: string; kind: "contradiction" | "premise"; title: LocalizedText; object: ResearchObjectRef; related: LocalizedText };

export type OverviewAction = {
  id: string;
  recordId: string;
  revision: number;
  text: string;
  assignee: string;
  dueDate: string | null;
};

export type ResearchOverview = {
  goal: string;
  empty: boolean;
  counts: { paper: number; experiment: number; note: number; relations: number };
  attention: OverviewAttention[];
  artifacts: Array<{
    id: string;
    source: "node" | "record";
    kind: "note" | "experiment";
    title: LocalizedText;
    summary: LocalizedText;
    updatedAt: string;
  }>;
  sessions: Array<{
    id: string;
    title: string;
    engine: string;
    status: string;
    updatedAt: string;
    snippet: string;
    eventId?: string;
  }>;
  actions: OverviewAction[];
  upcoming: Array<{ id: string; title: string; scheduledAt: string }>;
  activity: Array<{
    id: string;
    kind: string;
    title: LocalizedText;
    outcome: string;
    occurredAt: string;
  }>;
};
