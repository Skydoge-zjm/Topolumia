import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell, Tray } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launchLocalService } from "./local-service.mjs";
import { openPreferences } from "./preferences.mjs";
import { openRememberedLogin } from "./remembered-login.mjs";
import { openServiceTarget, partitionForTarget, serviceTarget } from "./service-target.mjs";
import { launchSshForward } from "./ssh-tunnel.mjs";
import { normalizeSshCredentials } from "./ssh-target.mjs";
import { createDesktopUpdates, loadWindowsUpdatePublishers } from "./updates.mjs";

const directory = path.dirname(fileURLToPath(import.meta.url));
const repository = path.dirname(directory);
const stateFlag = process.argv.indexOf("--state-dir");
const stateDirectory = stateFlag === -1 ? undefined : process.argv[stateFlag + 1];
const resources = app.isPackaged ? process.resourcesPath : path.join(repository, "artifacts", "desktop");
const backendRoot = app.isPackaged ? path.join(resources, "backend") : repository;
const node = app.isPackaged
  ? path.join(resources, "node", "node.exe")
  : process.env.TOPOLUMIA_DESKTOP_NODE ?? "node";
const icon = path.join(resources, "icon.png");
const bootFile = path.join(directory, "boot.html");
const bootPathname = pathToFileURL(bootFile).pathname;

if (stateFlag !== -1) {
  if (!stateDirectory || !path.isAbsolute(stateDirectory))
    throw new Error("--state-dir requires an absolute Topolumia state directory.");
  const userData = path.join(stateDirectory, "desktop-profile");
  mkdirSync(userData, { recursive: true });
  app.setPath("userData", userData);
}

