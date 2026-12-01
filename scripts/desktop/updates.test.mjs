import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDesktopUpdates, loadWindowsUpdatePublishers } from "../../desktop/updates.mjs";
import { readUpdateInstaller, selectUpdateRelease, updateInstallerName } from "../../desktop/update-release.mjs";

const fileContents = "test update";
const sha512 = createHash("sha512").update(fileContents).digest("base64");

function githubRelease(version, options = {}) {
  return {
    tag_name: "v" + version,
    draft: false,
    prerelease: version.includes("-"),
    assets: [{ name: updateInstallerName(version), size: 42 }, { name: "latest.yml" }],
    ...options,
  };
}

test("release selection follows version order, publication and channel", () => {
  const releases = [
    githubRelease("0.1.2-rc.9", { draft: true }),
    githubRelease("0.1.1-rc.2"),
    githubRelease("0.1.1-rc.10"),
    githubRelease("0.1.2", { assets: [{ name: "latest.yml" }] }),
    githubRelease("0.1.0"),
    githubRelease("0.2.0-beta.1"),
  ];
  assert.equal(selectUpdateRelease(releases, "0.1.0-rc.1").version, "0.1.1-rc.10");
  assert.equal(selectUpdateRelease(releases, "0.1.0"), undefined);
  assert.equal(selectUpdateRelease(releases, "0.2.0-rc.1"), undefined);
  releases.push(githubRelease("0.1.1"));
  assert.equal(selectUpdateRelease(releases, "0.1.1-rc.10").version, "0.1.1");
  assert.equal(selectUpdateRelease(releases, "0.1.0").version, "0.1.1");
});

test("update manifest must name a single version-matched NSIS core with a checksum", () => {
  const version = "0.1.0-rc.2";
  const file = { url: updateInstallerName(version), sha512 };
  assert.equal(readUpdateInstaller({ version, files: [file] }, version), file);
  assert.throws(() => readUpdateInstaller({ version, files: [{ ...file, url: "https://example.test/setup.exe" }] }, version));
  assert.throws(() => readUpdateInstaller({ version, files: [file] }, "0.1.0"));
  assert.throws(() => readUpdateInstaller({ version, files: [{ ...file, sha512: "" }] }, version));
});

async function fixture(t, publishers = ["Test publisher"]) {
  const profile = await mkdtemp(path.join(os.tmpdir(), "topolumia-update-test-"));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const downloaded = path.join(profile, "test-core.exe");
  await writeFile(downloaded, fileContents);
  const version = "0.1.0-rc.1";
  const release = selectUpdateRelease([githubRelease("0.1.0-rc.2")], version);
  const updater = new EventEmitter();
  updater.setFeedURL = t.mock.fn();
  updater.checkForUpdates = t.mock.fn(async () => ({
    isUpdateAvailable: true,
    updateInfo: { version: release.version, files: [{ url: updateInstallerName(release.version), sha512 }] },
  }));
  updater.downloadUpdate = t.mock.fn(async () => {
    updater.emit("download-progress", { percent: 75, transferred: 75, total: 100 });
    return [downloaded];
  });
  updater.verifyUpdateCodeSignature = t.mock.fn(async () => null);
  const launchInstaller = t.mock.fn();
  const publish = t.mock.fn();
  const findRelease = t.mock.fn(async () => release);
  const updates = createDesktopUpdates({
    version, updater, publishers, profile, directory: profile, publish, findRelease, launchInstaller,
  });
  return { updates, updater, launchInstaller, publish, release, profile, downloaded };
}

test("checks in parallel share an operation, download is explicit, and cancel keeps the verified update", async (t) => {
  const { updates, updater, launchInstaller, publish, release, profile } = await fixture(t);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updates.check(), updates.check());
  assert.equal((await updates.check()).status, "available");
  assert.equal(updater.checkForUpdates.mock.callCount(), 1);
  assert.equal(updater.downloadUpdate.mock.callCount(), 0);
  assert.equal((await updates.download()).status, "ready");
  assert.ok(publish.mock.calls.some(({ arguments: [state] }) => state.percent === 75));
  assert.equal(updates.requestInstall(), true);
  updates.cancelInstall();
  assert.equal(updates.snapshot().status, "ready");
  assert.equal(await updates.install(), false);
  assert.equal(launchInstaller.mock.callCount(), 0);
  assert.equal(updates.requestInstall(), true);
  updates.failInstall("save", "fixture failure");
  assert.equal(launchInstaller.mock.callCount(), 0);
  assert.equal(updates.requestInstall(), true);
  assert.equal(await updates.install(), true);
  assert.equal(updater.verifyUpdateCodeSignature.mock.callCount(), 1);
  assert.equal(launchInstaller.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(await readFile(path.join(profile, "desktop-update-attempt.json"), "utf8")), { version: release.version });
});

test("unsigned builds can download but only trusted publishers can install", async (t) => {
  const { updates, launchInstaller, profile } = await fixture(t, []);
  await writeFile(path.join(profile, "app-update.yml"), "provider: github\n");
  assert.deepEqual(await loadWindowsUpdatePublishers(profile), []);
  await updates.check();
  assert.equal((await updates.download()).status, "ready");
  assert.equal(updates.requestInstall(), false);
  assert.equal(launchInstaller.mock.callCount(), 0);
});

test("cached bytes and publisher are checked before handing off to NSIS", async (t) => {
  const { updates, updater, launchInstaller, downloaded } = await fixture(t);
  await updates.check();
  await updates.download();
  await writeFile(downloaded, "replaced update");
  assert.equal(updates.requestInstall(), true);
  assert.equal(await updates.install(), false);
  assert.equal(updates.snapshot().error, "verify");
  assert.equal(launchInstaller.mock.callCount(), 0);
  await writeFile(downloaded, fileContents);
  await updates.check();
  await updates.download();
  updater.verifyUpdateCodeSignature = async () => "Publisher mismatch";
  assert.equal(updates.requestInstall(), true);
  assert.equal(await updates.install(), false);
  assert.equal(updates.snapshot().error, "verify");
  assert.equal(launchInstaller.mock.callCount(), 0);
});
