const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('codexStatus', {
  getStatus: () => ipcRenderer.invoke('status:get'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  subscribe: (listener) => {
    const wrapped = (_, status) => listener(status)
    ipcRenderer.on('status:update', wrapped)
    return () => {
      ipcRenderer.removeListener('status:update', wrapped)
    }
  },
})
