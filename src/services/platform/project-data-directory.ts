import {
  lstat,
  mkdir,
  readFile,
  writeFile,
  rename,
  cp,
  rm,
  readdir,
  access,
} from "node:fs/promises";
import { constants, createReadStream } from "node:fs";
import { backup, DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { AppError } from "../../lib/errors.js";
import { projectIdSchema } from "../../domain/projects/workspace.js";
import type { StoredAsset } from "../../domain/research/types.js";
import { assetStorageFile } from "../research/assets/asset-storage.js";
import { ProjectDataStore, projectDataPaths } from "./project-data-store.js";

const manifestSchema = z.strictObject({
  schemaVersion: z.literal("topolumia-project.v1"),
  id: projectIdSchema,
  name: z.string().min(1).max(160),
});
export type ProjectManifest = z.infer<typeof manifestSchema>;
type Project = { id: string; name: string; dataDirectory: string };
const missing = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  ["ENOENT", "ENOTDIR"].includes(String(error.code));
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';

export async function readProjectManifest(
  dataDirectory: string,
): Promise<ProjectManifest | null> {
  const paths = projectDataPaths(dataDirectory);
  const directory = await lstat(paths.directory).catch((error) => {
    if (missing(error)) return null;
    throw new AppError(
      "PROJECT_DATA_UNAVAILABLE",
      "项目数据目录不可访问，请检查目录位置和权限。",
      { status: 409, cause: error },
    );
  });
  if (!directory) return null;
  try {
    if (!directory.isDirectory() || directory.isSymbolicLink())
      throw new Error("Invalid project data directory");
    const info = await lstat(paths.manifest);
    const database = await lstat(paths.database);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.size > 16384 ||
      !database.isFile() ||
      database.isSymbolicLink()
    )
      throw new Error("Incomplete project data");
    return manifestSchema.parse(
      JSON.parse(await readFile(paths.manifest, "utf8")),
    );
  } catch (cause) {
    throw new AppError(
      "PROJECT_DATA_INVALID",
      "项目数据不完整或不可用，原内容不会被覆盖。",
      { status: 422, cause },
    );
  }
}

