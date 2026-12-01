import { useState } from "react";
import { desktop, type DesktopUpdateState } from "@/shared/platform/desktop";
import { useDesktopUpdates } from "@/shared/platform/desktopUpdates";
import { useUiStore } from "@/shared/state/ui";
import { SettingsGroup, SettingsPage, SettingsRow, SettingsStatus } from "./SettingsPrimitives";
import styles from "./DesktopUpdatesPage.module.css";

const labels = {
  disabled: ["当前版本不提供应用内更新", "In-app updates are unavailable in this build"],
  idle: ["等待检查", "Waiting to check"],
  checking: ["正在检查更新", "Checking for updates"],
  current: ["已是最新版本", "You’re up to date"],
  available: ["有新版本", "Update available"],
  downloading: ["正在下载", "Downloading update"],
  ready: ["更新已下载", "Update downloaded"],
  installing: ["正在保存并退出", "Saving and quitting"],
  error: ["更新遇到问题", "Update interrupted"],
} as const satisfies Record<DesktopUpdateState["status"], readonly [string, string]>;

const errors = {
  check: ["无法检查更新。请确认 GitHub 可访问后重试。", "Could not check for updates. Check your GitHub connection and try again."],
  download: ["下载失败。请重试下载。", "Download failed. Try downloading again."],
  verify: ["更新包校验失败。请重新检查更新，或从发布页下载安装包。", "The update could not be verified. Check again or download Setup from the release page."],
  save: ["退出时保存失败。应用已重新打开，更新包可稍后使用。", "Settings or session data could not be saved. The app has reopened and the update can be retried."],
  install: ["更新未完成。请重新检查更新，或从发布页下载安装包。", "Installation did not complete. Check again or download Setup from the release page."],
} as const satisfies Record<NonNullable<DesktopUpdateState["error"]>, readonly [string, string]>;

export function DesktopUpdatesPage() {
  const en = useUiStore((state) => state.locale) === "en";
  const state = useDesktopUpdates();
  const [failed, setFailed] = useState(false);
  const api = desktop?.updates;
  const title = en ? "About & updates" : "关于与更新";
  const phase = state?.status ?? "idle";
  const release = state?.release;
  const busy = phase === "checking" || phase === "downloading" || phase === "installing";
  const percent = Math.round(Math.min(100, Math.max(0, state?.percent ?? 0)));
  const releaseSize = release?.bytes ? (release.bytes / (1024 * 1024)).toFixed(1) + " MiB" : undefined;
  const tone = busy ? "progress" : phase === "error" ? "error" : phase === "current" || phase === "ready" ? "ready" : "idle";
  const act = async (action: "check" | "download" | "install") => {
    if (!api) return;
    setFailed(false);
    try { await api[action](); } catch { setFailed(true); }
  };
  const releaseLink = release && (
    <a className="button" href={release.releaseUrl} target="_blank" rel="noopener noreferrer">
      {en ? "Open release page" : "打开发版页"}
    </a>
  );

  return (
    <SettingsPage heading={title} description={en ? "Check for and install Topolumia desktop updates." : "检查 Topolumia 桌面端版本并管理更新。"} aria-label={title} translate="no">
      <SettingsGroup title={en ? "Version" : "版本"}>
        <SettingsRow title={en ? "Installed version" : "当前版本"}>
          <strong>{state?.version ?? "—"}</strong>
        </SettingsRow>
        <SettingsRow title={en ? "Update channel" : "更新渠道"}>
          <span>{state?.channel === "candidate" ? (en ? "Release candidate" : "候选版") : (en ? "Stable" : "正式版")}</span>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={en ? "Software update" : "软件更新"}>
        <SettingsRow
          title={<span role="status"><SettingsStatus tone={tone}>{labels[phase][en ? 1 : 0]}</SettingsStatus></span>}
          detail={phase === "disabled" ? undefined : (en ? "Topolumia checks for updates in the background." : "Topolumia 会在后台检查新版本。")}
        >
          {phase !== "disabled" && <button className="button" type="button" disabled={!state || busy} onClick={() => void act("check")}>
            {en ? "Check for updates" : "检查更新"}
          </button>}
        </SettingsRow>
        {release && <SettingsRow
          title={en ? "Version " + release.version : "版本 " + release.version}
          detail={phase === "ready" && !state?.canInstall
            ? (en ? "Install manually from the release page." : "请从发布页下载并手动覆盖安装。")
            : releaseSize}
        >
          {releaseLink}
          {(phase === "available" || state?.error === "download") && <button className="button primary" type="button" onClick={() => void act("download")}>
            {state?.error === "download" ? (en ? "Retry download" : "重试下载") : (en ? "Download update" : "下载更新")}
          </button>}
          {(phase === "ready" || state?.error === "save") && state?.canInstall && <button className="button primary" type="button" onClick={() => void act("install")}>
            {en ? "Restart and update" : "重启并更新"}
          </button>}
        </SettingsRow>}
        {phase === "downloading" && <SettingsRow
          title={en ? "Download progress" : "下载进度"}
          detail={<div className={styles.progress}>
            <progress max={100} value={percent} aria-label={en ? "Download progress" : "下载进度"} />
            <span>{percent}%</span>
          </div>}
        />}
        {state?.error && <SettingsRow title={<span role="alert">{errors[state.error][en ? 1 : 0]}</span>} />}
        {failed && <SettingsRow title={<span role="alert">{en ? "The desktop updater could not respond. Try again." : "暂时无法连接桌面更新服务，请重试。"}</span>} />}
      </SettingsGroup>
      {release?.notes && <SettingsGroup title={en ? "Release notes" : "版本说明"}>
        <div className={styles.notes}>{release.notes}</div>
      </SettingsGroup>}
    </SettingsPage>
  );
}
