import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";

async function canonicalPath(file: string) {
  const parent = path.dirname(file);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await realpath(parent);
  return realpath(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return path.join(directory, path.basename(file));
  });
}

/** SQLite holds these locks until the owning connection is closed or the process exits. */
export async function lockServiceStorage(config: AppConfig) {
  const accountFile = await canonicalPath(config.collaboration.databaseFile);
  const files = await Promise.all([
    canonicalPath(path.join(config.applicationPaths.root, ".service-lock.sqlite")),
    canonicalPath(path.join(config.project.dataRoot, ".service-lock.sqlite")),
    canonicalPath(accountFile + ".service-lock.sqlite"),
  ]);
  const locks = new Map<string, DatabaseSync>();
  const release = () => {
    for (const db of locks.values()) db.close();
    locks.clear();
  };
  try {
    for (const file of files) {
      const key = process.platform === "win32" ? file.toLowerCase() : file;
      if (locks.has(key)) continue;
      const db = new DatabaseSync(file);
      locks.set(key, db);
      // A separate rollback-journal database gives us an OS-backed lock
      // without holding a transaction open in any application database.
      db.exec("PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; BEGIN EXCLUSIVE;");
    }
    return release;
  } catch (cause) {
    release();
    if (cause instanceof Error && "errcode" in cause && (Number(cause.errcode) & 255) === 5) {
      throw new AppError("SERVICE_STATE_IN_USE", "此实例的状态目录或数据库正在被另一 Topolumia 服务使用。", { status: 409, cause });
    }
    throw cause;
  }
}
