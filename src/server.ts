import type { ApplicationOptions, ProjectRuntime } from "./application/project-runtime.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CollaborationActor } from "./services/platform/collaboration-store.js";
import type { PlatformRouteContext, RouteContext } from "./http/route-context.js";
import { createProjectRuntimeRegistry } from "./application/project-runtime.js";
import { sendStatic } from "./http/static.js";

import { requiredProjectPermission } from "./http/authorization.js";
import { handlePlatformAuthRoutes, sessionCookie } from "./http/routes/platform/auth.js";
import { handlePlatformCollaborationRoutes } from "./http/routes/platform/collaboration.js";
import { handleAgentsConfigurationRoutes } from "./http/routes/agents/configuration.js";
import { handleEnvironmentsRoutes } from "./http/routes/environments.js";
import { handleResearchCommandsRoutes } from "./http/routes/research/commands.js";
import { handleTopologyRoutes } from "./http/routes/topology.js";
import { handleNotebookRoutes } from "./http/routes/research/notebook.js";
import { handleResearchOverviewRoutes } from "./http/routes/research/overview.js";
import { handleResearchNodeRoutes } from "./http/routes/research/nodes.js";
import { handleRecordIngestionRoutes, handleRecordAttachmentRead } from "./http/routes/research/record-ingestion.js";
import { handleManagedRecordRoutes } from "./http/routes/managed-records.js";
import { ManagedRecordCollectors } from "./services/environments/managed-record-collectors.js";
import { ProjectWorkspaceService } from "./services/platform/project-workspace-service.js";
import { ProjectDataStore, projectDirectoryName } from "./services/platform/project-data-store.js";
import { handleExperimentRecordRoutes } from "./http/routes/research/experiment-records.js";
import { handleResearchGroupRoutes } from "./http/routes/research/groups.js";
import { handleResearchObjectRoutes } from "./http/routes/research/objects.js";
import { handlePlatformSettingsRoutes } from "./http/routes/platform/settings.js";
import { handleExperimentsRoutes } from "./http/routes/experiments.js";
import { handlePlatformSchemasRoutes } from "./http/routes/platform/schemas.js";
import { handleOnboardingAgentCheck, handleOnboardingRoutes } from "./http/routes/platform/onboarding.js";
import { handleAgentsSessionsRoutes } from "./http/routes/agents/sessions.js";
import { handleResearchEventsRoutes } from "./http/routes/research/events.js";
import { handlePlatformSourcesRoutes } from "./http/routes/platform/sources.js";
import { handleExecutionsRoutes } from "./http/routes/executions.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { randomUUID } from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, type AppConfig } from "./config.js";
import { lockServiceStorage } from "./application/service-storage-lock.js";
import { isPathInside } from "./adapters/sources/filesystem-adapter.js";
import { AppError, asAppError, errorPayload } from "./lib/errors.js";
import { sendJson, headerValue, parseInput } from "./lib/http.js";
import { deleteProjectSchema, type ProjectDeletionResult } from "./domain/projects/lifecycle.js";

import { CollaborationStore } from "./services/platform/collaboration-store.js";

import { SshConnectionService } from "./ssh/ssh-connection-service.js";
import { SshEnvironmentHub } from "./ssh/ssh-environment-hub.js";

const routeHandlers = [
  handleOnboardingRoutes,
  handleAgentsConfigurationRoutes,
  handleManagedRecordRoutes,
  handleEnvironmentsRoutes,
  handleResearchCommandsRoutes,
  handleRecordIngestionRoutes,
  handleRecordAttachmentRead,
  handleExperimentRecordRoutes,
  handleResearchNodeRoutes,
  handleResearchGroupRoutes,
  handleResearchObjectRoutes,
  handleNotebookRoutes,
  handleResearchOverviewRoutes,
  handleTopologyRoutes,
  handlePlatformSettingsRoutes,
  handleExperimentsRoutes,
  handleAgentsSessionsRoutes,
  handleResearchEventsRoutes,
  handlePlatformSourcesRoutes,
  handleExecutionsRoutes,
];

function httpOrigin({ address, port }: Pick<AddressInfo, "address" | "port">) {
  const host = address === "0.0.0.0" ? "127.0.0.1" : address === "::" ? "::1" : address;
  return new URL(`http://${host.includes(":") ? `[${host}]` : host}:${port}`).origin;
}

