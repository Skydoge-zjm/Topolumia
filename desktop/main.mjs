import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell, Tray } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchLocalService } from "./local-service.mjs";
import { openPreferences } from "./preferences.mjs";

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

if (stateFlag !== -1) {
  if (!stateDirectory || !path.isAbsolute(stateDirectory))
    throw new Error("--state-dir requires an absolute Topolumia state directory.");
  const userData = path.join(stateDirectory, "desktop-profile");
  mkdirSync(userData, { recursive: true });
  app.setPath("userData", userData);
}

let window;
let tray;
let service;
let preferences;
let origin;
let quitting = false;
let allowQuit = false;
let localServiceOrigin;
let lastUrl;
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
  return event.sender === window?.webContents && frame === window.webContents.mainFrame &&
    URL.parse(frame?.url ?? "")?.origin === origin;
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
    if (!quitting) return;
    if (target.isMinimized()) target.restore();
    target.show();
    const en = preferences?.get("topolumia-locale") === "en";
    const answer = dialog.showMessageBoxSync(target, {
      type: "warning",
      title: "Topolumia",
      message: en ? "Quit and discard unsaved changes?" : "退出并放弃未保存的修改？",
      buttons: en ? ["Keep editing", "Discard and quit"] : ["继续编辑", "放弃并退出"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (answer === 1) event.preventDefault(); // Override beforeunload after confirmation.
    else quitting = false;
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

function showWindow() {
  if (!origin || quitting) return;
  if (!window || window.isDestroyed()) {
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
        preload: path.join(directory, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    window = created;
    const contents = created.webContents;
    installWindowControls(created);
    contents.session.setPermissionRequestHandler((requester, permission, callback) => {
      callback(requester === contents && permission === "clipboard-sanitized-write");
    });
    contents.on("will-navigate", (event) => {
      if (URL.parse(event.url)?.origin === origin) return;
      event.preventDefault();
      openExternal(event.url);
    });
    contents.on("will-redirect", (event) => {
      if (URL.parse(event.url)?.origin !== origin) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (URL.parse(url)?.origin === origin) {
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
      if (isMainFrame && URL.parse(url)?.origin === origin) lastUrl = url;
    });
    contents.on("render-process-gone", () => {
      if (quitting || created.isDestroyed()) return;
      created.destroy();
      showWindow();
    });
    created.on("close", (event) => {
      if (quitting) return;
      event.preventDefault();
      created.hide();
    });
    created.on("closed", () => { if (window === created) window = undefined; });
    created.once("ready-to-show", () => { if (!quitting) created.show(); });
    void created.loadURL(lastUrl ?? origin + "/#/login").catch((error) => {
      if (!quitting) void reportServiceFailure(error.message);
    });
    return;
  }
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function reportServiceFailure(detail) {
  if (quitting) return;
  const { response } = await dialog.showMessageBox({
    type: "error",
    title: "Topolumia",
    message: "本机服务不可用",
    detail,
    buttons: ["重试", "退出"],
    cancelId: 1,
  });
  if (quitting) return;
  if (response === 1) app.quit();
  else void startService();
}

async function startService() {
  const previous = service;
  localServiceOrigin = undefined;
  origin = undefined;
  if (window && !window.isDestroyed()) window.destroy();
  try {
    await previous?.stop();
    if (quitting) return;
    lastUrl = undefined;
    service = launchLocalService({
      root: backendRoot,
      entry: path.join(backendRoot, "dist", "src", "server.js"),
      executable: node,
      stateDirectory,
      onExit: ({ stderr }) => {
        if (!quitting && localServiceOrigin) {
          localServiceOrigin = undefined;
          if (stderr) console.error(stderr);
          void reportServiceFailure("本机服务意外停止，请重试。");
        }
      },
    });
    localServiceOrigin = await service.ready;
    origin = localServiceOrigin;
    showWindow();
  } catch (error) {
    if (!quitting) void reportServiceFailure(error.message);
  }
}

function refreshTrayMenu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 Topolumia", id: "show-window", click: showWindow },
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
      try {
        const results = await Promise.allSettled([service?.stop(), preferences?.flush()]);
        const errors = results.flatMap((result) => result.status === "rejected" ? [result.reason.message] : []);
        if (errors.length) dialog.showErrorBox("Topolumia", errors.join("\n"));
      } finally {
        tray?.destroy();
        allowQuit = true;
        app.quit();
      }
    })();
  });
  void app.whenReady().then(() => {
    preferences = openPreferences(path.join(app.getPath("userData"), "ui-preferences.json"));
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
    ipcMain.handle("desktop:select-service-directory", async (event, selection) => {
      if (!isFromWorkbench(event)) throw new Error("Invalid desktop request.");
      if (!localServiceOrigin || origin !== localServiceOrigin || quitting) return { action: "browse" };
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
    return startService();
  }).catch((error) => {
    dialog.showErrorBox("Topolumia", error.message);
    app.quit();
  });
}
