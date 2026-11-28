const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("topolumiaDesktop", {
    selectServiceDirectory: (directory) => ipcRenderer.invoke("desktop:select-service-directory", directory),
    getAppearance: () => ipcRenderer.invoke("desktop:get-appearance"),
    setAppearance: (theme) => ipcRenderer.invoke("desktop:set-appearance", theme),
    getPreferences: () => ipcRenderer.invoke("desktop:get-preferences"),
    setPreference: (key, value) => ipcRenderer.invoke("desktop:set-preference", key, value),
    onAppearanceChanged: (listener) => {
      const subscribe = (_event, theme) => listener(theme);
      ipcRenderer.on("desktop:appearance-changed", subscribe);
      return () => ipcRenderer.removeListener("desktop:appearance-changed", subscribe);
    },
  });
}
