// Exposes a small, safe API to the UI. The page itself has no Node access.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('lumen', {
  platform: process.platform,
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  pathForFile: (file) => webUtils.getPathForFile(file),

  listProjects: () => ipcRenderer.invoke('projects:list'),
  loadProject: (id) => ipcRenderer.invoke('projects:load', id),
  saveProject: (project) => ipcRenderer.invoke('projects:save', project),
  deleteProject: (id) => ipcRenderer.invoke('projects:delete', id),

  chooseExportPath: (name, ext) => ipcRenderer.invoke('export:choose', name, ext),
  exportBegin: (filePath) => ipcRenderer.invoke('export:begin', filePath),
  exportChunk: (id, data, position) => ipcRenderer.invoke('export:chunk', id, data, position),
  updateGet: () => ipcRenderer.invoke('update:get'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb) => {
    ipcRenderer.removeAllListeners('update:state');
    ipcRenderer.on('update:state', (_e, s) => cb(s));
  },
  exportEnd: (id, cancelled) => ipcRenderer.invoke('export:end', id, cancelled),
  showInFolder: (p) => ipcRenderer.invoke('shell:showItem', p),

  pickText: () => ipcRenderer.invoke('file:openText'),
  recordingPath: (name) => ipcRenderer.invoke('rec:path', name),
  recSources: () => ipcRenderer.invoke('rec:sources'),
  recSelect: (id, audio) => ipcRenderer.invoke('rec:select', id, audio),
  recArm: (hide) => ipcRenderer.invoke('rec:arm', hide),
  recDisarm: () => ipcRenderer.invoke('rec:disarm'),
  onRecStop: (fn) => { ipcRenderer.removeAllListeners('rec:stop'); ipcRenderer.on('rec:stop', () => fn()); },

  // AI control (built-in MCP server)
  aiStatus: () => ipcRenderer.invoke('ai:status'),
  aiSetEnabled: (on) => ipcRenderer.invoke('ai:setEnabled', on),
  onAiCommand: (fn) => ipcRenderer.on('ai:command', (_e, id, name, args) => fn(id, name, args)),
  aiReply: (id, ok, payload) => ipcRenderer.send('ai:reply', id, ok, payload),
});
