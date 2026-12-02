const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getStorageInfo: () => ipcRenderer.invoke('get-storage-info'),
  selectStorageFolder: () => ipcRenderer.invoke('select-storage-folder'),
  loadQuestions: () => ipcRenderer.invoke('load-questions'),
  saveQuestions: (data) => ipcRenderer.invoke('save-questions', data),
  exportJson: (data) => ipcRenderer.invoke('export-json', data),
  importJson: () => ipcRenderer.invoke('import-json'),
  runCode: (payload) => ipcRenderer.invoke('run-code', payload),
  startRecording: () => ipcRenderer.invoke('start-recording'),
  stopAndTranscribe: () => ipcRenderer.invoke('stop-and-transcribe'),
  openTheoryStudyWindow: () => ipcRenderer.invoke('open-theory-study-window'),
  quitApp: () => ipcRenderer.invoke('quit-app')
});
