import { lazy, Suspense, useEffect, useState } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, projectId } from "@/shared/lib/api";
import { useLocalizedDom } from "@/shared/lib/i18n";
import { desktop } from "@/shared/platform/desktop";
import { useUiStore } from "@/shared/state/ui";
import type { CollaborationContext } from "@/shared/types/api";
import { LoadingSkeleton, Skeleton } from "@/shared/ui/LoadingSkeleton";
import { PageBar } from "@/shared/layout/PageSplitShell";
import { confirmUnsavedChanges } from "@/shared/ui/useUnsavedChanges";
import { PageBoundary, PageReady } from "@/shared/layout/PageBoundary";
import { SettingsLayout } from "@/features/settings/SettingsLayout";
import { settingsPaths } from "@/features/settings/settingsPaths";
import { readFirstRun, saveFirstRun, type FirstRunState } from "@/features/onboarding/firstRun";
import { EntryPage } from "./entry/EntryPage";
import { LoginForm } from "./entry/LoginForm";
import { DesktopLoginLayout, DesktopShell } from "./shells/DesktopShell";
import { WebLoginLayout, WebShell } from "./shells/WebShell";

const Shell = desktop ? DesktopShell : WebShell;
const LoginLayout = desktop ? DesktopLoginLayout : WebLoginLayout;
const projectManagementPaths = ["/projects", "/project-create", "/collaboration"];
const OnboardingWizard = lazy(() => import("@/features/onboarding/OnboardingWizard").then(module => ({ default: module.OnboardingWizard })));
const GettingStartedChecklist = lazy(() => import("@/features/onboarding/GettingStartedChecklist").then(module => ({ default: module.GettingStartedChecklist })));

const ProjectsPage = lazy(() =>
  import("@/features/projects/ProjectsPage").then((module) => ({
    default: module.ProjectsPage,
  })),
);
const ProjectCreatePage = lazy(() =>
  import("@/features/projects/ProjectCreatePage").then((module) => ({
    default: module.ProjectCreatePage,
  })),
);
const OverviewPage = lazy(() =>
  import("@/features/overview/OverviewPage").then((module) => ({
    default: module.OverviewPage,
  })),
);
const TopologyPage = lazy(() =>
  import("@/features/topology/TopologyPage").then((module) => ({
    default: module.TopologyPage,
  })),
);
const ResearchRecordsPage = lazy(() =>
  import("@/features/research/records/ResearchRecordsPage").then((module) => ({
    default: module.ResearchRecordsPage,
  })),
);
const RecordDetailPage = lazy(() =>
  import("@/features/research/records/RecordDetailPage").then((module) => ({
    default: module.RecordDetailPage,
  })),
);
const NodeDetailPage = lazy(() =>
  import("@/features/topology/details/NodeDetailPage").then((module) => ({
    default: module.NodeDetailPage,
  })),
);
const GroupDetailPage = lazy(() =>
  import("@/features/topology/groups/GroupDetailPage").then((module) => ({
    default: module.GroupDetailPage,
  })),
);
const ResearchHistoryDetail = lazy(() =>
  import("@/features/research/history/ResearchHistoryDetail").then(
    (module) => ({ default: module.ResearchHistoryDetail }),
  ),
);
const ExperimentsPage = lazy(() =>
  import("@/features/experiments/ExperimentsPage").then((module) => ({
    default: module.ExperimentsPage,
  })),
);
const AppearancePage = lazy(() =>
  import("@/features/settings/AppearancePage").then((module) => ({ default: module.AppearancePage })),
);
const DesktopUpdatesPage = lazy(() =>
  import("@/features/settings/DesktopUpdatesPage").then((module) => ({ default: module.DesktopUpdatesPage })),
);
const WorkspacePage = lazy(() =>
  import("@/features/settings/WorkspacePage").then((module) => ({ default: module.WorkspacePage })),
);
const CollaborationPage = lazy(() =>
  import("@/features/collaboration/CollaborationPage").then((module) => ({
    default: module.CollaborationPage,
  })),
);
const AgentTracePage = lazy(() =>
  import("@/features/agents/trace/AgentTracePage").then((module) => ({
    default: module.AgentTracePage,
  })),
);
const ToolsEnvironmentPage = lazy(() =>
  import("../features/environments/ToolsEnvironmentPage").then((module) => ({
    default: module.ToolsEnvironmentPage,
  })),
);
const AgentConfigurationPage = lazy(() =>
  import("../features/agents/configuration/AgentConfigurationPage").then(
    (module) => ({ default: module.AgentConfigurationPage }),
  ),
);
const AgentPage = lazy(() =>
  import("../features/agents/AgentPage").then((module) => ({
    default: module.AgentPage,
  })),
);

