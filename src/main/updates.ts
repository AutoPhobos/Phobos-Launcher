import { app } from 'electron'
import updater, { type AppUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/types.ts'

const EVERY = 3 * 3600_000
const RELEASES = 'https://github.com/AutoPhobos/Phobos-Launcher/releases/latest'

/**
 * Keeps the installed launcher on the newest release of its repository. The download is checked against the
 * checksum in the release, and installed when the launcher closes. Games live in other folders and run on.
 */
export class Updates {
  /** The portable exe unpacks itself to a new place at every start, so there is nothing to install over. */
  private portable = !!process.env.PORTABLE_EXECUTABLE_FILE
  private source: AppUpdater | undefined
  private timer: NodeJS.Timeout | undefined
  state: UpdateState = { phase: 'off' }

  constructor(private changed: (s: UpdateState) => void) {
    if (!app.isPackaged || process.platform !== 'win32') return
    this.state = { phase: 'idle' }
    const u = (this.source = updater.autoUpdater)
    u.logger = null
    u.autoDownload = !this.portable
    u.autoInstallOnAppQuit = !this.portable
    u.disableWebInstaller = true
    u.on('update-available', ({ version }) => this.set(this.portable ? { phase: 'manual', version } : { phase: 'downloading', version, progress: 0 }))
    u.on('update-not-available', () => this.set({ phase: 'current' }))
    u.on('download-progress', (p) => this.set({ ...this.state, phase: 'downloading', progress: p.percent / 100 }))
    u.on('update-downloaded', ({ version }) => this.set({ phase: 'ready', version }))
    // check() reports failures. Without a listener they would count as uncaught.
    u.on('error', () => {})
  }

  private set(s: UpdateState) {
    this.state = s
    this.changed(s)
  }

  /** Looks now and every few hours from here on, or stops doing so. */
  automatic(on: boolean) {
    clearInterval(this.timer)
    this.timer = undefined
    if (!on || !this.source) return
    this.timer = setInterval(() => void this.check(false), EVERY)
    void this.check(false)
  }

  /** Being offline is only worth a message to somebody who asked. */
  async check(asked: boolean) {
    if (!this.source || ['checking', 'downloading', 'ready'].includes(this.state.phase)) return
    this.set({ phase: 'checking' })
    try {
      const r = await this.source.checkForUpdates()
      await r?.downloadPromise
    } catch {
      this.set(asked ? { phase: 'failed' } : { phase: 'idle' })
    }
  }

  /** Closes the launcher, installs without questions and opens it again. */
  install() {
    if (this.state.phase === 'ready') this.source!.quitAndInstall(true, true)
  }

  get page() {
    return RELEASES
  }
}
