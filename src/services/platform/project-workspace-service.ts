import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isPathInside } from "../../adapters/sources/filesystem-adapter.js";
import {
  access,
  mkdir,
  opendir,
  realpath,
  rmdir,
  stat,
} from "node:fs/promises";
import { AppError } from "../../lib/errors.js";
import * as z from "zod/v4";
import type { AppConfig } from "../../config.js";
import {
  workspaceDirectoryKey,
  type CollaborationStore,
  type CollaborationActor,
} from "./collaboration-store.js";
import type { AuthenticatedResearchActor } from "../../domain/research/types.js";
import type { SshConnectionService } from "../../ssh/ssh-connection-service.js";
import type { ProjectWorkspace } from "../../domain/projects/workspace.js";
type WorkspaceOptions = {
  config: AppConfig;
  collaboration: CollaborationStore;
  sshConnections: SshConnectionService;
  prepareProjectStorage: (project: NonNullable<ReturnType<CollaborationStore["projectById"]>>) => Promise<unknown>;
  replaceRuntime: (
    projectId: string,
    operation: () => void | Promise<void>,
  ) => Promise<unknown>;
};
const browseSchema = z.object({
  kind: z.enum(["local", "ssh"]),
  connectionId: z.string().nullish(),
  directory: z.string().optional(),
  offset: z.number().optional(),
  query: z.string().optional(),
});
import {
  createProjectSchema,
  projectWorkspaceSchema,
} from "../../domain/projects/workspace.js";
import { initializeProjectData } from "./project-data-directory.js";
import { projectDataDirectory } from "./project-data-store.js";

