import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openServiceTarget, parseServiceOrigin, partitionForTarget, serviceTarget } from "../../desktop/service-target.mjs";

test("service origins accept HTTPS and local-only HTTP", () => {
  assert.equal(parseServiceOrigin("  https://research.example.test/  "), "https://research.example.test");
  assert.equal(parseServiceOrigin("http://localhost:5510"), "http://localhost:5510");
  assert.equal(parseServiceOrigin("http://127.9.8.7:5510/"), "http://127.9.8.7:5510");
  assert.equal(parseServiceOrigin("http://[::1]:5510"), "http://[::1]:5510");
});

test("service origins reject remote HTTP and URLs that widen origin trust", () => {
  for (const value of [
    "http://research.example.test",
    "ftp://research.example.test",
    "https://user:password@research.example.test",
    "https://research.example.test/base",
    "https://research.example.test/?redirect=elsewhere",
    "https://research.example.test/#/login",
  ]) {
    assert.throws(() => parseServiceOrigin(value), Error, value);
  }
});

test("persist a validated target without SSH secrets, transient ports or caller-selected identity", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "topolumia-service-target-"));
  const file = path.join(directory, "profile", "service-target.json");
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = openServiceTarget(file);
  assert.deepEqual(store.current(), { mode: "local" });
  await store.save({ mode: "remote", serverOrigin: "https://research.example.test/" });
  assert.deepEqual(openServiceTarget(file).current(), { mode: "remote", serverOrigin: "https://research.example.test" });
  await store.save({ mode: "ssh", ssh: { kind: "config", alias: "lab", remotePort: "55261", localPort: 3333, password: "ignored", id: "default" } });
  const expected = { mode: "ssh", ssh: { kind: "config", alias: "lab", remotePort: 55261 } };
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), expected);
  assert.deepEqual(openServiceTarget(file).current(), expected);
  await store.save({ mode: "local" });
  assert.deepEqual(openServiceTarget(file).current(), { mode: "local" });
  const manual = { mode: "ssh", ssh: { kind: "direct", host: "lab.example.test", sshPort: 2222, username: "scientist", remotePort: 55261, authMethod: "password", password: "never saved" } };
  await store.save(manual);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {
    mode: "ssh",
    ssh: { kind: "direct", host: "lab.example.test", sshPort: 2222, username: "scientist", remotePort: 55261, authMethod: "password" },
  });
  assert.equal(partitionForTarget(serviceTarget(manual)), partitionForTarget(serviceTarget({ ...manual, ssh: { ...manual.ssh, authMethod: "agent", password: undefined } })));
  await store.save({ mode: "ssh", ssh: { kind: "direct", host: "lab.example.test", sshPort: 2222, username: "scientist", remotePort: 55261, authMethod: "private-key", identityFile: "C:\\Keys\\lab" } });
  assert.equal(openServiceTarget(file).current().ssh.authMethod, "private-key");
  assert.equal(openServiceTarget(file).current().ssh.identityFile, "C:\\Keys\\lab");
  for (const invalid of [{ mode: "remote", serverOrigin: "http://remote.example.test" }, { mode: "ssh", ssh: { alias: "-bad" } }]) {
    await writeFile(file, JSON.stringify(invalid));
    assert.deepEqual(openServiceTarget(file).current(), { mode: "local" });
  }
});

test("SSH partition follows the logical endpoint across restarts and is isolated from other services", () => {
  const key = (alias, remotePort, localPort) => partitionForTarget(serviceTarget({ mode: "ssh", ssh: { kind: "config", alias, remotePort, localPort } }));
  assert.equal(key("lab", 5510, 12345), key("lab", 5510, 12346));
  const direct = (authMethod, identityFile) => partitionForTarget(serviceTarget({ mode: "ssh", ssh: { kind: "direct", host: "Lab.example.test", sshPort: 22, username: "scientist", remotePort: 5510, authMethod, ...(identityFile ? { identityFile } : {}) } }));
  assert.equal(direct("agent"), direct("password"));
  assert.equal(direct("private-key", "C:\\Keys\\first"), direct("private-key", "C:\\Keys\\second"));
  assert.equal(new Set([
    key("lab", 5510), key("lab", 5511), key("other", 5510), key("A@lab", 5510), key("a@lab", 5510), direct("agent"),
    partitionForTarget({ mode: "local" }), partitionForTarget({ mode: "remote", serverOrigin: "http://127.0.0.1:5510" }),
  ]).size, 7);
});
