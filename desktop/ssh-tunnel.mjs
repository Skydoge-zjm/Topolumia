import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { normalizeSshCredentials, normalizeSshTarget } from "./ssh-target.mjs";

const systemSsh = process.platform === "win32" ? "ssh.exe" : "ssh";

export function buildSshForwardArguments(value, localPort, hasSecret = false) {
  const target = normalizeSshTarget(value);
  const args = [
    "-N", "-T",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
    "-o", `BatchMode=${hasSecret ? "no" : "yes"}`,
    "-o", "StrictHostKeyChecking=yes",
    "-o", "ForwardAgent=no",
    "-o", "ControlMaster=no",
    "-o", "ControlPath=none",
    "-o", "ForkAfterAuthentication=no",
  ];
  if (target.kind === "direct") {
    args.push("-p", String(target.sshPort));
    if (target.authMethod === "password")
      args.push("-o", "PreferredAuthentications=keyboard-interactive,password", "-o", "PubkeyAuthentication=no");
    if (target.authMethod === "private-key") args.push("-o", "PreferredAuthentications=publickey", "-o", "IdentitiesOnly=yes", "-i", target.identityFile);
  }
  args.push("-L", `127.0.0.1:${localPort}:127.0.0.1:${target.remotePort}`);
  const destination = target.kind === "config"
    ? target.alias
    : target.username ? `${target.username}@${target.host}` : target.host;
  args.push(destination);
  return args;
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

function startupError(error, stderr, target, timedOut, hasSecret) {
  if (error?.code === "ENOENT") return "找不到 OpenSSH 客户端，请确认本机已安装 OpenSSH 并加入 PATH。";
  if (/remote host identification has changed/i.test(stderr))
    return "SSH 主机密钥已变化。请与管理员核对指纹后再更新本机 known_hosts。";
  if (/host key verification failed/i.test(stderr))
    return "本机尚未信任该 SSH 主机。请先通过系统 OpenSSH 核对主机指纹。";
  if (/permission denied|no supported authentication methods/i.test(stderr)) {
    if (target.kind === "direct" && target.authMethod === "password" || hasSecret)
      return "SSH 认证失败。请检查用户名、密码或私钥口令，并确认服务器允许所选认证方式。";
    return "SSH 认证失败。请检查 SSH 用户名、私钥或 SSH Agent。";
  }
  if (/could not resolve hostname|name or service not known|getaddrinfo/i.test(stderr)) {
    const host = target.kind === "config" ? target.alias : target.host;
    return `无法解析 SSH 主机“${host}”。请检查主机名或 SSH 配置。`;
  }
  if (/administratively prohibited/i.test(stderr)) return "SSH 服务器未允许转发到该服务端口。请联系管理员。";
  if (timedOut) return `未能连接 Topolumia 服务。请检查服务器上的服务端口 ${target.remotePort} 和 SSH 转发权限。`;
  const detail = stderr.trim().split(/\r?\n/).slice(-2).join(" ") || error?.message;
  return detail ? `SSH 连接失败。${detail}` : "SSH 连接失败，请检查 SSH 设置和网络状态。";
}

async function createAskpassDirectory(secret) {
  void secret;
  if (process.platform !== "win32") throw new Error("交互式 SSH 密码连接当前仅支持 Windows 桌面端。");
  const directory = await mkdtemp(path.join(os.tmpdir(), "topolumia-ssh-askpass-"));
  const script = path.join(directory, "askpass.cmd");
  await writeFile(script,
    '@echo off\r\n@powershell.exe -NoLogo -NoProfile -NonInteractive -Command "[Console]::Out.Write([Environment]::GetEnvironmentVariable(\'TOPOLUMIA_SSH_SECRET\'))"\r\n',
    { mode: 0o700 },
  );
  return { directory, script, close: async () => {} };
}

export function launchSshForward(value, {
  credentials: inputCredentials,
  spawnProcess = spawn,
  healthCheck = serviceIsReady,
  startupTimeout = 20_000,
  onExit,
} = {}) {
  const target = normalizeSshTarget(value);
  const credentials = normalizeSshCredentials(inputCredentials, target);
  let child;
  let stopping = false;
  let connected = false;
  let exited = false;
  let spawnError;
  let stderr = "";
  let shutdown;
  let askpassDirectory;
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
    const env = { ...process.env };
    let askpass;
    if (credentials?.secret) {
      askpass = await createAskpassDirectory(credentials.secret);
      askpassDirectory = askpass.directory;
      env.SSH_ASKPASS = askpass.script;
      env.SSH_ASKPASS_REQUIRE = "force";
      env.DISPLAY = "Topolumia";
      env.TOPOLUMIA_SSH_SECRET = credentials.secret;
    }
    if (stopping) {
      await askpass?.close();
      if (askpassDirectory) await rm(askpassDirectory, { recursive: true, force: true });
      throw new Error("已取消 SSH 连接。");
    }
    try {
      child = spawnProcess(systemSsh, buildSshForwardArguments(target, localPort, Boolean(credentials?.secret)), {
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
        env,
      });
    } catch (error) {
      await askpass?.close();
      if (askpassDirectory) await rm(askpassDirectory, { recursive: true, force: true });
      throw error;
    }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
    child.on("error", error => { spawnError = error; });
    child.once("close", (code, signal) => {
      exited = true;
      closed.resolve();
      if (askpassDirectory) void rm(askpassDirectory, { recursive: true, force: true });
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
    throw new Error(startupError(spawnError, stderr, target, !exited, Boolean(credentials?.secret)));
  }

  const ready = start().catch(async error => {
    await stop();
    throw error;
  });
  return { ready, stop };
}