export async function createMvpApplication(options: ApplicationOptions = {}) {
  const fixture = options.port === 0 || options.testMode === true || (!options.stateDirectory && Boolean(options.collaborationFile));
  const fixtureDatabase = fixture && !options.stateDirectory
    ? path.resolve(options.collaborationFile ?? path.join(os.tmpdir(), `research-workbench-test-${randomUUID()}.sqlite`))
    : undefined;
  const stateDirectory = options.stateDirectory ?? (fixtureDatabase && fixtureDatabase + ".runtime");
  const config = await loadConfig(options.config, stateDirectory, { useUserConfig: !fixture });
  if (options.testMode !== undefined) config.collaboration.allowDevIdentity = options.testMode;
  config.collaboration.databaseFile = path.resolve(fixtureDatabase ?? options.collaborationFile ?? config.collaboration.databaseFile);
  config.userSettings.file = path.resolve(options.userSettingsFile ?? config.userSettings.file);
  if (fixture) {
    const fixtureRoot = options.stateDirectory
      ? config.applicationPaths.root
      : options.collaborationFile ? path.dirname(fixtureDatabase!) : config.applicationPaths.root;
    const fixtureWorkspace = (candidate: string, fallback: string) =>
      isPathInside(fixtureRoot, candidate) ? candidate : fallback;
    const { root, workspacesRoot } = config.project;
    config.collaboration.databaseFile = fixtureDatabase ?? path.join(config.applicationPaths.dataRoot, "collaboration.sqlite");
    config.userSettings.file = fixtureWorkspace(config.userSettings.file, path.join(config.applicationPaths.root, "settings.json"));
    config.project.dataRoot = fixtureDatabase ? fixtureDatabase + ".projects" : path.join(fixtureRoot, "projects");
    config.agentSessions.runnerRoot = fixtureDatabase ? fixtureDatabase + ".runner" : path.join(config.applicationPaths.cacheRoot, "agent");
    config.project.workspacesRoot = fixtureWorkspace(workspacesRoot, config.applicationPaths.workspacesRoot);
    config.project.root = fixtureWorkspace(root, path.join(config.project.workspacesRoot, projectDirectoryName(config.project.id)));
    if (config.project.root !== root || !options.config?.filesystem?.roots) config.filesystem.roots = [config.project.root];
  }
  if (!config.collaboration.allowDevIdentity) {
    config.project = {
      ...config.project,
      id: "research-project",
      name: "Research Project",
      root: path.join(config.project.workspacesRoot, "research-project"),
    };
    config.filesystem.roots = [config.project.root];
    config.mlflow.baseUrl = "";
    config.wandb.baseUrl = "";
    config.tensorboard.logdir = "";
  }
  const releaseStorage = await lockServiceStorage(config);
  try {
    return await assembleApplication(config, options, releaseStorage);
  } catch (error) {
    releaseStorage();
    throw error;
  }
}

