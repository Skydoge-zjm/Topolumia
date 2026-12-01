import { Bot, Database, FlaskConical, Folder, Info, Palette } from "lucide-react";
import { Fragment } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { PageSplitShell } from "@/shared/layout/PageSplitShell";
import { desktop } from "@/shared/platform/desktop";
import { useDesktopUpdates } from "@/shared/platform/desktopUpdates";
import { useUiStore } from "@/shared/state/ui";
import { settingsPaths } from "./settingsPaths";
import styles from "./SettingsLayout.module.css";

export function SettingsLayout({ projectName }: { projectName?: string }) {
  const en = useUiStore((state) => state.locale === "en");
  const { pathname, search } = useLocation();
  const update = useDesktopUpdates();
  const updateAvailable = update?.status === "available" || update?.status === "ready";
  return (
    <PageSplitShell sidebar={
      <nav className={`wb-sub-sidebar ${styles.sections}`} aria-label={en ? "Settings" : "设置"}>
        <div className={styles.group}>
          <span className={styles.groupLabel}>{en ? "Application" : "应用"}</span>
          <NavLink to={{ pathname: settingsPaths.appearance, search: projectName ? "" : search }} end>
            <Palette size={16} aria-hidden />
            {en ? "Appearance & language" : "外观与语言"}
          </NavLink>
          {desktop?.updates && <NavLink to={{ pathname: settingsPaths.updates, search: projectName ? "" : search }} end>
            <Info size={16} aria-hidden />
            {en ? "About & updates" : "关于与更新"}
            {updateAvailable && <span className={styles.updateDot} role="img" aria-label={en ? "Update available" : "有可用更新"} />}
          </NavLink>}
        </div>
        {projectName && (
          <div className={styles.group}>
            <span className={styles.groupLabel} title={projectName} translate="no">
              <Folder size={13} aria-hidden />
              <span>{projectName}</span>
            </span>
            <NavLink to={settingsPaths.workspace}>
              <Folder size={16} aria-hidden />
              {en ? "Workspace" : "工作区"}
            </NavLink>
            <NavLink to={settingsPaths.agents}>
              <Bot size={16} aria-hidden />
              {en ? "Agent configuration" : "Agent 配置"}
            </NavLink>
            <NavLink to={settingsPaths.environment}>
              <FlaskConical size={16} aria-hidden />
              {en ? "Research environment" : "科研环境"}
            </NavLink>
            <NavLink to={settingsPaths.data}>
              <Database size={16} aria-hidden />
              {en ? "Data sources" : "数据接入"}
            </NavLink>
          </div>
        )}
      </nav>
    }>
      <Fragment key={pathname}>
        <Outlet />
      </Fragment>
    </PageSplitShell>
  );
}
