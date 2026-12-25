import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { createConnection } from "node:net";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import ssh2 from "ssh2";
import { buildSshForwardArguments, launchSshForward, serviceIsReady } from "../../desktop/ssh-tunnel.mjs";
import { normalizeSshCredentials, normalizeSshTarget } from "../../desktop/ssh-target.mjs";

class FakeChild extends EventEmitter {
  stderr = new PassThrough();
  kills = 0;
  kill() {
    this.kills++;
    setImmediate(() => this.emit("close", 0, null));
  }
}

const configTarget = { kind: "config", alias: "research", remotePort: 55261 };
const directTarget = {
  kind: "direct", host: "lab.example.test", sshPort: 2222, username: "scientist",
  remotePort: 55261, authMethod: "password",
};

test("normalize alias and manual SSH targets without including credentials", () => {
  assert.deepEqual(normalizeSshTarget({ alias: " research ", remotePort: "55261" }), configTarget);
  assert.deepEqual(normalizeSshTarget({ ...directTarget, sshPort: "2200" }), { ...directTarget, sshPort: 2200 });
  assert.deepEqual(normalizeSshTarget({ kind: "direct", host: "lab.example.test", username: "", remotePort: 5510 }), {
    kind: "direct", host: "lab.example.test", sshPort: 22, username: "", remotePort: 5510, authMethod: "agent",
  });
  assert.equal(normalizeSshCredentials({ password: "sensitive" }, directTarget).secret, "sensitive");
  assert.equal(normalizeSshCredentials({ password: "sensitive" }, configTarget).secret, "sensitive");
  assert.equal(normalizeSshCredentials({ password: "ignored" }, { ...directTarget, authMethod: "agent" }), undefined);

  for (const alias of ["", "-V", "lab host", "lab\\host", "lab\nhost", "user@@host", "ssh://lab", "-oBatchMode=no"]) {
    assert.throws(() => normalizeSshTarget({ alias }), Error, alias);
  }
  for (const host of ["", "-oProxyCommand=id", "lab host", "lab/host", "lab\rhost"]) {
    assert.throws(() => normalizeSshTarget({ ...directTarget, host }), Error, host);
  }
  for (const username of ["-oBatchMode=no", "two words", "user@other"]) {
    assert.throws(() => normalizeSshTarget({ ...directTarget, username }), Error, username);
  }
  for (const remotePort of [0, 65536, "1e3", 4.2, true, [22], "22:10"]) {
    assert.throws(() => normalizeSshTarget({ alias: "lab", remotePort }), /服务端口无效/);
  }
  for (const secret of ["line1\nline2", "nul\0value", "x".repeat(4097)]) {
    assert.throws(() => normalizeSshCredentials({ password: secret }, configTarget), /认证信息格式无效/);
  }
});

test("construct SSH arguments for aliases, direct passwords and private keys", () => {
  assert.deepEqual(buildSshForwardArguments(configTarget, 41234), [
    "-N", "-T",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=yes",
    "-o", "ForwardAgent=no",
    "-o", "ControlMaster=no",
    "-o", "ControlPath=none",
    "-o", "ForkAfterAuthentication=no",
    "-L", "127.0.0.1:41234:127.0.0.1:55261",
    "research",
  ]);
  const passwordArgs = buildSshForwardArguments(directTarget, 41235, true);
  assert.ok(passwordArgs.includes("BatchMode=no"));
  assert.ok(passwordArgs.includes("PreferredAuthentications=keyboard-interactive,password"));
  assert.ok(passwordArgs.includes("scientist@lab.example.test"));
  assert.ok(!passwordArgs.join(" ").includes("sensitive"));
  const keyArgs = buildSshForwardArguments({ ...directTarget, authMethod: "private-key", identityFile: "C:\\keys\\lab key" }, 41236);
  assert.ok(keyArgs.includes("C:\\keys\\lab key"));
  assert.ok(keyArgs.includes("IdentitiesOnly=yes"));
});

