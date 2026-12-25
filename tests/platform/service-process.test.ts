import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.js";
import { startMvpServer } from "../../src/server.js";

const entry = fileURLToPath(new URL("../../src/server.js", import.meta.url));

function nextMessage(child: ChildProcess, expected: string, signal: AbortSignal) {
  return once(child, "message", { signal }).then(([message]) => {
    assert.equal(message?.type, expected);
    return message;
  });
}

test("desktop parent receives its own listener address and can stop and reopen the same service", { timeout: 25_000 }, async (t) => {
  const stateDirectory = await mkdtemp(path.join(os.tmpdir(), "topolumia-service-"));
  const children = new Set<ChildProcess>();
  t.after(async () => {
    for (const child of children) {
      const exited = once(child, "exit");
      if (child.kill()) await exited;
    }
    await rm(stateDirectory, { recursive: true, force: true, maxRetries: 5 });
  });

  async function start() {
    const child = fork(entry, ["--desktop", "--state-dir", stateDirectory], {
      env: { ...process.env, TOPOLUMIA_CONFIG: "", MVP_ALLOW_DEV_IDENTITY: "false" },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    children.add(child);
    child.once("exit", () => children.delete(child));
    const { url } = await nextMessage(child, "ready", t.signal);
    assert.equal(new URL(url).hostname, "127.0.0.1");
    assert.notEqual(new URL(url).port, "0");
    assert.equal((await fetch(url + "/api/health", { signal: t.signal })).status, 200);
    return { child, url };
  }

  async function stop(child: ChildProcess) {
    const stopped = nextMessage(child, "stopped", t.signal);
    const exited = once(child, "exit", { signal: t.signal });
    child.send({ type: "shutdown" });
    await stopped;
    assert.deepEqual(await exited, [0, null]);
  }

  const owner = { username: "desktop-owner", password: "Fixture-Desktop-Password-Only!" };
  const first = await start();
  function authenticate(url: string, action: "bootstrap" | "login") {
    return fetch(url + "/api/auth/" + action, {
      method: "POST",
      signal: t.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(owner),
    });
  }
  const created = await authenticate(first.url, "bootstrap");
  assert.equal(created.status, 201);
  assert.doesNotMatch(created.headers.get("set-cookie") ?? "", /; Secure(?:;|$)/);
  const user = (await created.json()).user;
  const cookie = created.headers.get("set-cookie")!.split(";")[0];
  const location = await (await fetch(first.url + "/api/project-workspaces", {
    headers: { cookie },
    signal: t.signal,
  })).json();
  assert.equal(location.dataDirectory, path.join(stateDirectory, "projects", location.projectId));

  const contender = fork(entry, ["--desktop", "--state-dir", stateDirectory], {
    env: { ...process.env, TOPOLUMIA_CONFIG: "" },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  children.add(contender);
  contender.once("exit", () => children.delete(contender));
  const contenderMessages: unknown[] = [];
  contender.on("message", message => contenderMessages.push(message));
  let stderr = "";
  contender.stderr!.on("data", bytes => { stderr += bytes.toString(); });
  assert.deepEqual(await once(contender, "close", { signal: t.signal }), [1, null]);
  assert.match(stderr, /SERVICE_STATE_IN_USE/);
  assert.deepEqual(contenderMessages, []);
  assert.equal((await fetch(first.url + "/api/health", { signal: t.signal })).status, 200);
  await stop(first.child);

  const second = await start();
  const login = await authenticate(second.url, "login");
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.id, user.id);
  const exited = once(second.child, "exit", { signal: t.signal });
  assert.equal(second.child.kill("SIGKILL"), true);
  await exited;
  const third = await start();
  await stop(third.child);
});

test("regression servers ignore storage paths from a resolved configuration", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "topolumia-regression-state-"));
  const configured = path.join(root, "configured");
  const fixture = path.join(root, "fixture");
  const savedConfig = await loadConfig({ sourceRefresh: { enabled: false } }, configured, { useUserConfig: false });
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const storage of [{ collaborationFile: path.join(fixture, "accounts.sqlite") }, { stateDirectory: fixture }]) {
    const app = await startMvpServer({ port: 0, config: savedConfig, ...storage });
    try {
      for (const dir of [app.config.applicationPaths.root, app.config.project.dataRoot, app.config.agentSessions.runnerRoot, app.config.project.root]) {
        assert.ok(path.relative(fixture, dir) === "" || !path.relative(fixture, dir).startsWith(".."));
      }
      await assert.rejects(access(configured), { code: "ENOENT" });
    } finally {
      await app.close();
    }
  }
});

test("closing the service stops the Agent that an in-flight request is awaiting", { timeout: 15_000 }, async t => {
  const stateDirectory = await mkdtemp(path.join(os.tmpdir(), "topolumia-service-agent-close-"));
  const app = await startMvpServer({ port: 0, stateDirectory, testMode: true, config: { sourceRefresh: { enabled: false } } });
  const entered = Promise.withResolvers<void>();
  const nativeStartup = Promise.withResolvers<never>();
  t.after(async () => {
    await app.close();
    await rm(stateDirectory, { recursive: true, force: true, maxRetries: 5 });
  });
  let closed = 0;
  app.agentProfileRegistry.createAdapter = async () => ({
    profile: { provider: "fixture" },
    async start() {
      entered.resolve();
      return nativeStartup.promise;
    },
    async close() {
      closed++;
      nativeStartup.reject(new Error("fixture process stopped"));
    },
  });
  const request = fetch(app.url + "/api/agent-sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ profileId: "fixture" }),
    signal: t.signal,
  });
  const requestEnded = request.catch(() => null);
  await Promise.race([
    entered.promise,
    request.then(response => { throw new Error("Agent did not enter native startup: " + response.status); }),
  ]);
  await app.close();
  await requestEnded;
  assert.ok(closed > 0);
});

test("a shutdown save failure is returned and releases service ownership", async t => {
  const stateDirectory = await mkdtemp(path.join(os.tmpdir(), "topolumia-service-save-failure-"));
  t.after(() => rm(stateDirectory, { recursive: true, force: true, maxRetries: 5 }));
  const options = { port: 0, stateDirectory, testMode: true, config: { sourceRefresh: { enabled: false } } };
  const app = await startMvpServer(options);
  try {
    app.agentProfileRegistry.createAdapter = async () => ({
      profile: { provider: "fixture" },
      async start() { return { nativeSessionId: "fixture", capabilities: {} }; },
      async close() {},
    });
    const gateway = app.agentSessionGateway;
    await gateway.create({ profileId: "fixture" });
    gateway.historyStore!.upsert = async () => { throw new Error("fixture save failed"); };
    await assert.rejects(app.close(), /Topolumia 服务关闭失败/);
  } finally {
    await app.close().catch(() => {});
  }
  const reopened = await startMvpServer(options);
  await reopened.close();
});