async function assembleApplication(config: AppConfig, options: ApplicationOptions, releaseStorage: () => void) {
  const collaboration: CollaborationStore = new CollaborationStore({
    filePath: config.collaboration.databaseFile,
    defaultProject: {
      id: config.project.id,
      name: config.project.name,
      root: config.project.root,
    },
    defaultAdminPassword: config.collaboration.adminPassword,
    allowDevIdentity: config.collaboration.allowDevIdentity,
    projectRootFactory: (projectId) =>
      path.join(config.project.workspacesRoot, projectDirectoryName(projectId)),
  });
  try {
    await collaboration.initialize();
  } catch (error) {
    collaboration.close();
    throw error;
  }
  config.collaboration.databaseFile = collaboration.filePath;
  const sshConnections = new SshConnectionService({
    root:
      options.sshRoot ??
      path.join(
        path.dirname(collaboration.filePath),
        `${path.basename(collaboration.filePath)}.ssh`,
      ),
    ...options.sshOptions,
  });
  const sshEnvironments = new SshEnvironmentHub(sshConnections);
  const runtimeRegistry = await createProjectRuntimeRegistry({ config, collaboration, options }).catch(async error => {
    await sshEnvironments.close().catch(() => {});
    await sshConnections.close().catch(() => {});
    collaboration.close();
    throw error;
  });
  const {
    actorContext,
    runtimes,
    getRuntime,
    stopAgents,
    replaceRuntime,
    removeRuntime,
    requireAvailableRuntime,
    prepareProjectStorage,
    defaultRuntime,
    baseTopologyService,
    topologyLayoutService,
    applyRuntimeSettings,
    refreshForContext,
  } = runtimeRegistry;
  const projectWorkspaces = new ProjectWorkspaceService({ config, collaboration, sshConnections, prepareProjectStorage, replaceRuntime: async (projectId, update) => {
    await recordCollectors.suspendProject(projectId);
    try { return await replaceRuntime(projectId, update); }
    finally { recordCollectors.removedProjects.delete(projectId); }
  } });
  const deleteProject = async (projectId: string, input: unknown, actor: CollaborationActor): Promise<ProjectDeletionResult> => {
    const { name } = parseInput(deleteProjectSchema, input);
    collaboration.requireProjectDeletion(projectId, name, actor);
    let stoppedCollectors = true;
    let ownsCollectorCleanup = false;
    try {
      await removeRuntime(projectId, async runtime => {
        ownsCollectorCleanup = true;
        const project = collaboration.requireProject(actor, projectId);
        let data = runtime?.projectData;
        if (!data) {
          try {
            const paths = await prepareProjectStorage(project);
            data = new ProjectDataStore(paths.database, projectId);
          } catch { /* An inaccessible project can be removed without touching its files. */ }
        }
        try {
          stoppedCollectors = await recordCollectors.removeProject(projectId, data);
          data?.revokeCollectors();
          if (runtime) await sshEnvironments.closeProject(runtime);
          collaboration.deleteProject(projectId, name, actor);
        } finally { if (!runtime) data?.close(); }
      });
    } finally { if (ownsCollectorCleanup) recordCollectors.removedProjects.delete(projectId); }
    return { id: projectId, deleted: true, stoppedCollectors };
  };

  const handler = async (request: IncomingMessage, response: ServerResponse, researchApiUrl: string) => {
    const url = new URL(
      request.url ?? "/",
      `http://${request.headers.host || "127.0.0.1"}`,
    );
    const pathname = url.pathname;
    try {
      const pathProjectMatch = pathname.match(/^\/api\/projects\/([^/]+)/);
      let requestedProjectId;
      try {
        requestedProjectId = decodeURIComponent(
          url.searchParams.get("projectId") ||
            pathProjectMatch?.[1] ||
            headerValue(request, "x-rw-project-id") ||
            config.project.id,
        );
      } catch {
        throw new AppError("PROJECT_ID_INVALID", "项目 ID 格式无效。", {
          status: 422,
        });
      }
      const isStatic = !pathname.startsWith("/api/");
      const isPublicApi =
        isStatic ||
        pathname === "/api/health" ||
        pathname === "/api/auth/status" ||
        pathname === "/api/auth/login" ||
        pathname === "/api/auth/logout" ||
        pathname === "/api/auth/bootstrap" ||
        pathname.startsWith("/api/schemas/");
      let requestActor: CollaborationActor = { isAgent: false };
      let authenticatedRuntime: ProjectRuntime | undefined;
      if (!isPublicApi) {
        if (pathname.startsWith("/api/record-ingestion/")) {
          authenticatedRuntime = await getRuntime(requestedProjectId);
          const token = String(request.headers.authorization ?? "").replace(/^Bearer /i, "");
          requestActor = authenticatedRuntime.researchCommands.ingestion.authenticate(token, (userId, projectId) => collaboration.actorForUser(userId, projectId));
        } else requestActor = collaboration.requireActor(request, requestedProjectId);
        if (requestActor.isAgent && !pathname.startsWith("/api/research/"))
          throw new AppError(
            "AGENT_SCOPE_FORBIDDEN",
            "Agent 凭据仅可调用项目研究命令。",
            { status: 403 },
          );
        const projectCollection = pathname === "/api/projects" || pathname.startsWith("/api/projects/") || pathname.startsWith("/api/project-workspaces");
        const invitationAcceptPath =
          /^\/api\/projects\/[^/]+\/invitations\/[^/]+\/accept$/.test(pathname);
        if (
          !projectCollection &&
          !invitationAcceptPath &&
          pathname !== "/api/auth/me" &&
          pathname !== "/api/collaboration/context"
        )
          collaboration.requireProject(requestActor, requestedProjectId);
        const requiredPermission = requiredProjectPermission(
          pathname,
          request.method ?? "GET",
        );
        if (requiredPermission)
          collaboration.requirePermission(requestActor, requiredPermission, {
            projectId: requestedProjectId,
          });
      }
      if (requestActor.user)
        response.setHeader("x-rw-project-id", requestedProjectId);
      const refreshedSession = collaboration.refreshAuthSession(request, config.collaboration.sessionTtlMs);
      if (refreshedSession)
        response.setHeader("set-cookie", sessionCookie(refreshedSession.token, config.collaboration.sessionTtlMs, config.collaboration.secureCookies));
      return await actorContext.run(requestActor, async () => {
        const platformContext: PlatformRouteContext = { request, response, pathname, requestedProjectId, requestActor, collaboration, projectWorkspaces, config, deleteProject };
        if (await handlePlatformAuthRoutes(platformContext) || await handlePlatformCollaborationRoutes(platformContext) ||
            await handlePlatformSchemasRoutes(platformContext) || await handleOnboardingAgentCheck(platformContext, getRuntime)) return;
        if (isStatic) {
          if (!["GET", "HEAD"].includes(request.method ?? "GET"))
            throw new AppError("METHOD_NOT_ALLOWED", "该资源不支持此方法。", { status: 405 });
          await sendStatic(request, response, config.publicRoot, pathname);
          return;
        }
        const requestRuntime = authenticatedRuntime ?? await getRuntime(requestedProjectId);
        requireAvailableRuntime(requestedProjectId);
        if (requestRuntime.retired) throw new AppError("PROJECT_WORKSPACE_BUSY", "项目工作目录正在切换，请稍后重试。", { status: 409 });
        requestRuntime.activeRequests++;
        const {
          config: runtimeConfig,
          registry,
          topologyCurator,
          researchCommands,
          state,
          curatorTriggerCoordinator,
          agentSessionGateway,
          sourceRefresh,
          userSettings,
        } = requestRuntime;
        const topologyService =
          requestRuntime.topologyService ?? baseTopologyService;
        const commandActor = requestActor;
        const ensureFreshForContext = (reason: string) =>
          refreshForContext(reason, requestRuntime);
        try {
          if (["POST", "PATCH", "DELETE"].includes(request.method ?? "GET")) {
            const ownedSession = pathname.match(
              /^\/api\/agent-sessions\/([^/]+)(?:\/(?:turns|commands|persist|attachments(?:\/[^/]+)?|cancel|resume|sync|close|permissions\/reset|approvals\/[^/]+|queue\/[^/]+))?$/,
            );
            if (
              ownedSession &&
              agentSessionGateway.snapshot(ownedSession[1]).ownerUserId !==
                requestActor?.user?.id
            ) {
              throw new AppError(
                "AGENT_SESSION_OWNER_MISMATCH",
                "不能操作其他用户的 Agent 运行会话。",
                { status: 403 },
              );
            }
          }
          const routeContext: RouteContext = {
            request,
            response,
            url,
            pathname,
            researchApiUrl,
            requestedProjectId,
            requestActor,
            requestRuntime,
            collaboration,
            projectWorkspaces,
            deleteProject,
            sshConnections,
            sshEnvironments,
            recordCollectors,
            topologyLayoutService,
            runtimes,
            getRuntime,
            applyRuntimeSettings,
            config: runtimeConfig,
            registry,
              topologyCurator,
            researchCommands,
            state,
            curatorTriggerCoordinator,
            agentSessionGateway,
            sourceRefresh,
            userSettings,
            topologyService,
            commandActor,
            ensureFreshForContext,
          };
          for (const route of routeHandlers)
            if (await route(routeContext)) return;
          throw new AppError("API_NOT_FOUND", "未找到 API。", { status: 404 });
        } catch (error) {
          const appError = asAppError(error);
          state.setError(appError);
          if (!response.headersSent)
            sendJson(response, appError.status, errorPayload(appError));
          else response.end();
        } finally {
          requestRuntime.activeRequests--;
        }
      });
    } catch (error) {
      const appError = asAppError(error);
      if (!response.headersSent)
        sendJson(response, appError.status, errorPayload(appError));
      else response.end();
    }
  };

  const activeRequests = new Set<Promise<void>>();
  let closing: Promise<void> | undefined;
  const server = createServer((request, response) => {
    const address = server.address();
    if (closing || !address || typeof address === "string") {
      sendJson(response, 503, errorPayload(new AppError("SERVICE_STOPPING", "服务正在停止。", { status: 503 })));
      return;
    }
    const pending = handler(request, response, httpOrigin(address)).catch((error) => {
      if (!response.headersSent) sendJson(response, 500, errorPayload(error));
      else response.end();
    });
    activeRequests.add(pending);
    void pending.finally(() => activeRequests.delete(pending));
  });
  const recordCollectors = new ManagedRecordCollectors({ runtimes, sshConnections, sshEnvironments, collaboration, dataDirectory: options.recordCollectorDataDirectory, address: () => { const address = server.address(); return typeof address === "object" && address ? { port: address.port, host: address.address === "::1" ? "::1" : "127.0.0.1" } : null; } });
  server.once("listening", () => void recordCollectors.reconcile());
  let disposal: Promise<void> | null = null;
  const dispose = () => disposal ??= (async () => {
    stopAgents();
    await Promise.allSettled(activeRequests);
    const errors: unknown[] = [];
    for (const resource of [recordCollectors, sshEnvironments, sshConnections]) {
      try { await resource.close(); }
      catch (error) { errors.push(error); }
    }
    const runtimesClosed = await Promise.allSettled([...runtimes.values()].map(runtime => runtime.dispose()));
    for (const result of runtimesClosed) {
      if (result.status === "rejected") errors.push(result.reason);
    }
    try { collaboration.close(); }
    finally { releaseStorage(); }
    if (errors.length) throw new AggregateError(errors, "Topolumia 服务关闭失败。");
  })();
  server.on("close", () => {
    // External callers may stop the HTTP listener directly. The application
    // close promise still reports any error to its caller.
    void dispose().catch(error => { if (!closing) process.emitWarning(error); });
  });
  const close = () => closing ??= (async () => {
    stopAgents();
    if (server.listening) {
      const listenerClosed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server.closeAllConnections();
      await listenerClosed;
    }
    await dispose();
  })();

  return {
    ...defaultRuntime,
    config: defaultRuntime?.config ?? config,
    collaboration,
    runtimes,
    getRuntime,
    topologyLayoutService,
    sshConnections,
    sshEnvironments,
    recordCollectors,
    server,
    projectWorkspaces,
    deleteProject,
    prepareProjectStorage,
    close,
  };
}