export class ProjectWorkspaceService {
  creations = new Set<string>();
  private readonly directoryChanges = new Set<string>();
  constructor(public options: WorkspaceOptions) {}
  private reserveDirectory(directory: string, projectId: string) {
    this.options.collaboration.assertWorkspaceAvailable(directory, projectId);
    const key = workspaceDirectoryKey(directory);
    if (this.directoryChanges.has(key))
      throw new AppError("PROJECT_WORKSPACE_BUSY", "该目录正在关联，请稍后重试。", {
        status: 409, detail: { field: "workspace.directory" },
      });
    this.directoryChanges.add(key);
    return () => this.directoryChanges.delete(key);
  }
  dataDirectory(projectId: string) {
    return projectDataDirectory(this.options.config.project.dataRoot, projectId);
  }
  requireAdministrator(
    actor: CollaborationActor | null | undefined,
  ): asserts actor is CollaborationActor & AuthenticatedResearchActor {
    if (
      !actor?.isServerAdmin ||
      !actor.user ||
      actor.isAgent ||
      actor.collectorGrant
    )
      throw new AppError(
        "FORBIDDEN",
        "只有服务器管理员可以创建项目或关联主机目录。",
        { status: 403 },
      );
  }
  get(projectId: string, actor: CollaborationActor | null | undefined) {
    const project = this.options.collaboration.requireProject(actor, projectId);
    return {
      projectId: project.id,
      name: project.name,
      workspace: project.workspace,
      localHost: os.hostname(),
      runnerDirectory: project.root,
      dataDirectory: this.dataDirectory(project.id),
      defaultDirectory:
        this.options.collaboration.projectRootFactory?.(project.id) ??
        this.options.config.project.workspacesRoot,
    };
  }
  defaults(actor: CollaborationActor | null | undefined) {
    this.requireAdministrator(actor);
    const id = "project_" + randomUUID().replaceAll("-", "");
    return {
      id,
      dataDirectory: this.dataDirectory(id),
      directory:
        this.options.collaboration.projectRootFactory?.(id) ??
        path.join(this.options.config.project.workspacesRoot, id),
      hostLabel: os.hostname(),
    };
  }
  async localDirectory(
    directory = "",
    { list = true, offset = 0, query = "" } = {},
  ) {
    const home = os.homedir();
    const requested =
      directory === "~"
        ? home
        : directory.startsWith("~/") || directory.startsWith("~\\")
          ? path.join(home, directory.slice(2))
          : directory || home;
    if (!path.isAbsolute(requested))
      throw new AppError(
        "PROJECT_DIRECTORY_INVALID",
        "请输入所选主机上的绝对目录路径。",
        { status: 422, detail: { field: "workspace.directory" } },
      );
    try {
      const canonical = await realpath(requested);
      if (!(await stat(canonical)).isDirectory())
        throw new AppError("PROJECT_DIRECTORY_INVALID", "所选路径不是目录。", {
          status: 422,
          detail: { field: "workspace.directory" },
        });
      await access(canonical);
      const reader = await opendir(canonical),
        entries = [];
      let partial = false,
        scanned = 0;
      try {
        if (list)
          for await (const entry of reader) {
            scanned++;
            if (
              entry.isDirectory() &&
              entry.name.toLowerCase().includes(query.toLowerCase())
            )
              entries.push({
                name: entry.name,
                path: path.join(canonical, entry.name),
              });
            if (scanned >= 20000 || entries.length >= 3000) {
              partial = true;
              break;
            }
          }
      } finally {
        await reader.close().catch(() => {});
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      const roots = [
        ...new Set([
          path.parse(home).root,
          path.parse(this.options.config.project.root).root,
        ]),
      ].map((value) => ({ name: value, path: value }));
      return {
        directory: canonical,
        parent:
          path.dirname(canonical) === canonical
            ? null
            : path.dirname(canonical),
        entries: entries.slice(offset, offset + 100),
        total: entries.length,
        nextOffset: offset + 100 < entries.length ? offset + 100 : null,
        partial,
        roots,
        home,
        hostLabel: os.hostname(),
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        error instanceof Error && "code" in error && error.code === "ENOENT"
          ? "PROJECT_DIRECTORY_NOT_FOUND"
          : "PROJECT_DIRECTORY_UNAVAILABLE",
        error instanceof Error && "code" in error && error.code === "ENOENT"
          ? "目录不存在，请检查路径。"
          : "目录不可访问，请检查主机上的目录权限。",
        { status: 422, detail: { field: "workspace.directory" } },
      );
    }
  }
  async browse(
    input: unknown,
    actor: CollaborationActor | null | undefined,
    list = true,
  ) {
    this.requireAdministrator(actor);
    const parsed = browseSchema.safeParse(input);
    if (!parsed.success)
      throw new AppError("PROJECT_DIRECTORY_INVALID", "目录选择参数无效。", {
        status: 422,
      });
    const {
      kind,
      connectionId,
      directory = "",
      offset = 0,
      query = "",
    } = parsed.data;
    if (
      !["local", "ssh"].includes(kind) ||
      typeof directory !== "string" ||
      directory.length > 4096 ||
      [...directory].some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      ) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      typeof query !== "string" ||
      query.length > 240
    )
      throw new AppError("PROJECT_DIRECTORY_INVALID", "目录选择参数无效。", {
        status: 422,
      });
    return kind === "local"
      ? this.localDirectory(directory, { list, offset, query })
      : this.options.sshConnections.browseDirectory(
          actor.user.id,
          connectionId ?? "",
          directory,
          { list, offset, query },
        );
  }
  async prepare(choice: unknown, actor: CollaborationActor | null | undefined) {
    this.requireAdministrator(actor);
    const parsed = projectWorkspaceSchema.safeParse(choice);
    if (!parsed.success)
      throw new AppError(
        "PROJECT_DIRECTORY_INVALID",
        "请选择 Topolumia 默认工作区、服务主机目录或 SSH 目录。",
        { status: 422, detail: { field: "workspace.directory" } },
      );
    const value = parsed.data;
    if (value.kind === "managed") return value;
    if (value.kind === "local") {
      const { directory } = await this.localDirectory(value.directory, { list: false });
      const dataRoot = this.options.config.project.dataRoot;
      const canonicalDataRoot = await realpath(dataRoot).catch(() => dataRoot);
      if (isPathInside(canonicalDataRoot, directory))
        throw new AppError("PROJECT_DIRECTORY_INVALID", "请选择服务数据目录以外的工作区。", {
          status: 422, detail: { field: "workspace.directory" },
        });
      return { ...value, directory, hostLabel: os.hostname() };
    }
    const profile = await this.options.sshConnections.profile(
        actor.user.id,
        value.connectionId,
      ),
      revision = profile.revision;
    const result = await this.options.sshConnections.browseDirectory(
      actor.user.id,
      value.connectionId,
      value.directory,
      { list: false },
    );
    const latest = await this.options.sshConnections.profile(
      actor.user.id,
      value.connectionId,
    );
    if (latest.revision !== revision)
      throw new AppError(
        "SSH_CONFIGURATION_CHANGED",
        "SSH 主机配置已变化，请重新检查目录。",
        { status: 409 },
      );
    return {
      ...value,
      directory: result.directory,
      hostLabel: latest.name,
      ownerId: actor.user.id,
      connectionRevision: revision,
    };
  }
  async validate(
    choice: unknown,
    actor: CollaborationActor | null | undefined,
  ) {
    return { workspace: await this.prepare(choice, actor) };
  }
  async create(input: unknown, actor: CollaborationActor | null | undefined) {
    this.requireAdministrator(actor);
    const parsed = createProjectSchema.safeParse(input);
    if (!parsed.success)
      throw new AppError(
        "PROJECT_INPUT_INVALID",
        parsed.error.issues.some((issue) => issue.path[0] === "name")
          ? "请填写 1–120 字的项目名称。"
          : "项目或工作目录配置无效。",
        {
          status: 422,
          detail: {
            field:
              parsed.error.issues[0]?.path[0] === "name"
                ? "name"
                : "workspace.directory",
          },
        },
      );
    const workspace = await this.prepare(parsed.data.workspace, actor);
    const id = parsed.data.id ?? "project_" + randomUUID().replaceAll("-", "");
    if (this.creations.has(id))
      throw new AppError(
        "PROJECT_CREATION_BUSY",
        "该项目正在创建，请稍后重试。",
        { status: 409 },
      );
    const existing = this.options.collaboration.projectById(id);
    if (existing?.status === "deleted")
      throw new AppError("PROJECT_DELETED", "该项目已删除。", { status: 409 });
    if (existing)
      throw new AppError("PROJECT_EXISTS", "项目 ID 已存在。", { status: 409 });
    const directory = workspace.kind === "local" ? workspace.directory
      : this.options.collaboration.projectRootFactory?.(id) ?? this.options.collaboration.defaultProject.root;
    const releaseDirectory = this.reserveDirectory(directory, id);
    this.creations.add(id);
    try {
      let createdDirectory: string | null = null;
      try {
        if (workspace.kind !== "local") {
          await mkdir(path.dirname(directory), { recursive: true });
          try {
            await mkdir(directory);
            createdDirectory = directory;
          } catch (error) {
            if (
              !(error instanceof Error) ||
              !("code" in error) ||
              error.code !== "EEXIST" ||
              !(await stat(directory)).isDirectory()
            )
              throw error;
          }
        }
        await initializeProjectData({
          id,
          name: parsed.data.name,
          dataDirectory: this.dataDirectory(id),
        });
        return this.options.collaboration.createProject(
          {
            ...parsed.data,
            id,
            workspace,
            dataInitialized: true,
          },
          actor,
        );
      } catch (error) {
        if (createdDirectory && !this.options.collaboration.projectById(id))
          await rmdir(createdDirectory).catch(() => {});
        if (error instanceof AppError) throw error;
        throw new AppError(
          "PROJECT_WORKSPACE_UNAVAILABLE",
          "无法创建项目工作区，请检查工作区目录和主机权限。",
          { status: 422 },
        );
      }
    } finally {
      this.creations.delete(id);
      releaseDirectory();
    }
  }
  async update(
    projectId: string,
    choice: unknown,
    expectedRevision: number,
    actor: CollaborationActor | null | undefined,
    name?: string,
  ) {
    this.requireAdministrator(actor);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new AppError(
        "PROJECT_WORKSPACE_CONFLICT",
        "请先读取当前工作目录后再保存。",
        { status: 409 },
      );
    const project = this.options.collaboration.requireProject(actor, projectId);
    if (project.workspace.revision !== expectedRevision)
      throw new AppError(
        "PROJECT_WORKSPACE_CONFLICT",
        "项目工作目录已更新，请重新读取后再保存。",
        { status: 409 },
      );
    const workspace = await this.prepare(choice, actor);
    const identity = (value: Partial<ProjectWorkspace>) => [
      value.kind,
      value.kind === "local" || value.kind === "ssh" ? value.directory : null,
      value.connectionId ?? null,
      value.ownerId ?? null,
      value.connectionRevision ?? null,
    ];
    if (
      (name === undefined || name === project.name) && JSON.stringify(identity(workspace)) ===
      JSON.stringify(identity(project.workspace))
    )
      return {
        id: project.id,
        name: project.name,
        root: project.root,
        status: project.status,
        workspace: project.workspace,
      };
    const destination = workspace.kind === "local" ? workspace.directory
      : this.options.collaboration.projectRootFactory?.(projectId) ?? project.root;
    const releaseDirectory = this.reserveDirectory(destination, projectId);
    try {
      let result;
      await this.options.replaceRuntime(projectId, async () => {
        if (!project.data_initialized) await this.options.prepareProjectStorage(project);
        if (workspace.kind !== "local") await mkdir(destination, { recursive: true });
        result = this.options.collaboration.updateProjectWorkspace(
          projectId,
          workspace,
          expectedRevision,
          actor,
          name,
        );
      });
      return result;
    } finally {
      releaseDirectory();
    }
  }
}