/** Copy database files through SQLite backup so committed WAL contents travel with the project. */
async function copyData(source: string, destination: string, { optional = false } = {}) {
  const info = await lstat(source).catch((error) => {
    if (optional && missing(error)) return null;
    throw error;
  });
  if (!info) return;
  if (info.isSymbolicLink())
    throw new AppError(
      "PROJECT_DATA_LINK_INVALID",
      "项目数据中包含符号链接，请先整理为完整的普通文件。",
      { status: 422 },
    );
  if (info.isDirectory()) {
    await mkdir(destination, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(source)) {
      if (/(?:-wal|-shm)$/.test(entry)) continue;
      await copyData(path.join(source, entry), path.join(destination, entry));
    }
  } else if (info.isFile() && /\.(?:sqlite|db)$/.test(source)) {
    await mkdir(path.dirname(destination), { recursive: true });
    const database = new DatabaseSync(source, { readOnly: true });
    try {
      await backup(database, destination);
      const copy = new DatabaseSync(destination, { readOnly: true });
      try {
        if (copy.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
          throw new Error("Project database copy failed its integrity check");
      } finally {
        copy.close();
      }
    } finally {
      database.close();
    }
  } else if (info.isFile()) {
    await cp(source, destination, { errorOnExist: true, force: false });
  } else
    throw new AppError(
      "PROJECT_DATA_INVALID",
      "项目数据包含无法备份的文件类型。",
      { status: 422 },
    );
}

async function verifyBoundAssets(db: DatabaseSync, projectId: string, root: string) {
  const tables = new Set(db.prepare(`
    SELECT name FROM sqlite_master WHERE type='table'
  `).all().map(row => row.name));
  const references = new Map<string, string>();
  const rememberReference = (assetId: unknown, location: string) => {
    if (typeof assetId === "string" && assetId && !references.has(assetId))
      references.set(assetId, location);
  };
  if (tables.has("research_content_blocks")) {
    const representations = db.prepare(`
      SELECT block.id, json_extract(block.body,'$.title') AS title,
        json_extract(ref.value,'$.assetId') AS assetId
      FROM research_content_blocks AS block, json_each(block.body,'$.representations') AS ref
      WHERE block.project_id=? AND json_extract(ref.value,'$.kind')='asset'
    `);
    for (const { assetId, id, title } of representations.iterate(projectId)) {
      rememberReference(assetId, `内容块「${title || id}」`);
    }
  }
  const sourceOwners = [
    { table: "research_content_blocks", label: "内容块", titlePath: "$.title" },
    { table: "research_nodes", label: "节点", titlePath: "$.core.nodeName" },
    { table: "research_groups", label: "节点组", titlePath: "$.core.nodeName" },
  ] as const;
  for (const { table, label, titlePath } of sourceOwners) {
    if (!tables.has(table)) continue;
    const sources = db.prepare(`
      SELECT owner.id, json_extract(owner.body,?) AS title,
        json_extract(ref.value,'$.assetId') AS assetId
      FROM ${quote(table)} AS owner, json_each(owner.body,'$.sourceRefs') AS ref
      WHERE owner.project_id=? AND json_type(ref.value,'$.assetId')='text'
    `);
    for (const { assetId, id, title } of sources.iterate(titlePath, projectId)) {
      rememberReference(assetId, `${label}「${title || id}」`);
    }
  }
  if (tables.has("research_candidates")) {
    const candidateReferences = db.prepare(`
      SELECT candidate.id, ref.value AS assetId
      FROM research_candidates AS candidate, json_each(candidate.body,'$.assetIds') AS ref
      WHERE candidate.project_id=? AND ref.type='text'
    `);
    for (const { assetId, id } of candidateReferences.iterate(projectId)) {
      rememberReference(assetId, `候选「${id}」`);
    }
  }

  const hasAssets = tables.has("research_assets");
  const findAsset = hasAssets && db.prepare("SELECT body FROM research_assets WHERE project_id=? AND id=?");
  const checkFile = async (asset: StoredAsset) => {
    try {
      const file = assetStorageFile(root, asset.storageKey);
      const info = await lstat(file);
      if (!info.isFile() || info.size !== asset.sizeBytes) throw new Error("Incomplete asset");
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(file)) digest.update(chunk);
      if ("sha256:" + digest.digest("hex") !== asset.checksum) throw new Error("Asset checksum differs");
    } catch (cause) {
      const reason = missing(cause) ? "缺少附件" : "附件不可读取或内容不完整";
      throw new AppError(
        "PROJECT_DATA_ASSET_INVALID",
        `旧项目副本${reason}：${asset.originalName}。请补齐原件后重试。`,
        { status: 422, cause },
      );
    }
  };
  for (const [assetId, reference] of references) {
    const row = findAsset && findAsset.get(projectId, assetId);
    if (!row)
      throw new AppError(
        "PROJECT_DATA_ASSET_INVALID",
        `旧项目副本缺少附件记录 ${assetId}，由${reference}引用。请使用完整副本重试。`,
        { status: 422 },
      );
    await checkFile(JSON.parse(String(row.body)) as StoredAsset);
  }
  if (!hasAssets) return;
  const boundAssets = db.prepare(`
    SELECT id,body FROM research_assets WHERE project_id=?
    AND json_extract(body,'$.bindingState') IN ('pinned','attached','retained')
  `);
  for (const { id, body } of boundAssets.iterate(projectId)) {
    if (!references.has(String(id))) await checkFile(JSON.parse(String(body)) as StoredAsset);
  }
}

