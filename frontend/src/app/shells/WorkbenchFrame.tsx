import type { PropsWithChildren, ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Network,
  Plug,
  Settings,
  Sparkles,
} from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useUiStore } from "@/shared/state/ui";
import type { CollaborationContext } from "@/shared/types/api";
import { Skeleton } from "@/shared/ui/LoadingSkeleton";
import { SelectMenu } from "@/shared/ui/SelectMenu";

export type ShellProps = PropsWithChildren<{
  area: "projects" | "workspace";
  context?: CollaborationContext;
  connection: "connecting" | "disconnected" | "connected";
  onSignOut: () => void;
}>;

type FrameProps = Pick<ShellProps, "context" | "onSignOut" | "children"> & {
  windowActions?: ReactNode;
};

function BrandLink({ to }: { to: string }) {
  return (
    <Link className="brand" to={to}>
      <span className="brand-mark" aria-hidden="true">
        <img src="/brand/topolumia-logo-variant-5.svg" alt="" />
      </span>
      <span className="brand-copy"><strong>Topolumia</strong></span>
    </Link>
  );
}

function LanguageSelect({ className }: { className: string }) {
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

function AccountMenu({ context, onSignOut }: Pick<FrameProps, "context" | "onSignOut">) {
  const en = useUiStore((state) => state.locale) === "en";
  const navigate = useNavigate();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="topbar-account-trigger" aria-label={en ? "Account menu" : "账号菜单"}>
          <AccountIdentity context={context} menu />
          <ChevronDown size={15} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="topbar-account-menu" align="end" sideOffset={8}>
          <DropdownMenu.Label className="topbar-account-label">
            {context?.actor?.username ?? "researcher"}
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="topbar-account-separator" />
          <DropdownMenu.Item className="topbar-account-item" onSelect={() => navigate("/settings")}>
            {en ? "Workspace settings" : "工作区设置"}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="topbar-account-item topbar-account-item--danger" onSelect={onSignOut}>
            <LogOut size={14} />
            {en ? "Sign out" : "退出登录"}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function ProjectFrame({ context, onSignOut, windowActions, children }: FrameProps) {
  const en = useUiStore((state) => state.locale) === "en";
  return (
    <div className="project-shell">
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
        {windowActions}
      </header>
      <main className="project-main">{children}</main>
    </div>
  );
}

export function WorkspaceFrame({
  context,
  onSignOut,
  windowActions,
  projectSummary,
  navigation,
  sidebarFooter,
  children,
}: FrameProps & {
  projectSummary?: ReactNode;
  navigation: ReactNode;
  sidebarFooter?: ReactNode;
}) {
  const { sidebarCollapsed, toggleSidebar, locale, agentFocus } = useUiStore();
  const isAgentPage = useLocation().pathname === "/agents";
  const en = locale === "en";
  return (
    <div className="app">
      <header className="topbar">
        <BrandLink to="/overview" />
        {projectSummary}
        <span className="topbar-spacer" />
        <LanguageSelect className="topbar-locale-select" />
        <AccountMenu context={context} onSignOut={onSignOut} />
        {windowActions}
      </header>
      <div className={sidebarCollapsed || (isAgentPage && agentFocus) ? "shell is-collapsed" : "shell"}>
        <aside className="sidebar">
          <div className="sidebar-head">
            <Link className="sidebar-return" to="/projects" aria-label={en ? "Projects" : "项目列表"}>
              <ArrowLeft size={15} />
              <span>{en ? "Projects" : "项目列表"}</span>
            </Link>
            <button className="sidebar-collapse" onClick={toggleSidebar} aria-label={en ? "Collapse sidebar" : "收起侧栏"}>
              {sidebarCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          </div>
          <nav>{navigation}</nav>
          {sidebarFooter}
        </aside>
        <main className={isAgentPage ? "main agent-workspace-main" : "main"}>{children}</main>
      </div>
    </div>
  );
}

export function ResearchNavLinks() {
  return (
    <>
      <NavLink className="nav-item" to="/overview">
        <LayoutDashboard size={16} /><span>研究总览</span>
      </NavLink>
      <NavLink className="nav-item" to="/topology">
        <Network size={16} /><span>科研拓扑</span>
      </NavLink>
      <NavLink className="nav-item" to="/records">
        <BookOpen size={16} /><span>研究记录</span>
      </NavLink>
      <NavLink className="nav-item" to="/experiments">
        <FlaskConical size={16} /><span>实验与复核</span>
      </NavLink>
    </>
  );
}

export function AgentNavLink({ className = "nav-item" }: { className?: string }) {
  const en = useUiStore((state) => state.locale) === "en";
  return (
    <NavLink className={className} to="/agents">
      <Sparkles size={16} /><span>{en ? "Agent sessions" : "Agent 会话"}</span>
    </NavLink>
  );
}

export function SettingsNavLinks({ configurationClassName = "nav-item" }: { configurationClassName?: string }) {
  return (
    <>
      <NavLink className={configurationClassName} to="/agent-settings">
        <Settings size={16} /><span>Agent 配置</span>
      </NavLink>
      <NavLink className="nav-item" to="/tools">
        <Plug size={16} /><span>工具与环境</span>
      </NavLink>
      <NavLink className="nav-item" to="/settings">
        <Settings size={16} /><span>工作区设置</span>
      </NavLink>
    </>
  );
}