export async function startMvpServer(options: ApplicationOptions = {}) {
  const app = await createMvpApplication({
    ...options,
    testMode: options.testMode ?? (options.port === 0 && !options.stateDirectory ? true : undefined),
  });
  const host = options.host ?? app.config.server.host;
  const port = options.port ?? app.config.server.port;
  try {
    await new Promise<void>((resolve, reject) => {
      app.server.once("error", reject);
      app.server.listen(port, host, () => {
        app.server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await app.close();
    throw error;
  }
  const address = app.server.address();
  if (!address || typeof address === "string") {
    await app.close();
    throw new Error("Topolumia TCP listener unavailable.");
  }
  app.sourceRefresh?.start();
  app.curatorTriggerCoordinator?.start();
  return { ...app, url: httpOrigin(address) };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (
  invokedPath &&
  invokedPath === path.resolve(fileURLToPath(import.meta.url))
) {
  const { values } = parseArgs({ options: {
    desktop: { type: "boolean" },
    "state-dir": { type: "string" },
  } });
  if (values.desktop && !process.send)
    throw new Error("Desktop mode requires a parent process IPC channel.");
  const appPromise = startMvpServer({
    stateDirectory: values["state-dir"],
    ...(values.desktop ? {
      host: "127.0.0.1",
      config: { server: { port: 0 } },
      testMode: false,
    } : {}),
  });
  let shutdown: Promise<void> | undefined;
  const stop = () => {
    shutdown ??= appPromise.then(app => app.close()).then(() => {
      if (process.connected) process.send?.({ type: "stopped" }, () => process.disconnect?.());
    }).catch(error => {
      process.stderr.write(`Topolumia shutdown failed: ${error.message}\n`);
      process.exitCode = 1;
      if (process.connected) process.send?.({ type: "shutdown-error", message: error.message }, () => process.disconnect?.());
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  if (values.desktop) {
    process.on("message", (message: unknown) => {
      if (message && typeof message === "object" && "type" in message && message.type === "shutdown") stop();
    });
    process.once("disconnect", stop);
  }
  try {
    const app = await appPromise;
    if (!shutdown) {
      if (values.desktop && process.connected) process.send?.({ type: "ready", url: app.url });
      else if (!values.desktop) process.stdout.write(`Topolumia running at ${app.url}\n`);
    }
  } catch (error) {
    if (process.connected) process.disconnect?.();
    throw error;
  }
}
