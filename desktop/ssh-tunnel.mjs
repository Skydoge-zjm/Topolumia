import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { normalizeSshTarget } from "./ssh-target.mjs";

const systemSsh = process.platform === "win32" ? "ssh.exe" : "ssh";

export function buildSshForwardArguments({ alias, remotePort, localPort }) {
  return [
    "-N", "-T",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=yes",
    "-o", "ForwardAgent=no",
    // Keep ownership of the forward even if the user normally multiplexes SSH sessions.
    "-o", "ControlMaster=no",
    "-o", "ControlPath=none",
    "-o", "ForkAfterAuthentication=no",
    "-L", `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`,
    alias,
  ];
}

async function reserveLocalPort() {
  const server = createServer(socket => socket.destroy());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

export async function serviceIsReady(origin) {
  try {
    const response = await fetch(origin + "/api/health", {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(1500),
    });
    const health = await response.json();
    return response.ok && health?.status === "ok" && health.service === "research-workbench-adapter-mvp";
  } catch {
    return false;
  }
}

function startupError(error, stderr, target, timedOut) {
  if (error?.code === "ENOENT") return "找不到 OpenSSH 客户端，请确认本机已安装 OpenSSH 并加入 PATH。";
  if (/remote host identification has changed/i.test(stderr))
    return "SSH 主机密钥已变化。请与管理员核对指纹后再更新本机 known_hosts。";
  if (/host key verification failed/i.test(stderr))
    return "本机尚未信任该 SSH 主机。请先通过系统 OpenSSH 核对主机指纹。";
  if (/permission denied|no supported authentication methods/i.test(stderr))
    return "SSH 认证失败。请确认本机密钥或 SSH Agent 可用于免交互登录。";
  if (/could not resolve hostname|name or service not known|getaddrinfo/i.test(stderr))
    return `无法解析 SSH 主机“${target.alias}”。请检查主机名或本机 SSH 配置。`;
  if (/administratively prohibited/i.test(stderr)) return "SSH 服务器未允许转发到该服务端口。请联系管理员。";
  if (timedOut) return `未能访问 ${target.alias} 上的 Topolumia 服务。请检查服务端口 ${target.remotePort} 和 SSH 转发权限。`;
  const detail = stderr.trim().split(/\r?\n/).slice(-2).join(" ") || error?.message;
  return detail ? `SSH 连接失败。${detail}` : "SSH 连接失败，请检查本机 OpenSSH 和网络状态。";
}

// Expose the same lifetime as the local service: the owner can stop it even during startup.
export function launchSshForward(value, {
  spawnProcess = spawn, healthCheck = serviceIsReady, startupTimeout = 20_000, onExit,
} = {}) {
  const target = normalizeSshTarget(value);
  let child;
  let stopping = false;
  let connected = false;
  let exited = false;
  let spawnError;
  let stderr = "";
  let shutdown;
  const closed = Promise.withResolvers();

  async function terminate() {
    if (!child || exited) return;
    child.kill();
    await Promise.race([closed.promise, delay(3000, undefined, { ref: false })]);
    if (!exited) {
      child.kill("SIGKILL");
      await closed.promise;
    }
  }

  function stop() {
    stopping = true;
    return shutdown ??= terminate();
  }

  async function start() {
    const localPort = await reserveLocalPort();
    if (stopping) throw new Error("已取消 SSH 连接。");
    const origin = `http://127.0.0.1:${localPort}`;
    child = spawnProcess(systemSsh, buildSshForwardArguments({ ...target, localPort }), {
      windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
    child.on("error", error => { spawnError = error; });
    child.once("close", (code, signal) => {
      exited = true;
      closed.resolve();
      if (connected && !stopping) onExit?.({ code, signal, stderr });
    });

    const deadline = Date.now() + startupTimeout;
    while (!exited && !stopping && Date.now() < deadline) {
      const healthy = await Promise.race([healthCheck(origin), closed.promise]);
      if (exited || stopping || spawnError) break;
      if (healthy) {
        connected = true;
        return origin;
      }
      await Promise.race([delay(Math.min(200, Math.max(0, deadline - Date.now()))), closed.promise]);
    }
    if (stopping) throw new Error("已取消 SSH 连接。");
    throw new Error(startupError(spawnError, stderr, target, !exited));
  }

  const ready = start().catch(async error => {
    await stop();
    throw error;
  });
  return { ready, stop };
}
