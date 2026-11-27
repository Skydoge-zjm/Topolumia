import type { PropsWithChildren } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown, Monitor } from "lucide-react";
import { desktop } from "@/shared/platform/desktop";
import { useUiStore } from "@/shared/state/ui";
import styles from "../entry/entry.module.css";
import {
  AgentNavLink,
  ProjectFrame,
  ResearchNavLinks,
  SettingsNavLinks,
  WorkspaceFrame,
  type ShellProps,
} from "./WorkbenchFrame";

export function DesktopShell({ area, context, connection, onSignOut, children }: ShellProps) {
  const en = useUiStore((state) => state.locale) === "en";
  const isAgentPage = useLocation().pathname === "/agents";
  const project = context?.project ?? context?.projects?.[0];
  const workspace = context?.project?.workspace;
  const directory = workspace?.directory ?? project?.root;
  const host = workspace?.hostLabel ?? (workspace?.kind === "ssh" ? "SSH" : en ? "Project service" : "项目服务");
  const workspaceLocation = directory ? host + " · " + directory : undefined;
  const windowActions = <DesktopToolbar en={en} connection={connection} />;

  if (area === "projects") {
    return <ProjectFrame context={context} onSignOut={onSignOut} windowActions={windowActions}>{children}</ProjectFrame>;
  }

  return (
    <WorkspaceFrame
      context={context}
      onSignOut={onSignOut}
      windowActions={windowActions}
      projectSummary={project && (
        <div className="desktop-project">
          <strong className="desktop-project-name" title={project.name}>{project.name}</strong>
          {isAgentPage && workspaceLocation && (
            <span className="desktop-project-path" title={workspaceLocation}>{workspaceLocation}</span>
          )}
        </div>
      )}
      navigation={
        <>
          <AgentNavLink className="nav-item desktop-agent-nav" />
          <ResearchNavLinks />
          <SettingsNavLinks configurationClassName="nav-item desktop-settings-nav" />
        </>
      }
    >
      {children}
    </WorkspaceFrame>
  );
}

function DesktopToolbar({ en, connection }: { en: boolean; connection: ShellProps["connection"] }) {
  const status = {
    connecting: en ? "Connecting" : "正在连接",
    disconnected: en ? "Disconnected" : "连接中断",
    connected: en ? "Connected" : "已连接",
  };
  const hide = en ? "Hide to tray" : "隐藏到托盘";
  return (
    <>
      <span className="desktop-status" role="status">
        <Monitor size={15} aria-hidden />
        {status[connection]}
      </span>
      <button className="desktop-tray-button" type="button" title={hide} aria-label={hide} onClick={() => desktop?.hideWindow()}>
        <ChevronDown size={16} aria-hidden />
      </button>
    </>
  );
}

export function DesktopLoginLayout({ children }: PropsWithChildren) {
  return <div className={styles.desktopLogin}><main className={styles.loginMain}>{children}</main></div>;
}
