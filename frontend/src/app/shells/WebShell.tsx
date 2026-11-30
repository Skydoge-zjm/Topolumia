import type { PropsWithChildren } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useUiStore } from "@/shared/state/ui";
import { TopologyIllustration } from "../entry/TopologyIllustration";
import styles from "../entry/entry.module.css";
import {
  AccountMenu,
  BrandLink,
  LanguageSelect,
  ProjectFrame,
  SidebarToggle,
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
      header={
        <header className="topbar">
          <SidebarToggle className="web-sidebar-toggle" />
          <BrandLink to="/overview" />
          <span className="topbar-spacer" />
          <LanguageSelect className="topbar-locale-select" />
          <AccountMenu context={context} onSignOut={onSignOut} />
        </header>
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