let window;
let windowPartition;
let tray;
let preferences;
let rememberedLogin;
let savedTarget;
let updates;
let quitting = false;
let allowQuit = false;
let connection;
let attemptedTarget;
let attemptedCredentials;
let connecting = false;
let choosing = false;
let startupError;
const preferenceStores = new Map();
const themeFile = path.join(app.getPath("userData"), "theme");
const themes = [["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]];

function chooseTheme(theme) {
  if (!themes.some(([value]) => value === theme)) throw new Error("Invalid appearance.");
  writeFileSync(themeFile, theme, "utf8");
  nativeTheme.themeSource = theme;
  refreshTrayMenu();
  if (window && !window.isDestroyed()) window.webContents.send("desktop:appearance-changed", theme);
}

function openExternal(value) {
  const url = URL.parse(value);
  if (url && ["http:", "https:"].includes(url.protocol))
    void shell.openExternal(url.href).catch(console.error);
}

function isFromWorkbench(event) {
  const frame = event.senderFrame;
  return Boolean(connection?.origin) && event.sender === window?.webContents &&
    frame === window.webContents.mainFrame && URL.parse(frame?.url ?? "")?.origin === connection.origin;
}

function isFromLocalLogin(event) {
  if (!isFromWorkbench(event) || connection.target.mode !== "local" || quitting) return false;
  const url = new URL(event.senderFrame.url);
  return url.pathname === "/" && /^#\/login\/?(?:\?|$)/.test(url.hash);
}

function isFromBootPage(event) {
  return event.sender === window?.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    isBootPage(event.senderFrame.url);
}

function isBootPage(url) {
  const parsed = URL.parse(url);
  return parsed?.protocol === "file:" && !parsed.hostname && parsed.pathname === bootPathname;
}

function sessionForTarget(partition) {
  return partition === "default" ? session.defaultSession : session.fromPartition(partition);
}

function preferencesForTarget(partition) {
  if (!preferenceStores.has(partition)) {
    const suffix = partition === "default" ? "" : "-" + partition.slice("persist:".length);
    const file = path.join(app.getPath("userData"), `ui-preferences${suffix}.json`);
    preferenceStores.set(partition, openPreferences(file));
  }
  return preferenceStores.get(partition);
}

async function loadWorkbench() {
  const current = connection;
  choosing = false;
  if (window && windowPartition !== partitionForTarget(current.target)) {
    // A BrowserWindow cannot change its session. Only replace the trusted connection page.
    window.destroy();
  }
  if (!window || window.isDestroyed()) return showWindow();
  await window.loadURL(current.url);
}

function installWindowControls(target) {
  const contents = target.webContents;
  const zoomIn = () => { contents.zoomLevel += 0.5; };
  const shortcuts = new Map([
    ["w", () => target.close()],
    ["q", () => app.quit()],
    ["r", () => contents.reload()],
    ["=", zoomIn],
    ["+", zoomIn],
    ["-", () => { contents.zoomLevel -= 0.5; }],
    ["0", () => { contents.zoomLevel = 0; }],
  ]);
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.alt || input.meta || input.isComposing) return;
    const key = input.key.toLowerCase();
    if (input.shift && key !== "+") return;
    const action = input.control
      ? shortcuts.get(key)
      : key === "f11" ? () => target.setFullScreen(!target.isFullScreen()) : undefined;
    if (!action) return;
    event.preventDefault();
    action();
  });
  contents.on("will-prevent-unload", (event) => {
    if (!quitting && !choosing) return;
    if (target.isMinimized()) target.restore();
    target.show();
    const en = preferences?.get("topolumia-locale") === "en";
    const answer = dialog.showMessageBoxSync(target, {
      type: "warning",
      title: "Topolumia",
      message: quitting
        ? en ? "Quit with unfinished edits?" : "还有内容在编辑，仍要退出吗？"
        : en ? "Leave with unfinished edits?" : "还有内容在编辑，仍要离开工作台吗？",
      detail: en ? "Agent drafts are kept on this device. Other unsaved edits may be lost."
        : "Agent 草稿保留在本机，其他未保存的修改可能丢失。",
      buttons: en ? ["Keep editing", quitting ? "Quit" : "Leave"] : ["继续编辑", quitting ? "退出" : "离开"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (answer === 1) event.preventDefault(); // Override beforeunload after confirmation.
    else {
      quitting = false;
      updates?.cancelInstall();
    }
  });
}

function windowControlsColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  return {
    color: dark ? "#111620" : "#f3f5f8",
    symbolColor: dark ? "#94a3b8" : "#475569",
    height: 38,
  };
}

function windowBackground() {
  return windowControlsColors().color;
}

function bootImages() {
  try {
    const source = readFileSync(path.join(backendRoot, "frontend", "dist", "brand", "topolumia-logo-variant-5.svg"), "utf8");
    const cropped = source.replace('viewBox="0 0 512 512"', 'viewBox="88 89 336 336"');
    const image = (svg) => "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
    return { light: image(cropped), dark: image(cropped.replace('color="#0F172A"', 'color="#A7B8CE"')) };
  } catch (error) {
    console.error("Could not load the startup logo:", error.message);
    return {};
  }
}

async function loadBoot(target) {
  if (!isBootPage(target.webContents.getURL())) {
    await target.loadFile(bootFile, {
      query: { locale: preferences.get("topolumia-locale") === "en" ? "en" : "zh", ...bootImages() },
    });
  }
  if (target.isDestroyed() || !isBootPage(target.webContents.getURL())) return;
  target.webContents.send("desktop:boot-state", {
    mode: attemptedTarget.mode,
    error: startupError,
    showConnections: choosing,
    canReturn: Boolean(connection?.origin) && !connecting,
    serverOrigin: attemptedTarget.serverOrigin,
    sshProfile: attemptedTarget.ssh,
  });
}

function showWindow() {
  if (quitting) return;
  if (!window || window.isDestroyed()) {
    const partition = partitionForTarget(attemptedTarget);
    preferences = preferencesForTarget(partition);
    const created = new BrowserWindow({
      title: "Topolumia",
      width: 1280,
      height: 850,
      minWidth: 480,
      minHeight: 480,
      show: false,
      icon,
      titleBarStyle: "hidden",
      titleBarOverlay: windowControlsColors(),
      backgroundColor: windowBackground(),
      webPreferences: {
        session: sessionForTarget(partition),
        additionalArguments: partition === "default" ? ["--topolumia-local-service"] : [],
        preload: path.join(directory, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    window = created;
    windowPartition = partition;
    const contents = created.webContents;
    installWindowControls(created);
    contents.session.setPermissionRequestHandler((requester, permission, callback) => {
      callback(requester === contents && permission === "clipboard-sanitized-write");
    });
    contents.on("will-navigate", (event) => {
      if (connection?.origin && URL.parse(event.url)?.origin === connection.origin) return;
      event.preventDefault();
      openExternal(event.url);
    });
    contents.on("will-redirect", (event) => {
      if (!connection?.origin || URL.parse(event.url)?.origin !== connection.origin) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (connection?.origin && URL.parse(url)?.origin === connection.origin) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            parent: created,
            webPreferences: { preload: undefined, nodeIntegration: false, contextIsolation: true, sandbox: true },
          },
        };
      }
      openExternal(url);
      return { action: "deny" };
    });
    contents.on("did-create-window", (child) => installWindowControls(child));
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame && connection?.origin && URL.parse(url)?.origin === connection.origin) connection.url = url;
    });
    contents.on("render-process-gone", () => {
      if (quitting || created.isDestroyed()) return;
      created.destroy();
      void showWindow()?.catch(error => showServiceFailure(error.message));
    });
    created.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      created.hide();
    });
    created.on("closed", () => {
      if (window === created) {
        window = undefined;
        windowPartition = undefined;
      }
    });
    created.once("ready-to-show", () => { if (!quitting) created.show(); });
    return connection?.url && !choosing ? created.loadURL(connection.url) : loadBoot(created);
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function showServiceFailure(detail) {
  if (quitting) return;
  startupError = detail;
  choosing = true;
  try {
    if (window && !window.isDestroyed()) await loadBoot(window);
    else await showWindow();
  } catch (error) {
    if (!quitting && error.code !== "ERR_ABORTED") dialog.showErrorBox("Topolumia", detail);
  }
}

