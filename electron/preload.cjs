const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vetreminderSettings', {
  saveGeminiApiKey: (apiKey) => ipcRenderer.invoke('settings:save-gemini-api-key', apiKey),
});
