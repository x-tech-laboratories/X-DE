// The shell's preload: hands each surface page the system's state and a way to make calls, as window.x_de_shell. WPE-Node
// bundles it with the page's side of the electron module. Plain JavaScript, so the shell's type check leaves it alone.

import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("x_de_shell", {
  state: () => ipcRenderer.invoke("x-de:state"),
  call: (name, args) => ipcRenderer.invoke("x-de:call", name, args),
  on_state: (listener) => {
    ipcRenderer.on("x-de:state", (_event, state) => listener(state));
  },
});