async function stopConnection() {
  const previous = connection;
  connection = undefined;
  await previous?.handle?.stop();
}

function launchService(current, credentials) {
  const { target } = current;
  const onExit = ({ stderr }) => {
    if (connection !== current || quitting) return;
    if (stderr && target.mode === "local") console.error(stderr);
    connection = undefined;
    const en = preferences.get("topolumia-locale") === "en";
    const message = target.mode === "ssh"
      ? en ? "SSH disconnected. Check your network and retry." : "SSH 连接已断开。请检查网络后重试。"
      : en ? "The local service stopped unexpectedly." : "本机服务意外停止。";
    void showServiceFailure(message);
  };
  if (target.mode === "ssh") return launchSshForward(target.ssh, { credentials, onExit });
  if (target.mode === "local") return launchLocalService({
    root: backendRoot, entry: path.join(backendRoot, "dist", "src", "server.js"),
    executable: node, stateDirectory, onExit,
  });
  // Direct HTTPS connections have no child process to start or stop.
  return undefined;
}

async function connect(value) {
  if (quitting || connecting) return;
  let target;
  let credentials;
  try { target = serviceTarget(value); }
  catch (error) { return { error: error.message }; }
  try { credentials = normalizeSshCredentials(value?.ssh, target.ssh); }
  catch (error) { return { error: error.message }; }
  connecting = true;
  choosing = false;
  startupError = undefined;
  attemptedTarget = target;
  attemptedCredentials = credentials;
  try {
    if (!window || window.isDestroyed()) await showWindow();
    else await loadBoot(window);
    await stopConnection();
    if (quitting) return;
    const current = { target };
    connection = current;
    current.handle = launchService(current, credentials);
    const address = current.handle ? await current.handle.ready : target.serverOrigin;
    if (quitting || connection !== current) return;
    current.origin = address;
    current.url = address + "/#/login";
    window.webContents.send("desktop:boot-state", { ready: true });
    await loadWorkbench();
    if (connection === current && !quitting) await savedTarget.save(target);
  } catch (error) {
    await stopConnection().catch(stopError => console.error(stopError.message));
    if (!startupError) await showServiceFailure(error.message);
  } finally {
    connecting = false;
  }
}