function useProjectContext() {
  const client = useQueryClient(),
    id = projectId();
  const defaultContext = client.getQueryData<CollaborationContext>([
    "collaboration-context",
    "",
  ]);
  const sameProject = Boolean(id && defaultContext?.project?.id === id);
  return useQuery({
    queryKey: ["collaboration-context", id],
    queryFn: () => api<CollaborationContext>("/api/collaboration/context"),
    initialData: sameProject ? defaultContext : undefined,
    initialDataUpdatedAt: sameProject
      ? client.getQueryState(["collaboration-context", ""])?.dataUpdatedAt
      : undefined,
  });
}

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [setupMode, setSetupMode] = useState(false);
  const [actorId, setActorId] = useState("");
  const [firstRun, setFirstRun] = useState<FirstRunState>();
  const locale = useUiStore((state) => state.locale);
  const location = useLocation();
  const navigate = useNavigate();
  useLocalizedDom(locale);

  useEffect(() => {
    void api<{ initialized: boolean }>("/api/auth/status")
      .then(async (status) => {
        setSetupMode(!status.initialized);
        if (!status.initialized) {
          setAuthenticated(false);
          return;
        }
        const payload = await api<{ user: unknown }>("/api/auth/me");
        if (payload.user && typeof payload.user === "object" && "id" in payload.user) {
          const id = String(payload.user.id);
          window.localStorage.setItem("topolumia-actor-id", id);
          setActorId(id);
          if (desktop) setFirstRun(readFirstRun(id));
        }
        setAuthenticated(Boolean(payload.user));
      })
      .catch(() => setAuthenticated(false));
  }, []);

  const updateFirstRun = (state?: FirstRunState) => {
    saveFirstRun(actorId, state);
    setFirstRun(state);
  };

  const loggedIn = (id?: string) => {
    const state = id && desktop ? setupMode ? { stage: "agent" } as const : readFirstRun(id) : undefined;
    if (id) {
      setActorId(id);
      if (desktop && setupMode) {
        window.localStorage.removeItem("research-workbench-project");
        saveFirstRun(id, state);
      }
      setFirstRun(state);
    }
    setAuthenticated(true);
    setSetupMode(false);
    if (state?.stage === "agent" || state?.stage === "project") return;
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from && from !== "/" ? from : state?.stage === "checklist" ? "/overview" : "/projects", { replace: true });
  };

  if (authenticated === null) {
    return (
      <LoadingSkeleton
        heading
        label={locale === "en" ? "Connecting to research workspace…" : "正在连接研究工作台…"}
        className="page"
      />
    );
  }

  if (desktop && (setupMode || firstRun?.stage === "agent" || firstRun?.stage === "project")) {
    return (
      <Suspense fallback={<LoadingSkeleton heading className="page" label={locale === "en" ? "Loading setup…" : "正在载入首次设置…"} />}>
        <OnboardingWizard
          state={firstRun?.stage === "agent" || firstRun?.stage === "project" ? firstRun : undefined}
          onLoggedIn={loggedIn}
          onChange={updateFirstRun}
          onFinish={(project, examples) => {
            window.localStorage.setItem("research-workbench-project", project);
            updateFirstRun({ stage: "checklist", projectId: project, examples, completed: [] });
            navigate("/overview", { replace: true });
          }}
        />
      </Suspense>
    );
  }

  if (!authenticated) {
    return (
      <Routes>
        <Route
          path="/login"
          element={
            <LoginLayout>
              <LoginForm setupMode={setupMode} onLoggedIn={loggedIn} />
            </LoginLayout>
          }
        />
        <Route path="/" element={<EntryPage setupMode={setupMode} />} />
        <Route path="*" element={<Navigate to="/login" replace state={{ from: location.pathname + location.search }} />} />
      </Routes>
    );
  }

  if (location.pathname === "/login" || location.pathname === "/") {
    return <Navigate to={firstRun?.stage === "checklist" ? "/overview" : "/projects"} replace />;
  }

  return <Workbench
    actorId={actorId}
    checklist={firstRun?.stage === "checklist" ? firstRun : undefined}
    onChecklistChange={updateFirstRun}
    onSignedOut={() => { setAuthenticated(false); setActorId(""); setFirstRun(undefined); }}
  />;
}

