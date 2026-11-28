import { uiPreferences } from "@/shared/platform/preferences";

export type GettingStartedTask = "topology" | "agent" | "review";
export type FirstRunState =
  | { stage: "agent" }
  | { stage: "project"; profileId?: string }
  | { stage: "checklist"; projectId: string; examples: boolean; completed: GettingStartedTask[] };

const preference = (userId: string) => "topolumia-onboarding:" + userId;

export function readFirstRun(userId: string) {
  const saved = uiPreferences.getItem(preference(userId));
  if (!saved) return undefined;
  try {
    return JSON.parse(saved) as FirstRunState;
  } catch {
    return undefined;
  }
}

export function saveFirstRun(userId: string, state?: FirstRunState) {
  if (state) uiPreferences.setItem(preference(userId), JSON.stringify(state));
  else uiPreferences.removeItem(preference(userId));
}
