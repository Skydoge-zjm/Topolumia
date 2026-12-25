const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame && location.protocol === "file:") {
  contextBridge.exposeInMainWorld("topolumiaBoot", {
    retry: () => ipcRenderer.invoke("desktop:retry-boot"),
    connect: (target) => ipcRenderer.invoke("desktop:connect", target),
    chooseSshIdentity: () => ipcRenderer.invoke("desktop:choose-ssh-identity"),
    returnToWorkbench: () => ipcRenderer.invoke("desktop:return-to-workbench"),
    onState: (listener) => { ipcRenderer.on("desktop:boot-state", (_event, state) => listener(state)); },
  });
} else if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("topolumiaDesktop", {
    openServiceConnections: () => ipcRenderer.invoke("desktop:open-service-connections"),
    selectServiceDirectory: (directory) => ipcRenderer.invoke("desktop:select-service-directory", directory),
    getAppearance: () => ipcRenderer.invoke("desktop:get-appearance"),
    setAppearance: (theme) => ipcRenderer.invoke("desktop:set-appearance", theme),
    getPreferences: () => ipcRenderer.invoke("desktop:get-preferences"),
    setPreference: (key, value) => ipcRenderer.invoke("desktop:set-preference", key, value),
    getRememberedLogin: () => ipcRenderer.invoke("desktop:get-remembered-login"),
    setRememberedLogin: (credentials) => ipcRenderer.invoke("desktop:set-remembered-login", credentials),
    updates: process.argv.includes("--topolumia-local-service") ? {
      getState: () => ipcRenderer.invoke("desktop:updates", "state"),
      check: () => ipcRenderer.invoke("desktop:updates", "check"),
      download: () => ipcRenderer.invoke("desktop:updates", "download"),
      install: () => ipcRenderer.invoke("desktop:updates", "install"),
      onStateChanged: (listener) => {
        const subscribe = (_event, state) => listener(state);
        ipcRenderer.on("desktop:update-state", subscribe);
        return () => ipcRenderer.removeListener("desktop:update-state", subscribe);
      },
    } : undefined,
    onAppearanceChanged: (listener) => {
      const subscribe = (_event, theme) => listener(theme);
      ipcRenderer.on("desktop:appearance-changed", subscribe);
      return () => ipcRenderer.removeListener("desktop:appearance-changed", subscribe);
    },
  });
}
