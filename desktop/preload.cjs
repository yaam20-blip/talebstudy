const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("masariDesktop", {
  isDesktop: true,
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke("masari:getConfig"),
  connectServer: (url) => ipcRenderer.invoke("masari:connectServer", url),
  launchEmbedded: () => ipcRenderer.invoke("masari:launchEmbedded"),
  openExternal: (url) => ipcRenderer.invoke("masari:openExternal", url),
});