test("only a Topolumia health response on the forwarded origin indicates readiness", async t => {
  let reply;
  const server = createHttpServer((_req, res) => {
    if (reply === "redirect") res.writeHead(302, { location: "/" });
    res.end(JSON.stringify(reply));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  for (reply of ["redirect", { status: "ok" }, { service: "another-app", status: "ok" }]) {
    assert.equal(await serviceIsReady(url), false);
  }
  reply = { service: "research-workbench-adapter-mvp", status: "ok" };
  assert.equal(await serviceIsReady(url), true);
});

test("OpenSSH owns a single loopback forward and is stopped once without a disconnect notice", async () => {
  const child = new FakeChild();
  let launch;
  const forward = launchSshForward(configTarget, {
    spawnProcess: (executable, args, options) => {
      launch = { executable, args, options };
      return child;
    },
    healthCheck: async () => true,
    onExit: () => assert.fail("Intentional shutdown should not report a lost connection"),
  });
  const origin = await forward.ready;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(launch.executable, process.platform === "win32" ? "ssh.exe" : "ssh");
  assert.equal(launch.options.windowsHide, true);
  assert.equal(launch.options.stdio[0], "ignore");
  assert.equal(launch.args.at(-1), "research");
  assert.equal(launch.args[launch.args.indexOf("-L") + 1], `127.0.0.1:${new URL(origin).port}:127.0.0.1:55261`);
  for (const flag of ["-N", "-T", "BatchMode=yes", "StrictHostKeyChecking=yes", "ExitOnForwardFailure=yes", "ControlPath=none"]) {
    assert.ok(launch.args.includes(flag), flag);
  }
  await Promise.all([forward.stop(), forward.stop()]);
  assert.equal(child.kills, 1);
});

test("cancelling during port allocation never spawns a late SSH client", async () => {
  const forward = launchSshForward(configTarget, { spawnProcess: () => assert.fail("unexpected SSH spawn") });
  await forward.stop();
  await assert.rejects(forward.ready, /已取消/);
});

test("startup timeout stops the owned process", async () => {
  const child = new FakeChild();
  const forward = launchSshForward(configTarget, {
    spawnProcess: () => child, healthCheck: async () => false, startupTimeout: 20,
  });
  await assert.rejects(forward.ready, /未能连接 Topolumia 服务/);
  assert.equal(child.kills, 1);
});

test("an exit after readiness reports one unexpected disconnect", async () => {
  const child = new FakeChild();
  const exits = [];
  const forward = launchSshForward(configTarget, {
    spawnProcess: () => child, healthCheck: async () => true, onExit: result => exits.push(result.code),
  });
  await forward.ready;
  child.emit("close", 255, null);
  await forward.stop();
  assert.deepEqual(exits, [255]);
  assert.equal(child.kills, 0);
});

test("an exit during a health check reports an SSH startup error", async () => {
  for (const [detail, message] of [
    ["Permission denied (publickey).", /SSH 认证失败/],
    ["Host key verification failed.", /尚未信任/],
    ["REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.", /主机密钥已变化/],
  ]) {
    const child = new FakeChild();
    const forward = launchSshForward(configTarget, {
      spawnProcess: () => child,
      healthCheck: async () => {
        child.stderr.write(detail);
        child.emit("close", 255, null);
        return true;
      },
      onExit: () => assert.fail("unexpected disconnect notification"),
    });
    await assert.rejects(forward.ready, message);
  }
});

async function passwordSshFixture(t) {
  const response = createHttpServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "research-workbench-adapter-mvp" }));
  });
  response.listen(0, "127.0.0.1");
  await once(response, "listening");
  const hostKey = ssh2.utils.generateKeyPairSync("ed25519").private;
  const clients = new Set();
  const server = new ssh2.Server({ hostKeys: [hostKey] }, client => {
    clients.add(client);
    client.once("close", () => clients.delete(client));
    client.on("error", () => {});
    client.on("authentication", context => {
      if (context.method === "password" && context.username === "scientist" && context.password === "Fixture-Password-1!") context.accept();
      else context.reject(["password"]);
    });
    client.on("tcpip", (accept, reject, info) => {
      if (info.destIP !== "127.0.0.1" || Number(info.destPort) !== response.address().port) return reject();
      const channel = accept();
      const socket = createConnection(response.address().port, "127.0.0.1");
      socket.on("error", () => channel.destroy());
      channel.on("error", () => socket.destroy());
      socket.pipe(channel).pipe(socket);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    for (const client of clients) client.end();
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => response.close(resolve));
  });
  return {
    sshPort: server.address().port,
    servicePort: response.address().port,
    publicKey: ssh2.utils.parseKey(hostKey).getPublicSSH().toString("base64"),
  };
}

test("Windows OpenSSH accepts a manually entered username and password through a transient askpass helper", { skip: process.platform !== "win32" }, async t => {
  const fixture = await passwordSshFixture(t);
  const home = await mkdtemp(path.join(os.tmpdir(), "topolumia-ssh-home-"));
  const sshDirectory = path.join(home, ".ssh");
  await import("node:fs/promises").then(fs => fs.mkdir(sshDirectory));
  const knownHosts = `[127.0.0.1]:${fixture.sshPort} ssh-ed25519 ${fixture.publicKey}\n`;
  await writeFile(path.join(sshDirectory, "known_hosts"), knownHosts);
  t.after(() => rm(home, { recursive: true, force: true }));
  let sshDiagnostics = "";
  let askpassDirectory;
  const forward = launchSshForward({
    kind: "direct", host: "127.0.0.1", sshPort: fixture.sshPort, username: "scientist",
    remotePort: fixture.servicePort, authMethod: "password",
  }, {
    credentials: { secret: "Fixture-Password-1!" },
    spawnProcess: (executable, args, options) => {
      askpassDirectory = path.dirname(options.env.SSH_ASKPASS);
      assert.equal(execFileSync("cmd.exe", ["/d", "/c", options.env.SSH_ASKPASS], {
        encoding: "utf8", windowsHide: true, env: options.env,
      }).trimEnd(), "Fixture-Password-1!");
      const destination = args.at(-1);
      const child = spawn(executable, [
        ...args.slice(0, -1), "-o", `UserKnownHostsFile=${path.join(sshDirectory, "known_hosts")}`,
        "-o", "GlobalKnownHostsFile=none", destination,
      ], {
      ...options,
      env: { ...options.env, USERPROFILE: home, HOME: home },
      });
      child.stderr.on("data", chunk => { sshDiagnostics += String(chunk); });
      return child;
    },
  });
  t.after(() => forward.stop());
  let origin;
  try { origin = await forward.ready; }
  catch (cause) { throw new Error(`${cause.message}\n${sshDiagnostics}`); }
  const health = await fetch(origin + "/api/health");
  assert.deepEqual(await health.json(), { status: "ok", service: "research-workbench-adapter-mvp" });
  await forward.stop();
  for (let attempt = 0; attempt < 50; attempt++) {
    try { await stat(askpassDirectory); } catch (error) { if (error.code === "ENOENT") break; throw error; }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await assert.rejects(stat(askpassDirectory), { code: "ENOENT" });
});
