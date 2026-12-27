import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Bridge } from '../shared/api.ts'

const events = ['state', 'log', 'device', 'update']

const bridge: Bridge = {
  call: (name, args) => ipcRenderer.invoke('call', name, args),
  on: (event, fn) => {
    if (!events.includes(event)) return () => {}
    const listener = (_: unknown, payload: unknown) => fn(payload as never)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.off(event, listener)
  },
  pathOf: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('phobos', bridge)
