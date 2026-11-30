import { SettingsStatus } from "@/features/settings/SettingsPrimitives";
import type { ToolItem } from "./types/tools";
import { toolPresentation } from "./toolPresentation";
export function ToolStatus({ item, en }: { item: ToolItem; en: boolean }) {
  const { statusText } = toolPresentation(en);
  const tone = item.status === "ready" || item.status === "installed" ? "ready"
    : item.status === "error" || item.status === "unavailable" || item.status === "timeout" ? "error"
    : item.status === "checking" || item.status === "pending" ? "progress" : "idle";
  return (
    <SettingsStatus tone={tone}>{statusText(item.status)}</SettingsStatus>
  );
}
