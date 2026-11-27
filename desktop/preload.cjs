const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("topolumiaDesktop", {
    selectServiceDirectory: (directory) => ipcRenderer.invoke("desktop:select-service-directory", directory),
    hideWindow: () => ipcRenderer.send("desktop:hide-window"),
  });
}
