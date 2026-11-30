import { fork } from "node:child_process";

const startupTimeoutMs = 60_000;

export function launchLocalService({ root, entry, executable, stateDirectory, onExit }) {
  const args = ["--desktop"];
  if (stateDirectory) args.push("--state-dir", stateDirectory);
  const child = fork(entry, args, {
    execPath: executable,
    cwd: root,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
  });
  let stderr = "";
  let startupError;
  let stopping = false;
  let stopped = false;
  let shutdownError;
  let exitResult;
  const ready = Promise.withResolvers();
  const exited = Promise.withResolvers();

  child.stdout.resume();
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-8_192); });
  const timeout = setTimeout(() => {
    ready.reject(new Error("本机服务启动超时。"));
    // A disconnected parent triggers the backend's orderly shutdown.
    if (child.connected) child.disconnect();
  }, startupTimeoutMs);

  child.on("message", (message) => {
    if (message?.type === "ready") {
      if (stopping) return;
      try {
        const url = new URL(message.url);
        if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
            !url.port || url.username || url.password || url.pathname !== "/" ||
            url.search || url.hash) {
          throw new Error("本机服务返回了无效的监听地址。");
        }
        clearTimeout(timeout);
        ready.resolve(url.origin);
      } catch (error) {
        ready.reject(error);
      }
    }
    if (message?.type === "stopped") stopped = true;
    if (message?.type === "shutdown-error") shutdownError = message.message;
  });
  child.on("error", (error) => { startupError = error; });
  child.once("close", (code, signal) => {
    clearTimeout(timeout);
    exitResult = { code, signal, stderr };
    ready.reject(startupError ?? new Error(stderr.includes("SERVICE_STATE_IN_USE")
      ? "项目数据正由另一个 Topolumia 服务使用。关闭该服务后重试。"
      : "本机 Topolumia 服务已退出。"));
    exited.resolve(exitResult);
    if (!stopping) onExit(exitResult);
  });

  return {
    ready: ready.promise,
    async stop() {
      if (exitResult) return;
      if (!stopping) {
        stopping = true;
        clearTimeout(timeout);
        ready.reject(new Error("桌面应用正在退出。"));
        if (child.connected) child.send({ type: "shutdown" }, (error) => {
          if (error && child.connected) child.disconnect();
        });
      }
      const { code } = await exited.promise;
      if (code !== 0 || !stopped)
        throw new Error(shutdownError ?? "本机服务退出时未确认会话保存。");
    },
  };
}
