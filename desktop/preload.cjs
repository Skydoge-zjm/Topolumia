const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame && location.protocol === "file:") {
  contextBridge.exposeInMainWorld("topolumiaBoot", {
    retry: () => ipcRenderer.invoke("desktop:retry-boot"),
    onState: (listener) => { ipcRenderer.on("desktop:boot-state", (_event, state) => listener(state)); },
  });
} else if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("topolumiaDesktop", {
    selectServiceDirectory: (directory) => ipcRenderer.invoke("desktop:select-service-directory", directory),
    getAppearance: () => ipcRenderer.invoke("desktop:get-appearance"),
    setAppearance: (theme) => ipcRenderer.invoke("desktop:set-appearance", theme),
    getPreferences: () => ipcRenderer.invoke("desktop:get-preferences"),
    setPreference: (key, value) => ipcRenderer.invoke("desktop:set-preference", key, value),
    getRememberedLogin: () => ipcRenderer.invoke("desktop:get-remembered-login"),
    setRememberedLogin: (credentials) => ipcRenderer.invoke("desktop:set-remembered-login", credentials),
    onAppearanceChanged: (listener) => {
      const subscribe = (_event, theme) => listener(theme);
      ipcRenderer.on("desktop:appearance-changed", subscribe);
      return () => ipcRenderer.removeListener("desktop:appearance-changed", subscribe);
    },
  });
}