function Workbench({ actorId, checklist, onChecklistChange, onSignedOut }: {
  actorId: string;
  checklist?: Extract<FirstRunState, { stage: "checklist" }>;
  onChecklistChange: (state?: FirstRunState) => void;
  onSignedOut: () => void;
}) {
  const context = useProjectContext();
  const client = useQueryClient();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const en = useUiStore((state) => state.locale) === "en";
  const project = context.data?.project;
  const clientSettings = pathname === settingsPaths.appearance || pathname === settingsPaths.updates;
  const applicationSettings = clientSettings &&
    (new URLSearchParams(search).get("scope") === "app" || !projectId() || (!context.isPending && !project));
  const area = applicationSettings || projectManagementPaths.includes(pathname) ? "projects" : "workspace";

  useEffect(() => {
    if (area !== "workspace" || !context.data) return;
    if (!project) {
      window.localStorage.removeItem("research-workbench-project");
      navigate("/projects", { replace: true });
    } else if (project.id !== projectId()) {
      window.localStorage.setItem("research-workbench-project", project.id);
    }
  }, [area, context.data, project, navigate]);

  const signOut = async () => {
    if (!(await confirmUnsavedChanges())) return;
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    client.clear();
    onSignedOut();
  };
  const connection = context.isPending ? "connecting" : context.isError ? "disconnected" : "connected";

  return (
    <Shell area={area} context={context.data} connection={connection} onSignOut={() => void signOut()}>
      {context.isPending && !clientSettings ? (
        <RouteLoading en={en} />
      ) : context.error && !context.data && !clientSettings ? (
        <ContextError error={context.error} retry={() => void context.refetch()} en={en} />
      ) : (
        <Routes>
          <Route element={<WorkbenchPage en={en} />}>
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/project-create" element={<ProjectCreatePage />} />
            <Route path="/collaboration" element={<CollaborationPage />} />
            <Route path="/agents" element={<AgentPage />} />
            <Route path="/agents/trace/:sessionId" element={<AgentTracePage />} />
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/topology" element={<TopologyPage />} />
            <Route path="/topology/new" element={<NodeDetailPage />} />
            <Route path="/topology/nodes/:id" element={<NodeDetailPage />} />
            <Route path="/topology/groups/:id" element={<GroupDetailPage />} />
            <Route path="/records" element={<ResearchRecordsPage />} />
            <Route path="/records/new" element={<RecordDetailPage />} />
            <Route path="/records/history/:id" element={<ResearchHistoryDetail />} />
            <Route path="/records/:id" element={<RecordDetailPage />} />
            <Route path="/evidence" element={<Navigate to="/records" replace />} />
            <Route path="/experiments" element={<ExperimentsPage />} />
            <Route path="*" element={<ProjectsPage />} />
          </Route>
          <Route path={settingsPaths.appearance} element={<SettingsLayout projectName={applicationSettings ? undefined : project?.name} />}>
            <Route element={<WorkbenchPage en={en} />}>
              <Route index element={<AppearancePage />} />
              {desktop?.updates && <Route path={settingsPaths.updates} element={<DesktopUpdatesPage />} />}
              <Route path={settingsPaths.workspace} element={<WorkspacePage />} />
              <Route path={settingsPaths.agents} element={<AgentConfigurationPage />} />
              <Route path={settingsPaths.environment} element={<ToolsEnvironmentPage scope="environment" />} />
              <Route path={settingsPaths.data} element={<ToolsEnvironmentPage scope="data" />} />
            </Route>
          </Route>
        </Routes>
      )}
      {desktop && checklist && project?.id === checklist.projectId && area === "workspace" && (
        <Suspense fallback={null}>
          <GettingStartedChecklist state={checklist} actorId={actorId} onChange={onChecklistChange} />
        </Suspense>
      )}
    </Shell>
  );
}

function WorkbenchPage({ en }: { en: boolean }) {
  const { pathname } = useLocation();
  return (
    <PageBoundary key={pathname} en={en}>
      <Suspense fallback={<RouteLoading en={en} />}>
        <PageReady><Outlet /></PageReady>
      </Suspense>
    </PageBoundary>
  );
}

function RouteLoading({ en }: { en: boolean }) {
  const { pathname } = useLocation();
  const compactRail = useUiStore((state) => state.sessionRailCollapsed);
  const topologyDetail = /\/topology\/(nodes|groups)\//.test(pathname);
  const detail = topologyDetail || /\/records\/.+/.test(pathname);
  const label = en ? "Loading page…" : "正在载入页面…";
  const projectList = pathname === "/records" || pathname === "/experiments";
  if (pathname === "/overview" || projectList) {
    return (
      <section className="wb-page route-loading">
        <PageBar left={<Skeleton width={112} height={16} />} right={<Skeleton width={104} height={32} />} />
        <div className={pathname === "/overview" ? "overview-page-content" : "wb-page-content"}>
          <LoadingSkeleton layout={pathname === "/overview" ? "overview" : "list"} label={label} />
        </div>
      </section>
    );
  }
  const showHeading = detail || projectManagementPaths.includes(pathname)
    || pathname === "/topology/new" || pathname.startsWith("/agents/trace/");
  // Match the structure the route will render so the page does not jump when it arrives.
  const layout = pathname === "/agents" ? "agent"
    : pathname === settingsPaths.agents ? "configuration"
    : pathname === "/topology" ? "topology"
    : pathname === "/projects" ? "list"
    : detail ? "detail" : "page";
  const className = detail ? "research-workspace research-detail route-loading" : "research-workspace route-loading";

  return (
    <section className={className}>
      {detail && (
        <Link className="research-back" to={topologyDetail ? "/topology" : "/records"}>
          ← {topologyDetail ? (en ? "Research topology" : "科研拓扑") : (en ? "Research records" : "研究记录")}
        </Link>
      )}
      <LoadingSkeleton
        layout={layout}
        compactRail={compactRail}
        heading={showHeading}
        label={label}
      />
    </section>
  );
}

function ContextError({ error, retry, en }: { error: Error; retry: () => void; en: boolean }) {
  return (
    <div className="form-error" role="alert">
      {error.message}
      <button className="button" onClick={retry}>{en ? "Retry" : "重试"}</button>
    </div>
  );
}
