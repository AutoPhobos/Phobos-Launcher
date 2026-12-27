import { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, safeStorage, shell, Tray } from 'electron'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import updater from 'electron-updater'
import type { Api, Events } from '../shared/api.ts'
import { CONTACT } from '../shared/about.ts'
import { DONE_PHASES, LIVE_PHASES } from '../shared/types.ts'
import { useFetch } from '../core/download.ts'
import { Engine } from '../core/engine.ts'
import { newId } from '../core/fsx.ts'
import { probeJava } from '../core/java.ts'
import { listLoaderVersions } from '../core/loaders.ts'
import { addMods, listMods, newestBuild, removeMod, toggleMod } from '../core/mods.ts'
import { pingServer } from '../core/ping.ts'
import { LinuxPlatform, WindowsPlatform } from '../core/platform.ts'
import { findPrism } from '../core/prism.ts'
import { getManifest } from '../core/versions.ts'
import { askForCode, cancelLogin } from './login.ts'
import { Updates } from './updates.ts'

const WIN = process.platform === 'win32'
const resources = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources')
const ICON = path.join(resources, 'icon.png')

if (process.env.PHOBOS_HOME) app.setPath('userData', process.env.PHOBOS_HOME)
// Otherwise Chromium fetches a spell check dictionary from Google for every session. Turning it off alone is too late.
app.on('session-created', (s) => {
  s.setSpellCheckerLanguages([])
  s.setSpellCheckerEnabled(false)
})
if (!app.requestSingleInstanceLock()) app.quit()
else void main()

let win: BrowserWindow | undefined
let tray: Tray | undefined
let engine: Engine
let updates: Updates
let quitting = false

function send<K extends keyof Events>(event: K, payload: Events[K]) {
  if (win && !win.isDestroyed()) win.webContents.send(event, payload)
}

/** State changes come in bursts. The window gets at most ten updates a second. */
let pending: NodeJS.Timeout | undefined
function pushState() {
  pending ??= setTimeout(() => {
    pending = undefined
    send('state', engine.state())
    updateTray()
  }, 100)
}

function showWindow() {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return
  }
  updates.opening()
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1020,
    minHeight: 660,
    show: false,
    title: 'Phobos Launcher',
    icon: ICON,
    backgroundColor: '#06050a',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#f3e6db', height: 48 },
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('closed', () => {
    win = undefined
    const playing = engine.state().sessions.some((s) => !DONE_PHASES.includes(s.phase))
    // The window is gone either way, which gives its memory back. Games run on regardless.
    if (!quitting && engine.settings.keepInTray && playing) startTray()
    else app.quit()
  })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
}

function startTray() {
  if (!tray) {
    tray = new Tray(path.join(resources, 'tray.png'))
    tray.on('click', showWindow)
  }
  updateTray()
}

function updateTray() {
  if (!tray) return
  const live = engine.state().sessions.filter((s) => LIVE_PHASES.includes(s.phase))
  tray.setToolTip(live.length ? `Phobos: ${live.map((s) => s.name).join(', ')}` : 'Phobos Launcher')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Phobos', click: showWindow },
      { label: `Stop all games (${live.length})`, enabled: live.length > 0, click: () => void engine.stopAll() },
      { type: 'separator' },
      { label: 'Quit launcher, keep games running', click: () => { quitting = true; app.quit() } }
    ])
  )
}

const pick = async (options: Electron.OpenDialogOptions) => {
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return r.canceled ? [] : r.filePaths
}

