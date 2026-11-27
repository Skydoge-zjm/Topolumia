import { type SshConnection } from "@/features/environments/ssh/ssh";
import { SettingsStatus } from "@/features/settings/SettingsPrimitives";
import { working, statusLabel } from "./presentation";

export function Status({
  profile,
  en,
}: {
  profile: SshConnection;
  en: boolean;
}) {
  return (
    <SettingsStatus tone={working(profile) ? "progress" : profile.status === "connected" ? "ready" : profile.error ? "error" : "idle"}>
      {statusLabel(profile, en)}
    </SettingsStatus>
  );
}
