import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { load } from "js-yaml";
import semver from "semver";
import { fetchUpdateRelease, readUpdateInstaller, updateChannel } from "./update-release.mjs";

const checkInterval = 6 * 60 * 60 * 1000;

export async function loadWindowsUpdatePublishers(resources) {
  const config = load(await readFile(path.join(resources, "app-update.yml"), "utf8"));
  return [config?.publisherName].flat().filter((name) => typeof name === "string" && name.trim());
}

async function launchUpdateInstaller(installer, directory) {
  // NSIS reads the final unquoted /D= argument as the entire install path.
  const child = spawn(installer, ["/S", "--updated", "--force-run", "/D=" + directory], {
    argv0: '"' + installer + '"',
    windowsVerbatimArguments: true,
    cwd: path.dirname(installer),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  await once(child, "spawn");
  child.unref();
}

export function createDesktopUpdates({
  version, updater, publishers = [], profile, directory, publish,
  findRelease = fetchUpdateRelease, launchInstaller = launchUpdateInstaller,
}) {
  let state = {
    version, channel: updateChannel(version), canInstall: publishers.length > 0,
    status: updater ? "idle" : "disabled",
  };
  let release;
  let installerInfo;
  let downloadedInstaller;
  let activeOperation;
  let lastCheck = 0;
  const attemptFile = path.join(profile, "desktop-update-attempt.json");

  const setState = (status, details = {}) => {
    const publicRelease = release && {
      version: release.version, notes: release.notes, bytes: release.bytes, releaseUrl: release.releaseUrl,
    };
    state = { version, channel: state.channel, canInstall: state.canInstall, status, release: publicRelease, ...details };
    publish(state);
    return state;
  };

  function recordFailure(stage, error) {
    console.error("Desktop update " + stage + ":", error);
    return setState("error", { error: stage });
  }

  function runOperation(status, work, stage) {
    if (activeOperation) return activeOperation;
    activeOperation = Promise.resolve().then(async () => {
      setState(status);
      try { return await work(); }
      catch (error) { return recordFailure(stage, error); }
    }).finally(() => { activeOperation = undefined; });
    return activeOperation;
  }

  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowDowngrade = false;
    updater.allowPrerelease = state.channel === "candidate";
    updater.disableWebInstaller = true;
    updater.disableDifferentialDownload = true;
    // Check and download promises also report failure through their return values.
    updater.on("error", () => {});
    updater.on("download-progress", ({ percent, transferred, total }) => {
      if (state.status === "downloading") setState("downloading", { percent, transferred, total });
    });
  }

  function check() {
    if (!updater || state.status === "installing") return Promise.resolve(state);
    if (activeOperation) return activeOperation;
    return runOperation("checking", async () => {
      lastCheck = Date.now();
      const previousRelease = release;
      release = await findRelease(version);
      if (!release) {
        installerInfo = downloadedInstaller = undefined;
        return setState("current");
      }
      if (downloadedInstaller && release.version === previousRelease?.version) return setState("ready");

      installerInfo = downloadedInstaller = undefined;
      updater.setFeedURL({ provider: "generic", url: release.downloadUrl, channel: "latest" });
      const result = await updater.checkForUpdates();
      if (!result?.isUpdateAvailable) throw new Error("GitHub and the update manifest report different versions.");
      installerInfo = readUpdateInstaller(result.updateInfo, release.version);
      return setState("available");
    }, "check");
  }

  function download() {
    if (activeOperation) return activeOperation;
    if (!installerInfo || !["available", "error"].includes(state.status)) return Promise.resolve(state);
    return runOperation("downloading", async () => {
      const [file] = await updater.downloadUpdate();
      if (!file) throw new Error("Electron did not return an update file.");
      downloadedInstaller = file;
      return setState("ready");
    }, "download");
  }

  async function resume() {
    if (!updater) return;
    try {
      const previous = JSON.parse(await readFile(attemptFile, "utf8"));
      await rm(attemptFile, { force: true });
      if (semver.valid(previous.version) && semver.gt(previous.version, version)) {
        return setState("error", { error: "install" });
      }
    } catch (error) {
      if (error.code !== "ENOENT") console.error("Could not read the prior update attempt:", error);
    }
    return check();
  }

  const start = () => {
    if (!updater) return;
    const initial = setTimeout(() => void resume(), 8_000);
    const periodic = setInterval(() => {
      if (state.status !== "ready" && state.error !== "install" && Date.now() - lastCheck >= checkInterval) void check();
    }, checkInterval);
    initial.unref();
    periodic.unref();
  };

  return {
    snapshot: () => state,
    start,
    check,
    download,
    requestInstall() {
      if (!state.canInstall || !downloadedInstaller || activeOperation ||
          (state.status !== "ready" && state.error !== "save" && state.error !== "install")) return false;
      setState("installing");
      return true;
    },
    cancelInstall() {
      if (state.status === "installing") setState("ready");
    },
    failInstall(stage, error) {
      recordFailure(stage, error);
    },
    async install() {
      if (state.status !== "installing" || !state.canInstall || !downloadedInstaller) return false;
      try {
        const digest = createHash("sha512");
        for await (const chunk of createReadStream(downloadedInstaller)) digest.update(chunk);
        if (digest.digest("base64") !== installerInfo.sha512) {
          downloadedInstaller = undefined;
          recordFailure("verify", new Error("The cached update differs from its release checksum."));
          return false;
        }
        const signatureError = await updater.verifyUpdateCodeSignature(publishers, downloadedInstaller);
        if (signatureError != null) {
          downloadedInstaller = undefined;
          recordFailure("verify", new Error(signatureError));
          return false;
        }
        await writeFile(attemptFile, JSON.stringify({ version: release.version }), "utf8");
        await launchInstaller(downloadedInstaller, directory);
        return true;
      } catch (error) {
        await rm(attemptFile, { force: true }).catch(console.error);
        recordFailure("install", error);
        return false;
      }
    },
  };
}
