import type { PropsWithChildren, ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import {
  BookOpen,
  ChevronDown,
  FlaskConical,
  House,
  LayoutDashboard,
  LogOut,
  Network,
  PanelLeft,
  Settings,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { settingsPaths } from "@/features/settings/settingsPaths";
import { useUiStore } from "@/shared/state/ui";
import type { CollaborationContext } from "@/shared/types/api";
import { BrandMark } from "@/shared/ui/BrandMark";
import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { SelectMenu } from "@/shared/ui/SelectMenu";

export type ShellProps = PropsWithChildren<{
  area: "projects" | "workspace";
  context?: CollaborationContext;
  connection: "connecting" | "disconnected" | "connected";
  onSignOut: () => void;
}>;

type FrameProps = Pick<ShellProps, "context" | "onSignOut" | "children">;

export function BrandLink({ to }: { to: string }) {
  return (
    <Link className="brand" to={to} aria-label="Topolumia">
      <span className="brand-mark" aria-hidden="true">
        <BrandMark size={30} />
      </span>
      <span className="brand-copy"><strong>Topolumia</strong></span>
    </Link>
  );
}

export function LanguageSelect({ className }: { className: string }) {
  const { locale, setLocale } = useUiStore();
  return (
    <SelectMenu
      className={className}
      value={locale}
      onChange={(value) => setLocale(value as "zh" | "en")}
      ariaLabel={locale === "en" ? "Language" : "语言"}
      options={[
        { value: "zh", label: "中文" },
        { value: "en", label: "English" },
      ]}
    />
  );
}

function AccountIdentity({
  context,
  menu = false,
}: {
  context?: CollaborationContext;
  menu?: boolean;
}) {
  const actor = context?.actor;
  const name = actor?.displayName ?? actor?.username;
  const Name = menu ? "strong" : "b";
  return (
    <>
      <span className="avatar avatar--green">
        {context ? (name ?? "S").slice(0, 1).toUpperCase() : <Skeleton width={20} height={20} />}
      </span>
      <span>
        <Name>{context ? name ?? "研究者" : <Skeleton width={90} />}</Name>
        <small>{context ? actor?.serverRole ?? "researcher" : <Skeleton width={64} height={12} />}</small>
      </span>
    </>
  );
}

export function AccountMenu({
  context,
  onSignOut,
  compact = false,
  children,
}: FrameProps & { compact?: boolean }) {
  const en = useUiStore((state) => state.locale) === "en";
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className={compact ? "desktop-account-trigger" : "topbar-account-trigger"} aria-label={en ? "Account menu" : "账号菜单"}>
          <AccountIdentity context={context} menu />
          {!compact && <ChevronDown size={15} />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="topbar-account-menu" align="end" sideOffset={8}>
          <DropdownMenu.Label className="topbar-account-label">
            {(compact ? context?.actor?.displayName : undefined) ?? context?.actor?.username ?? "researcher"}
          </DropdownMenu.Label>
          {children}
          <DropdownMenu.Separator className="topbar-account-separator" />
          <DropdownMenu.Item className="topbar-account-item topbar-account-item--danger" onSelect={onSignOut}>
            <LogOut size={14} />
            {en ? "Sign out" : "退出登录"}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function ProjectFrame({ context, onSignOut, children }: FrameProps) {
  const en = useUiStore((state) => state.locale) === "en";
  return (
    <ProjectAreaFrame header={
      <header className="project-topbar">
        <BrandLink to="/projects" />
        <span className="project-topbar-divider" />
        <strong>{en ? "Project management" : "项目管理"}</strong>
        <span className="topbar-spacer" />
        <span className="account-chip"><AccountIdentity context={context} /></span>
        <LanguageSelect className="project-topbar-locale-select" />
        <button className="button" onClick={onSignOut}>
          <LogOut size={15} /> {en ? "Sign out" : "退出"}
        </button>
      </header>
    }>
      {children}
    </ProjectAreaFrame>
  );
}

export function ProjectAreaFrame({ header, children }: PropsWithChildren<{ header: ReactNode }>) {
  const settings = useLocation().pathname === settingsPaths.appearance;
  return (
    <div className="app project-shell" data-settings={settings ? "" : undefined}>
      {header}
      <div className="shell">
        <WorkspaceSidebar applicationOnly />
        <main className={settings ? "main" : "main project-main"}>{children}</main>
      </div>
    </div>
  );
}

export function WorkspaceFrame({
  header,
  context,
  children,
}: PropsWithChildren<{
  header: ReactNode;
  context?: CollaborationContext;
}>) {
  const { pathname } = useLocation();
  const isAgentPage = pathname === "/agents";
  const settings = pathname === settingsPaths.appearance || pathname.startsWith(settingsPaths.appearance + "/");
  const sidebarHidden = useUiStore((state) => state.sidebarCollapsed || (isAgentPage && state.agentFocus));
  return (
    <div className="app" data-settings={settings ? "" : undefined}>
      {header}
      <div className={sidebarHidden ? "shell is-collapsed" : "shell"}>
        <WorkspaceSidebar context={context} />
        <main className={isAgentPage ? "main agent-workspace-main" : "main"}>{children}</main>
      </div>
    </div>
  );
}

export function SidebarToggle({ className }: { className: string }) {
  const { locale, sidebarCollapsed, toggleSidebar, agentFocus, toggleAgentFocus } = useUiStore();
  const focused = useLocation().pathname === "/agents" && agentFocus;
  const hidden = focused || sidebarCollapsed;
  const en = locale === "en";
  const label = hidden
    ? (en ? "Show sidebar" : "展开侧栏")
    : (en ? "Hide sidebar" : "收起侧栏");

  return (
    <button
      className={className}
      type="button"
      aria-label={label}
      aria-controls="workspace-sidebar"
      aria-expanded={!hidden}
      title={label}
      onClick={() => {
        if (focused) toggleAgentFocus();
        if (!focused || sidebarCollapsed) toggleSidebar();
      }}
    >
      <PanelLeft size={16} aria-hidden />
    </button>
  );
}

function WorkspaceSidebar({ context, applicationOnly = false }: { context?: CollaborationContext; applicationOnly?: boolean }) {
  const en = useUiStore((state) => state.locale) === "en";
  const project = context?.project ?? context?.projects?.[0];
  const workspace = context?.project?.workspace;
  const directory = workspace?.directory ?? project?.root;
  const host = workspace?.hostLabel ?? (workspace?.kind === "ssh" ? "SSH" : en ? "Project service" : "项目服务");

  return (
    <aside className="sidebar" id={applicationOnly ? undefined : "workspace-sidebar"}>
      <Tooltip.Provider delayDuration={220} skipDelayDuration={400}>
        <nav aria-label={applicationOnly ? (en ? "Application" : "应用") : (en ? "Workspace" : "工作台")}>
          <SidebarLink to="/projects" label={en ? "Projects" : "项目列表"} icon={House}>
            {project && <strong translate="no">{project.name}</strong>}
            {directory && <small translate="no">{host} · {directory}</small>}
          </SidebarLink>
          {!applicationOnly && <div className="sidebar-pages">
            <SidebarLink to="/agents" label={en ? "Agent sessions" : "Agent 会话"} icon={Sparkles} />
            <SidebarLink to="/overview" label={en ? "Research overview" : "研究总览"} icon={LayoutDashboard} />
            <SidebarLink to="/topology" label={en ? "Research topology" : "科研拓扑"} icon={Network} />
            <SidebarLink to="/records" label={en ? "Research records" : "研究记录"} icon={BookOpen} />
            <SidebarLink to="/experiments" label={en ? "Experiments" : "实验与复核"} icon={FlaskConical} />
          </div>}
          <SidebarLink to={settingsPaths.appearance + (applicationOnly ? "?scope=app" : "")} label={en ? "Settings" : "设置"} icon={Settings} className="sidebar-settings" />
        </nav>
      </Tooltip.Provider>
    </aside>
  );
}

function SidebarLink({
  to,
  label,
  icon: Icon,
  className,
  children,
}: PropsWithChildren<{ to: string; label: string; icon: LucideIcon; className?: string }>) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <NavLink className={className ? `nav-item ${className}` : "nav-item"} to={to} aria-label={label}>
          <Icon size={18} aria-hidden />
        </NavLink>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="sidebar-tooltip" side="right" sideOffset={8}>
          {label}
          {children}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