async function publishDirectory(
  project: Project,
  populate: (directory: string) => Promise<void>,
) {
  const target = project.dataDirectory;
  const parent = path.dirname(target);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  await access(parent, constants.W_OK);
  const staging = path.join(parent, ".prepare-" + randomUUID());
  await mkdir(staging, { mode: 0o700 });
  try {
    await writeFile(path.join(staging, ".gitignore"), "*\n", {
      flag: "wx",
      mode: 0o600,
    });
    await populate(staging);
    const db = new ProjectDataStore(
      path.join(staging, "research.sqlite"),
      project.id,
      { create: true },
    );
    try {
      const result = db.db.prepare("PRAGMA integrity_check").get();
      if (result?.integrity_check !== "ok")
        throw new Error("Project database integrity check failed");
      await verifyBoundAssets(db.db, project.id, projectDataPaths(staging).assets);
    } finally {
      db.close();
    }
    await writeFile(
      path.join(staging, "project.json"),
      JSON.stringify(
        {
          schemaVersion: "topolumia-project.v1",
          id: project.id,
          name: project.name,
        } satisfies ProjectManifest,
        null,
        2,
      ) + "\n",
      { flag: "wx", mode: 0o600 },
    );
    // An existing directory is never replaced, including a concurrently created project.
    if (
      await lstat(target).catch((error) => {
        if (missing(error)) return null;
        throw error;
      })
    )
      throw new AppError(
        "PROJECT_DATA_EXISTS",
        "目标目录已有项目数据，原内容不会被覆盖。",
        { status: 409 },
      );
    await rename(staging, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function initializeProjectData(
  project: Project,
  seed?: (directory: string) => Promise<void>,
) {
  const existing = await readProjectManifest(project.dataDirectory);
  if (existing) {
    if (existing.id !== project.id)
      throw new AppError(
        "PROJECT_DATA_MISMATCH",
        "该目录属于另一个 Topolumia 项目。",
        { status: 409 },
      );
    const checked = new ProjectDataStore(
      projectDataPaths(project.dataDirectory).database,
      project.id,
    );
    checked.close();
    return;
  }
  await publishDirectory(project, seed ?? (async () => {}));
}

/** One complete preserved copy changes storage ownership; original application data stays intact. */
export async function preserveProjectData(
  project: { id: string; root: string },
  directory: string,
  accountDb: DatabaseSync,
  settingsFile: string,
  historyDirectory: string,
) {
  const database = new DatabaseSync(path.join(directory, "research.sqlite"));
  try {
    database.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    database.exec(
      "CREATE TABLE project_snapshots(project_id TEXT PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0,state_json TEXT NOT NULL,state_hash TEXT,updated_at TEXT NOT NULL)",
    );
    const tables = accountDb
      .prepare(
        "SELECT name,sql FROM sqlite_master WHERE type='table' AND (name LIKE 'research_%' OR name LIKE 'record_%' OR name IN ('project_snapshots','project_record_sources')) AND name NOT LIKE 'sqlite_%'",
      )
      .all();
    database.exec("BEGIN IMMEDIATE");
    try {
      for (const table of tables) {
        const name = String(table.name);
        const columns = accountDb
          .prepare(`PRAGMA table_info(${quote(name)})`)
          .all()
          .map((column) => String(column.name));
        const partition = columns.includes("project_id")
          ? "project_id"
          : columns.includes("project")
            ? "project"
            : null;
        if (!partition) throw new Error("Unscoped scientific table: " + name);
        if (name !== "project_snapshots") database.exec(String(table.sql));
        const rows = accountDb.prepare(
          `SELECT * FROM ${quote(name)} WHERE ${quote(partition)}=?`,
        );
        const insert = database.prepare(
          `INSERT INTO ${quote(name)}(${columns.map(quote).join(",")}) VALUES(${columns.map(() => "?").join(",")})`,
        );
        let count = 0;
        for (const row of rows.iterate(project.id)) {
          insert.run(...columns.map((column) => row[column]));
          count++;
        }
        if (
          Number(
            database
              .prepare(`SELECT count(*) AS count FROM ${quote(name)}`)
              .get()?.count,
          ) !== count
        )
          throw new Error("Incomplete project copy: " + name);
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    database.close();
  }
  for (const name of [
    "research-assets",
    "agent-config",
    "ssh-projects",
    "curator",
    "agent-skills",
  ])
    await copyData(
      path.join(path.dirname(settingsFile), name),
      path.join(directory, name),
      { optional: true },
    );
  await copyData(settingsFile, path.join(directory, "settings.json"), { optional: true });
  await copyData(historyDirectory, path.join(directory, "agent-sessions"), { optional: true });
  await copyData(
    path.join(project.root, ".topolumia-transfer"),
    path.join(directory, "transfers"),
    { optional: true },
  );
}

export async function adoptProjectData(
  project: Project,
  source: string,
) {
  const original = await readProjectManifest(source);
  if (!original || original.id !== project.id)
    throw new AppError(
      "PROJECT_DATA_UNAVAILABLE",
      "找不到与项目 ID 匹配的原始项目数据。",
      { status: 409 },
    );
  await initializeProjectData(project, async (directory) => {
    const databaseFile = path.join(directory, "research.sqlite");
    await copyData(projectDataPaths(source).database, databaseFile);
    const copied = new DatabaseSync(databaseFile, { readOnly: true });
    try {
      const identities = copied.prepare("SELECT id FROM project_identity").all();
      if (identities.length !== 1 || identities[0].id !== project.id)
        throw new AppError("PROJECT_DATA_MISMATCH", "原始科研库的身份与项目 ID 不一致。", { status: 409 });
    } finally {
      copied.close();
    }
    for (const name of await readdir(source)) {
      if (["project.json", "research.sqlite", ".gitignore"].includes(name) || /(?:-wal|-shm)$/.test(name))
        continue;
      await copyData(path.join(source, name), path.join(directory, name));
    }
  });
}