function api(): Api {
  const { paths } = engine
  let loginCancelled = false
  return {
    getState: async () => engine.state(),
    play: async (slots) => engine.play(slots),
    stop: (id) => engine.stop(id),
    kill: async (id) => engine.kill(id),
    stopAll: () => engine.stopAll(),
    dismiss: (id) => engine.dismiss(id),
    focus: (id) => engine.focus(id),
    tile: () => engine.tile(),
    log: async (id) => engine.log(id),
    async saveLog(id) {
      const s = engine.state().sessions.find((x) => x.id === id)
      const text = engine.log(id).map((l) => `${l.time ? `[${l.time}] ` : ''}${l.level === 'info' ? '' : `${l.level.toUpperCase()} `}${l.text}`).join('\n')
      const options = { defaultPath: `${s?.name ?? 'game'} log.txt` }
      const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (r.canceled || !r.filePath) return undefined
      await fs.writeFile(r.filePath, text)
      return r.filePath
    },
    saveLineup: (lineup) => engine.saveLineup(lineup),
    async updateSettings(patch) {
      const before = engine.settings.autoUpdate
      await engine.updateSettings(patch)
      if (engine.settings.autoUpdate !== before) updates.automatic(engine.settings.autoUpdate)
    },

    createInstance: async (name, mc, loader) => {
      const inst = await engine.createInstance(name, mc, loader)
      void engine.install(inst.id)
      return inst
    },
    async updateInstance(id, patch) {
      const before = engine.instance(id)
      const was = `${before.mcVersion} ${before.loader.kind} ${before.loader.version}`
      await engine.updateInstance(id, patch)
      const now = engine.instance(id)
      if (was !== `${now.mcVersion} ${now.loader.kind} ${now.loader.version}`) void engine.install(id)
    },
    duplicateInstance: (id) => engine.duplicateInstance(id),
    async deleteInstance(id) {
      const inst = engine.instance(id)
      const options = {
        type: 'warning' as const,
        message: `Delete ${inst.name}?`,
        detail: 'Its mods, settings, worlds and screenshots go to the recycle bin.',
        buttons: ['Delete instance', 'Keep it'],
        defaultId: 1,
        cancelId: 1
      }
      const r = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
      if (r.response !== 0) return false
      await engine.deleteInstance(id, (dir) => shell.trashItem(dir))
      return true
    },
    installInstance: (id, repair) => engine.install(id, repair),
    dismissJob: async (id) => engine.dismissJob(id),
    mcVersions: async () => (await getManifest(paths)).versions.map(({ id, type, releaseTime }) => ({ id, type, releaseTime })),
    loaderVersions: (kind, mc) => listLoaderVersions(kind, mc),
    async pickJava(id) {
      const [file] = await pick({
        title: 'Choose a java executable',
        properties: ['openFile'],
        filters: WIN ? [{ name: 'Java', extensions: ['exe'] }] : undefined
      })
      if (!file) return
      const exe = file.replace(/javaw\.exe$/i, 'java.exe')
      if (!(await probeJava(exe))) throw new Error(`${path.basename(file)} is not a working Java.`)
      await engine.updateInstance(id, { javaPath: exe })
    },

    mods: (id) => listMods(paths, engine.instance(id)),
    async pickMods(id) {
      const files = await pick({
        title: 'Add mods',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Mods', extensions: ['jar', 'zip', 'litemod'] }]
      })
      if (files.length) await addMods(paths, id, files)
    },
    addMods: (id, files) => addMods(paths, engine.instance(id).id, files),
    toggleMod: (id, file, on) => toggleMod(paths, engine.instance(id).id, file, on),
    removeMod: (id, file) => removeMod(paths, engine.instance(id).id, file),
    async linkBuild(id, kind) {
      const inst = engine.instance(id)
      const [target] = await pick(
        kind === 'folder'
          ? { title: 'Choose a build folder', properties: ['openDirectory'] }
          : { title: 'Choose a jar', properties: ['openFile'], filters: [{ name: 'Jar', extensions: ['jar'] }] }
      )
      if (!target) return undefined
      await newestBuild(target)
      if (inst.links.some((l) => l.path === target)) throw new Error('That build is linked already.')
      const link = { id: newId(), path: target }
      await engine.updateInstance(id, { links: [...inst.links, link] })
      await engine.refreshLinks(id)
      return link
    },
    async unlinkBuild(id, linkId) {
      await engine.updateInstance(id, { links: engine.instance(id).links.filter((l) => l.id !== linkId) })
    },

    async loginMicrosoft() {
      const custom = engine.settings.azureClientId.trim()
      if (!custom) {
        const code = await askForCode(win)
        return code ? engine.accounts.redeem(code) : undefined
      }
      loginCancelled = false
      try {
        return await engine.accounts.deviceLogin(custom, (p) => { send('device', p); void shell.openExternal(p.url) }, () => loginCancelled)
      } catch (e) {
        if (loginCancelled) return undefined
        throw e
      } finally {
        send('device', null)
      }
    },
    cancelLogin: async () => {
      loginCancelled = true
      cancelLogin()
    },
    addOffline: (name) => engine.accounts.addOffline(name.trim()),
    removeAccount: (id) => engine.removeAccount(id),

    async findPrism(choose) {
      if (!choose) return findPrism()
      const [dir] = await pick({ title: 'Choose a Prism Launcher folder or a single instance', properties: ['openDirectory'] })
      return dir ? findPrism(dir) : []
    },
    importPrism: async (src) => {
      const inst = await engine.importPrism(src)
      void engine.install(inst.id)
      return inst
    },

    getUpdate: async () => updates.state,
    checkUpdate: () => updates.check(true),
    async installUpdate() {
      if (updates.state.phase === 'manual') return shell.openExternal('https://github.com/AutoPhobos/Phobos-Launcher/releases/latest')
      const { sessions, jobs } = engine.state()
      // Games that are up do not need the launcher. The ones still in line would never start.
      if (sessions.some((s) => s.phase === 'queued' || s.phase === 'preparing')) throw new Error('Some games are still waiting to start. Try again once they are up.')
      if (jobs.some((j) => !j.error)) throw new Error('Something is still being installed. Try again when it is done.')
      updates.install()
    },
    skipUpdate: async () => updates.skip(),

    ping: (address) => pingServer(address),
    async openFolder(kind, id = '') {
      const dir =
        kind === 'data' ? paths.root
        : kind === 'licenses' ? (app.isPackaged ? path.join(resources, 'licenses') : path.join(app.getAppPath(), 'out', 'licenses'))
        : kind === 'client' ? engine.state().sessions.find((s) => s.id === id)?.gameDir
        : kind === 'mods' ? paths.mods(engine.instance(id).id)
        : kind === 'game' ? paths.mainDir(engine.instance(id).id)
        : paths.instance(engine.instance(id).id)
      if (!dir) return
      const problem = await shell.openPath(dir)
      if (problem) throw new Error(problem)
    },
    openUrl: async (url) => {
      if (/^https:\/\//.test(url) || url === `mailto:${CONTACT}`) await shell.openExternal(url)
    }
  }
}

async function main() {
  app.setAppUserModelId('dev.phobos.launcher')
  Menu.setApplicationMenu(null)
  app.on('second-instance', showWindow)
  app.on('window-all-closed', () => {})
  app.on('before-quit', () => { quitting = true })
  await app.whenReady()
  useFetch((url, init) => net.fetch(url, init))

  const encrypted = (await safeStorage.isAsyncEncryptionAvailable()) && (WIN || process.platform === 'darwin' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  engine = new Engine({
    root: app.getPath('userData'),
    version: app.getVersion(),
    encryptedStorage: encrypted,
    vault: {
      seal: async (t) => (await safeStorage.encryptStringAsync(t)).toString('base64'),
      open: async (t) => (await safeStorage.decryptStringAsync(Buffer.from(t, 'base64'))).result
    },
    platform: WIN ? new WindowsPlatform(path.join(resources, 'windows-helper.ps1')) : new LinuxPlatform(),
    onChange: pushState,
    onLog: (id, lines) => send('log', { id, lines }),
    onSession: (s, event) => {
      if (event === 'ready' || win?.isFocused()) return
      new Notification({ title: `${s.name} ${event === 'crashed' ? 'crashed' : 'could not start'}`, body: s.diagnosis?.title ?? s.note, icon: ICON }).show()
    }
  })
  await engine.open()
  updates = new Updates({
    source: WIN && app.isPackaged ? updater.autoUpdater : undefined,
    portable: !!process.env.PORTABLE_EXECUTABLE_FILE,
    file: path.join(app.getPath('userData'), 'update-tried.txt'),
    busy: () => {
      const { sessions, jobs } = engine.state()
      return sessions.some((s) => s.phase === 'queued' || s.phase === 'preparing') || jobs.some((j) => !j.error)
    },
    changed: (s) => send('update', s)
  })
  updates.automatic(engine.settings.autoUpdate)
  const handlers = api() as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
  ipcMain.handle('call', async (_e, name: string, args: unknown[]) => {
    try {
      if (!Object.hasOwn(handlers, name)) throw new Error(`Unknown request ${name}`)
      return { ok: true, value: await handlers[name]!(...args) }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
  app.on('quit', () => engine.dispose())
  showWindow()
}
