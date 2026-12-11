const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('halo', {
  login: (clientId) => ipcRenderer.invoke('auth:login', clientId),
  token: () => ipcRenderer.invoke('auth:token'),
  authInfo: () => ipcRenderer.invoke('auth:info'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  lyrics: (q) => ipcRenderer.invoke('lyrics:get', q),
  searchVideo: (q) => ipcRenderer.invoke('video:search', q),
  videoFrames: (id) => ipcRenderer.invoke('video:frames', id),
  audioSource: () => ipcRenderer.invoke('audio:source'),
  launchSpotify: () => ipcRenderer.invoke('spotify:launch'),
  minimize: () => ipcRenderer.send('win:minimize'),
  maximize: () => ipcRenderer.send('win:maximize'),
  fullscreen: () => ipcRenderer.send('win:fullscreen'),
  close: () => ipcRenderer.send('win:close'),
  openExternal: (url) => ipcRenderer.send('open:external', url),
  onWinState: (cb) => ipcRenderer.on('win:state', (_e, s) => cb(s))
});
