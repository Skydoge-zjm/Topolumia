import { projectId } from "../../../shared/lib/api";
import { uiPreferences } from "../../../shared/platform/preferences";

export function agentStorageScope() {
  return `topolumia:agent:v1:${localStorage.getItem("topolumia-actor-id") ?? "local"}:${projectId()}`;
}

export function agentStorageKey(part: string, sessionId = "", scope = agentStorageScope()) {
  return `${scope}:${part}:${sessionId}`;
}
export function readAgentStorage<T>(key: string, fallback: T): T {
  try {
    const raw = uiPreferences.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function writeAgentStorage(key: string, value: unknown) {
  try {
    if (value === undefined) uiPreferences.removeItem(key);
    else uiPreferences.setItem(key, JSON.stringify(value));
  } catch {
    /* Keep the current draft and view usable when storage is full. */
  }
}
