import { useSyncExternalStore, type PropsWithChildren } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { confirmUnsavedChanges } from "@/features/research/useResearch";
import { useUiStore } from "@/shared/state/ui";
import { BrandMark } from "@/shared/ui/BrandMark";
import styles from "../entry/entry.module.css";
import {
  AccountMenu,
  ProjectAreaFrame,
  SidebarToggle,
  WorkspaceFrame,
  type ShellProps,
} from "./WorkbenchFrame";

// Electron's Chromium exposes same-origin navigation history, including hash routes.
const navigationHistory = (window as Window & {
  navigation?: EventTarget & { readonly canGoBack: boolean; readonly canGoForward: boolean };
}).navigation;

function subscribeToHistory(update: () => void) {
  navigationHistory?.addEventListener("currententrychange", update);
  return () => navigationHistory?.removeEventListener("currententrychange", update);
}

export function DesktopShell({ area, context, connection, onSignOut, children }: ShellProps) {
  const header = (
    <DesktopWindowBar area={area} context={context} connection={connection} onSignOut={onSignOut} />
  );

  if (area === "projects") {
    return <ProjectAreaFrame header={header}>{children}</ProjectAreaFrame>;
  }

  return (
    <WorkspaceFrame header={header} context={context}>
      {children}
    </WorkspaceFrame>
  );
}

function DesktopWindowBar({ area, context, connection, onSignOut }: ShellProps) {
  const { locale, setLocale } = useUiStore();
  const en = locale === "en";
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const canGoBack = useSyncExternalStore(subscribeToHistory, () => navigationHistory?.canGoBack ?? false);
  const canGoForward = useSyncExternalStore(subscribeToHistory, () => navigationHistory?.canGoForward ?? false);

  const navigateHistory = (delta: -1 | 1) => {
    if (confirmUnsavedChanges()) void navigate(delta);
  };

  return (
    <header className="desktop-window-bar">
      {area === "workspace" && <SidebarToggle className="desktop-window-button" />}
      <button className="desktop-window-button" type="button" aria-label={en ? "Back" : "后退"} title={en ? "Back" : "后退"} disabled={!canGoBack} onClick={() => navigateHistory(-1)}>
        <ChevronLeft size={16} aria-hidden />
      </button>
      <button className="desktop-window-button" type="button" aria-label={en ? "Forward" : "前进"} title={en ? "Forward" : "前进"} disabled={!canGoForward} onClick={() => navigateHistory(1)}>
        <ChevronRight size={16} aria-hidden />
      </button>
      {pathname === "/agents" && (
        <div className="desktop-window-title" translate="no">
          <BrandMark size={15} />
          <span>Topolumia{context?.project?.name ? ` · ${context.project.name}` : ""}</span>
        </div>
      )}
      <span className="topbar-spacer" />
      {connection !== "connected" && (
        <span className="desktop-connection" role="status">
          {connection === "connecting" ? (en ? "Connecting" : "正在连接") : (en ? "Disconnected" : "连接中断")}
        </span>
      )}
      <AccountMenu context={context} onSignOut={onSignOut} compact>
        <DropdownMenu.Label className="topbar-account-label">{en ? "Language" : "语言"}</DropdownMenu.Label>
        <DropdownMenu.RadioGroup value={locale} onValueChange={(value) => setLocale(value === "en" ? "en" : "zh")}>
          <DropdownMenu.RadioItem className="topbar-account-item desktop-language-option" value="zh">中文</DropdownMenu.RadioItem>
          <DropdownMenu.RadioItem className="topbar-account-item desktop-language-option" value="en">English</DropdownMenu.RadioItem>
        </DropdownMenu.RadioGroup>
      </AccountMenu>
    </header>
  );
}

export function DesktopLoginLayout({ children }: PropsWithChildren) {
  return (
    <div className={styles.desktopLogin}>
      <div className="desktop-window-drag-strip" aria-hidden="true" />
      <main className={styles.loginMain}>{children}</main>
    </div>
  );
}
