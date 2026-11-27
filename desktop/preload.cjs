const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld("topolumiaDesktop", {
    selectDirectory: (directory) => ipcRenderer.invoke("desktop:select-directory", directory),
    hideWindow: () => ipcRenderer.send("desktop:hide-window"),
  });
}
