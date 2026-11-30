import { readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";

const keys = new Set([
  "topolumia-locale",
  "topolumia-sidebar-collapsed",
  "topolumia-session-collapsed",
  "topolumia-agent-focus",
  "topolumia-chart-view",
]);
const projectPrefixes = [
  "topolumia:agent:v1:",
  "topolumia-onboarding:",
  "topolumia-group-expanded:",
  "topolumia-topology-outline:",
  "topolumia-container-layout:",
];

function isPreferenceKey(key) {
  return typeof key === "string" && (keys.has(key) || projectPrefixes.some((prefix) => key.startsWith(prefix)));
}

export function openPreferences(file) {
  const values = new Map();
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    for (const [key, value] of Object.entries(saved)) {
      if (isPreferenceKey(key) && typeof value === "string") values.set(key, value);
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Could not load desktop preferences:", error.message);
  }

  const snapshot = () => Object.fromEntries(values);
  let lastSaved = JSON.stringify(snapshot());
  let pending = Promise.resolve();
  return {
    get: (key) => values.get(key),
    snapshot,
    flush: () => pending,
    set(key, value) {
      if (!isPreferenceKey(key) || (value !== null && typeof value !== "string"))
        throw new Error("Invalid desktop preference.");
      if (value === null) values.delete(key);
      else values.set(key, value);
      // Serialize replacements so a rapid series of edits cannot overwrite a newer snapshot.
      pending = pending.catch(() => {}).then(async () => {
        const current = JSON.stringify(snapshot());
        if (current === lastSaved) return;
        const temporary = file + ".tmp";
        await writeFile(temporary, current, "utf8");
        await rename(temporary, file);
        lastSaved = current;
      });
      return pending;
    },
  };
}
