import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { normalizeSshTarget } from "./ssh-target.mjs";

function isLoopback(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || host === "::1" || (isIP(host) === 4 && host.startsWith("127."));
}

export function parseServiceOrigin(value) {
  if (typeof value !== "string" || !value.trim()) throw new Error("请输入 Topolumia 服务地址。");
  const url = URL.parse(value.trim());
  if (!url) throw new Error("服务地址格式无效。");
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("请只填写服务地址，不要加入账号、路径、查询参数或片段。");
  if (url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname))) return url.origin;
  throw new Error("远程服务必须使用 HTTPS。本机 HTTP 仅允许 localhost 或回环 IP。");
}

export function serviceTarget(value) {
  switch (value?.mode) {
    case "local": return { mode: "local" };
    case "remote": return { mode: "remote", serverOrigin: parseServiceOrigin(value.serverOrigin) };
    case "ssh": return { mode: "ssh", ssh: normalizeSshTarget(value.ssh) };
    default: throw new Error("服务连接方式无效。");
  }
}

// SSH's ephemeral loopback origin is only a transport address, never a user profile.
export function partitionForTarget(target) {
  if (target.mode === "local") return "default";
  const key = target.mode === "ssh" ? `ssh:${target.ssh.alias}:${target.ssh.remotePort}` : target.serverOrigin;
  return "persist:topolumia-remote-" + createHash("sha256").update(key).digest("hex").slice(0, 32);
}

export function openServiceTarget(file) {
  let current = { mode: "local" };
  try {
    current = serviceTarget(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Could not load the desktop connection profile:", error.message);
  }

  let pending = Promise.resolve();
  return {
    current: () => structuredClone(current),
    save(value) {
      const target = serviceTarget(value);
      pending = pending.catch(() => {}).then(async () => {
        if (partitionForTarget(target) === partitionForTarget(current)) return;
        await mkdir(path.dirname(file), { recursive: true });
        const temporary = file + ".tmp";
        try {
          await writeFile(temporary, JSON.stringify(target), { mode: 0o600 });
          await rename(temporary, file);
          current = target;
        } finally {
          await rm(temporary, { force: true }).catch(() => {});
        }
      });
      return pending;
    },
    flush: () => pending,
  };
}
