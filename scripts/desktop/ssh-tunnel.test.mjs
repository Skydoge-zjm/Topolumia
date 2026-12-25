import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { PassThrough } from "node:stream";
import test from "node:test";
import { launchSshForward, serviceIsReady } from "../../desktop/ssh-tunnel.mjs";
import { normalizeSshTarget } from "../../desktop/ssh-target.mjs";

class FakeChild extends EventEmitter {
  stderr = new PassThrough();
  kills = 0;
  kill() {
    this.kills++;
    setImmediate(() => this.emit("close", 0, null));
  }
}

const profile = { alias: "lab", remotePort: 55261 };

test("accept a single OpenSSH destination and a decimal service port", () => {
  assert.deepEqual(normalizeSshTarget({ alias: " lab ", remotePort: "55261" }), profile);
  assert.equal(normalizeSshTarget({ alias: "scientist@lab.example.test" }).remotePort, 5510);
  for (const alias of ["", "-V", "lab host", "lab\\host", "lab\nhost", "user@@host", "ssh://lab", "-oBatchMode=no"]) {
    assert.throws(() => normalizeSshTarget({ alias }), Error, alias);
  }
  for (const remotePort of [0, 65536, "1e3", 4.2, true, [22], "22:10"]) {
    assert.throws(() => normalizeSshTarget({ alias: "lab", remotePort }), /服务端口无效/);
  }
});

test("only a Topolumia health response on the forwarded origin indicates readiness", async t => {
  let reply;
  const server = createServer((req, res) => {
    assert.equal(req.url, "/api/health");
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
  const forward = launchSshForward(profile, {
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
  assert.equal(launch.args.at(-1), "lab");
  assert.equal(launch.args[launch.args.indexOf("-L") + 1], `127.0.0.1:${new URL(origin).port}:127.0.0.1:55261`);
  for (const flag of ["-N", "-T", "BatchMode=yes", "StrictHostKeyChecking=yes", "ExitOnForwardFailure=yes", "ControlPath=none"]) {
    assert.ok(launch.args.includes(flag), flag);
  }
  await Promise.all([forward.stop(), forward.stop()]);
  assert.equal(child.kills, 1);
});

test("cancelling during port allocation never spawns a late SSH client", async () => {
  const forward = launchSshForward(profile, { spawnProcess: () => assert.fail("unexpected SSH spawn") });
  await forward.stop();
  await assert.rejects(forward.ready, /已取消/);
});

test("startup timeout stops the owned process", async () => {
  const child = new FakeChild();
  const forward = launchSshForward(profile, {
    spawnProcess: () => child, healthCheck: async () => false, startupTimeout: 20,
  });
  await assert.rejects(forward.ready, /未能访问/);
  assert.equal(child.kills, 1);
});

test("an exit after readiness reports one unexpected disconnect", async () => {
  const child = new FakeChild();
  const exits = [];
  const forward = launchSshForward(profile, {
    spawnProcess: () => child, healthCheck: async () => true, onExit: result => exits.push(result.code),
  });
  await forward.ready;
  child.emit("close", 255, null);
  await forward.stop();
  assert.deepEqual(exits, [255]);
  assert.equal(child.kills, 0);
});

test("an exit during a health check reports a startup error, even if the check later succeeds", async () => {
  for (const [detail, message] of [
    ["Permission denied (publickey).", /SSH 认证失败/],
    ["Host key verification failed.", /尚未信任/],
    ["REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.", /主机密钥已变化/],
  ]) {
    const child = new FakeChild();
    const forward = launchSshForward(profile, {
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
