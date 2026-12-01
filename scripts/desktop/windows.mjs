import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { buildBootstrapper, buildUninstallUi, writeUninstallFileList } from "./bootstrapper.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(root, "artifacts", "desktop");
const icon = path.join(output, "icon.png");
const logo = path.join(root, "frontend", "public", "favicon.svg");
const [command, ...args] = process.argv.slice(2);

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Build and launch the desktop app on Windows x64.");
}

const nodeVersion = (await readFile(path.join(root, ".node-version"), "utf8")).trim();
if (command === "package" && process.versions.node !== nodeVersion) {
  throw new Error(`Packaging requires Node.js ${nodeVersion} from .node-version.`);
}

await mkdir(output, { recursive: true });
await sharp(logo, { density: 288 })
  .resize(512, 512)
  .png()
  .toFile(icon);
const { default: electron } = await import("electron");

if (command === "dev") {
  await run(electron, [".", ...args], {
    cwd: root,
    env: { ...process.env, TOPOLUMIA_DESKTOP_NODE: process.execPath },
  });
} else if (command === "package") {
  await packageWindows();
}

function run(executable, argv, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, argv, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(executable)} exited with ${signal ?? code}.`));
    });
  });
}

async function packageWindows() {
  const { Arch, Platform, build } = await import("electron-builder");
  const { name, version, description, license } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const stagingParent = await realpath(output);
  const stage = await mkdtemp(path.join(stagingParent, ".staging-"));
  const app = path.join(stage, "app");
  const backend = path.join(stage, "backend");
  const node = path.join(stage, "node");
  const release = path.join(output, "release");
  const coreOutput = path.join(release, "core");
  const product = "Topolumia";
  // electron-builder derived this ID from org.topolumia.desktop for the RC1 installer.
  const guid = "68c968f2-8ac2-55cb-90b1-6770632aa38b";
  const core = path.join(coreOutput, "Topolumia-" + version + "-windows-x64-core-setup.exe");
  const setupName = "Topolumia-" + version + "-windows-x64-setup.exe";
  const stagedSetup = path.join(stage, setupName);
  const buildResources = path.join(stage, "nsis");
  const cargoTarget = path.join(output, "cargo-target");

  try {
    await Promise.all([mkdir(app), mkdir(backend), mkdir(node), mkdir(buildResources)]);
    const runtimeFiles = ["package.json", "package-lock.json", "dist/src", "dist/config",
      "dist/managed-wrappers", "dist/scripts/runtime", "fixtures/research", "frontend/dist"];
    await Promise.all([
      ...runtimeFiles.map(file => cp(path.join(root, file), path.join(backend, file), { recursive: true })),
      cp(path.join(root, "desktop"), path.join(app, "desktop"), { recursive: true }),
      cp(path.join(root, "LICENSE"), path.join(app, "LICENSE")),
      cp(process.execPath, path.join(node, "node.exe")),
      writeFile(path.join(app, "package.json"), JSON.stringify({
        name, version, description, license, main: "desktop/main.mjs", type: "module",
      })),
    ]);
    const licenseFile = path.join(output, `node-${nodeVersion}-LICENSE`);
    try {
      await cp(licenseFile, path.join(node, "LICENSE"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/v${nodeVersion}/LICENSE`, {
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok) throw new Error(`Could not download the Node.js license (HTTP ${response.status}).`);
      await writeFile(licenseFile, await response.text());
      await cp(licenseFile, path.join(node, "LICENSE"));
    }

    // Production dependencies, including native modules, run under the bundled Node.js.
    await run(process.execPath, [process.env.npm_execpath, "ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: backend });

    await buildUninstallUi({
      resources: path.join(stage, "uninstall-resources"), target: cargoTarget,
      logo, version, guid, product,
      destination: path.join(buildResources, "topolumia-uninstall-ui.exe"), run,
    });

    await build({
      projectDir: root,
      targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
      publish: "never",
      config: {
        appId: "org.topolumia.desktop",
        productName: product,
        directories: { app, output: coreOutput, buildResources },
        electronDist: path.dirname(electron),
        beforeBuild: () => false,
        extraResources: [
          { from: icon, to: "icon.png" },
          { from: node, to: "node" },
          { from: backend, to: "backend" },
          { from: path.join(backend, "node_modules"), to: "backend/node_modules" },
        ],
        win: { icon },
        afterPack: ({ appOutDir }) => writeUninstallFileList(appOutDir, buildResources),
        nsis: {
          artifactName: path.basename(core),
          guid,
          oneClick: true,
          packElevateHelper: false,
          // ZIP extracts directly into the selected install directory.
          useZip: true,
          differentialPackage: false,
          createDesktopShortcut: false,
          runAfterFinish: false,
          deleteAppDataOnUninstall: false,
          installerLanguages: ["en_US", "zh_CN"],
          include: path.join(root, "scripts", "desktop", "core-setup.nsh"),
        },
        artifactBuildCompleted: async ({ file, packager }) => {
          if (!file || path.resolve(file) !== core) return;
          await buildBootstrapper({
            core, unpacked: path.join(coreOutput, "win-unpacked"),
            resources: path.join(stage, "setup-resources"),
            target: cargoTarget,
            logo, version, guid, product, destination: stagedSetup, run,
          });
          await packager.signIf(stagedSetup);
        },
      },
    });
    await rename(stagedSetup, path.join(release, setupName));
    await rm(`${core}.blockmap`, { force: true });
  } finally {
    const resolvedStage = await realpath(stage);
    if (path.dirname(resolvedStage) === stagingParent) {
      await rm(resolvedStage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}
