import type { PropsWithChildren } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useUiStore } from "@/shared/state/ui";
import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { TopologyIllustration } from "../entry/TopologyIllustration";
import styles from "../entry/entry.module.css";
import {
  AgentNavLink,
  ProjectFrame,
  ResearchNavLinks,
  SettingsNavLinks,
  WorkspaceFrame,
  type ShellProps,
} from "./WorkbenchFrame";

export function WebShell({ area, context, onSignOut, children }: ShellProps) {
  if (area === "projects") {
    return <ProjectFrame context={context} onSignOut={onSignOut}>{children}</ProjectFrame>;
  }

  return (
    <WorkspaceFrame
      context={context}
      onSignOut={onSignOut}
      navigation={
        <>
          <p className="sidebar-section-label">科研控制面</p>
          <ResearchNavLinks />
          <AgentNavLink />
          <p className="sidebar-section-label sidebar-section-label--lower">配置与运行</p>
          <SettingsNavLinks />
        </>
      }
      sidebarFooter={
        <div className="sidebar-footer">
          <small>当前研究线</small>
          <strong>{(context?.project ?? context?.projects?.[0])?.name ?? <Skeleton width={120} />}</strong>
        </div>
      }
    >
      {children}
    </WorkspaceFrame>
  );
}

export function WebLoginLayout({ children }: PropsWithChildren) {
  const en = useUiStore((state) => state.locale) === "en";
  return (
    <div className={styles.login}>
      <aside className={styles.loginArt} aria-hidden="true">
        <div className={styles.brandLockup}>
          <img className={styles.brandIcon} src="/brand/topolumia-logo-variant-5.svg" alt="" />
          <span>Topolumia</span>
        </div>
        <TopologyIllustration />
      </aside>
      <main className={styles.loginMain}>
        <Link className={styles.back} to="/">
          <ArrowLeft size={15} aria-hidden="true" />{en ? "Home" : "首页"}
        </Link>
        {children}
      </main>
    </div>
  );
}