async function openServiceConnections() {
  if (quitting || connecting) return;
  choosing = true;
  try {
    if (!window || window.isDestroyed()) await showWindow();
    else {
      showWindow();
      await loadBoot(window);
    }
  } catch (error) {
    choosing = false;
    if (error.code !== "ERR_ABORTED") throw error;
  }
}

function refreshTrayMenu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 Topolumia", id: "show-window", click: showWindow },
    { label: "连接 Topolumia 服务…", click: () => void openServiceConnections() },
    {
      label: "外观",
      submenu: themes.map(([value, label]) => ({
        id: `theme-${value}`,
        type: "radio",
        label,
        checked: nativeTheme.themeSource === value,
        click: () => {
          try { chooseTheme(value); }
          catch (error) {
            refreshTrayMenu();
            dialog.showErrorBox("无法保存外观设置", error.message);
          }
        },
      })),
    },
    { type: "separator" },
    { label: "退出 Topolumia", id: "quit", click: () => app.quit() },
  ]));
}

function installTray() {
  Menu.setApplicationMenu(null);
  tray = new Tray(icon);
  tray.setToolTip("Topolumia");
  tray.on("click", showWindow);
  refreshTrayMenu();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("org.topolumia.desktop");
  app.on("second-instance", showWindow);
  app.on("window-all-closed", () => {});
  app.on("before-quit", (event) => {
    if (allowQuit) return;
    if (quitting) {
      event.preventDefault();
      return;
    }
    quitting = true;
  });
  app.on("will-quit", (event) => {
    if (allowQuit) return;
    event.preventDefault();
    void (async () => {
      const results = await Promise.allSettled([
        stopConnection(),
        ...Array.from(preferenceStores.values(), store => store.flush()),
        ...Array.from(preferenceStores.keys(), partition => sessionForTarget(partition).cookies.flushStore()),
        rememberedLogin?.flush(),
        savedTarget?.flush(),
      ]);
      const errors = results.flatMap((result) => result.status === "rejected" ? [String(result.reason)] : []);
      if (updates?.snapshot().status === "installing") {
        if (errors.length) updates.failInstall("save", errors.join("\n"));
        if (errors.length || !await updates.install()) {
          quitting = false;
          await connect(savedTarget.current());
          return;
        }
      } else if (errors.length) {
        dialog.showErrorBox("Topolumia", errors.join("\n"));
      }
      tray?.destroy();
      allowQuit = true;
      app.quit();
    })();
  });
  void app.whenReady().then(async () => {
    rememberedLogin = openRememberedLogin(path.join(app.getPath("userData"), "login-credentials.bin"));
    savedTarget = openServiceTarget(path.join(app.getPath("userData"), "service-target.json"));
    try {
      const theme = readFileSync(themeFile, "utf8").trim();
      if (themes.some(([value]) => value === theme)) nativeTheme.themeSource = theme;
    } catch (error) {
      if (error.code !== "ENOENT") console.error("Could not read the appearance preference:", error.message);
    }
    nativeTheme.on("updated", () => {
      if (!window || window.isDestroyed()) return;
      window.setTitleBarOverlay(windowControlsColors());
      window.setBackgroundColor(windowBackground());
    });
    ipcMain.handle("desktop:get-appearance", (event) => {
      if (!isFromWorkbench(event)) throw new Error("Invalid desktop request.");
      return nativeTheme.themeSource;
    });
    ipcMain.handle("desktop:set-appearance", (event, theme) => {
      if (!isFromWorkbench(event)) throw new Error("Invalid desktop request.");
      chooseTheme(theme);
    });
    ipcMain.handle("desktop:get-preferences", (event) => {
      if (!isFromWorkbench(event)) throw new Error("Invalid desktop request.");
      return preferences.snapshot();
    });
    ipcMain.handle("desktop:set-preference", (event, key, value) => {
      if (!isFromWorkbench(event)) throw new Error("Invalid desktop request.");
      return preferences.set(key, value);
    });
    ipcMain.handle("desktop:open-service-connections", (event) => {
      if (!isFromWorkbench(event) || quitting) throw new Error("Invalid desktop request.");
      return openServiceConnections();
    });
    ipcMain.handle("desktop:get-remembered-login", (event) => {
      if (!isFromLocalLogin(event)) throw new Error("Invalid desktop request.");
      return rememberedLogin.read();
    });
    ipcMain.handle("desktop:set-remembered-login", (event, credentials) => {
      if (!isFromLocalLogin(event)) throw new Error("Invalid desktop request.");
      return rememberedLogin.set(credentials);
    });
    let updater;
    let publishers = [];
    if (app.isPackaged && process.platform === "win32" && process.arch === "x64" && !stateDirectory) {
      try {
        const { default: updaterLibrary } = await import("electron-updater");
        publishers = await loadWindowsUpdatePublishers(resources);
        updater = new updaterLibrary.NsisUpdater();
      } catch (error) {
        console.error("Could not initialize Windows updates:", error);
      }
    }
    updates = createDesktopUpdates({
      version: app.getVersion(), updater, publishers, profile: app.getPath("userData"),
      directory: path.dirname(process.execPath),
      publish(state) {
        if (windowPartition === "default" && window && !window.isDestroyed()) window.webContents.send("desktop:update-state", state);
      },
    });
    ipcMain.handle("desktop:updates", (event, action) => {
      if (!isFromWorkbench(event) || connection.target.mode !== "local" || quitting) {
        throw new Error("Invalid desktop request.");
      }
      switch (action) {
        case "state": return updates.snapshot();
        case "check": return updates.check();
        case "download": return updates.download();
        case "install":
          if (updates.requestInstall()) setImmediate(() => app.quit());
          return updates.snapshot();
        default: throw new Error("Invalid update action.");
      }
    });
    ipcMain.handle("desktop:retry-boot", (event) => {
      if (!isFromBootPage(event) || !startupError || quitting) throw new Error("Invalid desktop request.");
      return connect({ ...attemptedTarget, ...(attemptedCredentials ? { ssh: { ...attemptedTarget.ssh, password: attemptedCredentials.secret, passphrase: attemptedCredentials.secret } } : {}) });
    });
    ipcMain.handle("desktop:connect", (event, target) => {
      if (!isFromBootPage(event) || quitting) throw new Error("Invalid desktop request.");
      return connect(target);
    });
    ipcMain.handle("desktop:choose-ssh-identity", async event => {
      if (!isFromBootPage(event) || quitting) throw new Error("Invalid desktop request.");
      const result = await dialog.showOpenDialog(window, {
        title: "选择 SSH 私钥文件",
        properties: ["openFile"],
      });
      return result.canceled ? null : result.filePaths[0] ?? null;
    });
    ipcMain.handle("desktop:return-to-workbench", (event) => {
      if (!isFromBootPage(event) || quitting || connecting || !connection?.origin)
        throw new Error("Invalid desktop request.");
      return loadWorkbench();
    });
    ipcMain.handle("desktop:select-service-directory", async (event, selection) => {
      if (!isFromWorkbench(event)) throw new Error("Invalid desktop request.");
      if (connection.target.mode !== "local" || quitting) return { action: "browse" };
      let defaultPath;
      if (typeof selection === "string" && selection.length <= 4096 && path.isAbsolute(selection))
        defaultPath = selection;
      const result = await dialog.showOpenDialog(window, {
        title: "选择工作区",
        defaultPath,
        properties: ["openDirectory"],
      });
      const directory = result.filePaths[0];
      return result.canceled || !directory ? { action: "cancelled" } : { action: "selected", directory };
    });
    installTray();
    updates.start();
    return connect(savedTarget.current());
  }).catch((error) => {
    dialog.showErrorBox("Topolumia", error.message);
    app.quit();
  });
}
