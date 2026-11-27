import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell, Tray } from "electron";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchLocalService } from "./local-service.mjs";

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
let origin;
let quitting = false;
let allowQuit = false;
let localServiceOrigin;
let lastUrl;
const themeFile = path.join(app.getPath("userData"), "theme");
const themes = [["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]];

function chooseTheme(theme) {
  nativeTheme.themeSource = theme;
  try {
    writeFileSync(themeFile, theme, "utf8");
  } catch (error) {
    console.error("Could not save the appearance preference:", error.message);
  }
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
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1b1c20" : "#f5f5f6",
      webPreferences: {
        preload: path.join(directory, "preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    window = created;
    const contents = created.webContents;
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
            autoHideMenuBar: true,
            webPreferences: { preload: undefined, nodeIntegration: false, contextIsolation: true, sandbox: true },
          },
        };
      }
      openExternal(url);
      return { action: "deny" };
    });
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame && URL.parse(url)?.origin === origin) lastUrl = url;
    });
    contents.on("render-process-gone", () => {
      if (quitting || created.isDestroyed()) return;
      created.destroy();
      showWindow();
    });
    created.on("close", (event) => {
      if (allowQuit) return;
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

function installMenus() {
  tray = new Tray(icon);
  tray.setToolTip("Topolumia");
  tray.on("click", showWindow);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 Topolumia", id: "show-window", click: showWindow },
    { type: "separator" },
    { label: "退出 Topolumia", id: "quit", click: () => app.quit() },
  ]));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Topolumia", submenu: [
      { label: "隐藏到托盘", accelerator: "Ctrl+W", click: () => window?.close() },
      { label: "退出", accelerator: "Ctrl+Q", click: () => app.quit() },
    ] },
    { label: "编辑", role: "editMenu" },
    { label: "视图", submenu: [
      { label: "外观", submenu: themes.map(([value, label]) => ({
        id: `theme-${value}`, type: "radio", label, checked: nativeTheme.themeSource === value,
        click: () => chooseTheme(value),
      })) },
      { type: "separator" },
      { label: "刷新", role: "reload" },
      { label: "实际大小", role: "resetZoom" },
      { label: "放大", role: "zoomIn" },
      { label: "缩小", role: "zoomOut" },
      { label: "全屏", role: "togglefullscreen" },
    ] },
  ]));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.setAppUserModelId("org.topolumia.desktop");
  app.on("second-instance", showWindow);
  app.on("window-all-closed", () => {});
  app.on("before-quit", (event) => {
    if (allowQuit) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    window?.hide();
    void (async () => {
      try { await service?.stop(); }
      catch (error) { dialog.showErrorBox("Topolumia", error.message); }
      finally {
        tray?.destroy();
        allowQuit = true;
        app.quit();
      }
    })();
  });
  void app.whenReady().then(() => {
    try {
      const theme = readFileSync(themeFile, "utf8").trim();
      if (themes.some(([value]) => value === theme)) nativeTheme.themeSource = theme;
    } catch (error) {
      if (error.code !== "ENOENT") console.error("Could not read the appearance preference:", error.message);
    }
    ipcMain.on("desktop:hide-window", (event) => {
      if (isFromWorkbench(event)) window.close();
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
    installMenus();
    return startService();
  }).catch((error) => {
    dialog.showErrorBox("Topolumia", error.message);
    app.quit();
  });
}
