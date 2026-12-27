import * as fs from 'node:fs'
import type { AppUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/types.ts'

const EVERY = 3 * 3600_000
/** How long opening the launcher may wait for GitHub, and for a download that has stopped moving. */
const PATIENCE = { check: 6_000, stall: 20_000 }

export interface UpdateOptions {
  /** Left out where the launcher cannot update itself, such as in development. */
  source?: AppUpdater
  /** The portable exe unpacks itself to a new place at every start, so there is nothing to install over. */
  portable: boolean
  /** Remembers which version was tried when the launcher opened. */
  file: string
  /** Something is going on that a restart would cut off. Running games do not count. */
  busy: () => boolean
  changed: (s: UpdateState) => void
}

/**
 * Keeps the installed launcher on the newest release of its repository. Opening it looks for a new version, installs
 * it and opens that one. A version that comes out later is downloaded in the background and goes in when the launcher
 * closes. Every download is checked against the checksum in the release. Games live in other folders and run on.
 */
export class Updates {
  private enabled = false
  private timer: NodeJS.Timeout | undefined
  private patience: NodeJS.Timeout | undefined
  state: UpdateState = { phase: 'off' }

  constructor(private opts: UpdateOptions) {
    const u = opts.source
    if (!u) return
    this.state = { phase: 'idle' }
    u.logger = null
    u.autoDownload = !opts.portable
    u.autoInstallOnAppQuit = !opts.portable
    u.disableWebInstaller = true
    // It would send GitHub a random number that stays the same for this computer. Everybody gets the same one instead.
    u.requestHeaders = { 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' }
    u.on('update-available', ({ version }) => {
      if (opts.portable) return this.set({ phase: 'manual', version })
      // It was installed at an earlier opening, yet this is still the old version. Trying forever would lock everybody out.
      this.set({ phase: 'downloading', version, progress: 0, opening: this.state.opening && this.tried() !== version })
    })
    u.on('update-not-available', () => this.set({ phase: 'current' }))
    u.on('download-progress', (p) => this.set({ ...this.state, phase: 'downloading', progress: p.percent / 100 }))
    u.on('update-downloaded', ({ version }) => {
      const opening = this.state.opening
      this.set({ phase: 'ready', version })
      if (opening) this.installNow(version)
    })
    // check() reports failures. Without a listener they would count as uncaught.
    u.on('error', () => {})
  }

  private set(s: UpdateState) {
    this.state = s
    clearTimeout(this.patience)
    if (s.opening && s.phase !== 'installing') this.patience = setTimeout(() => this.skip(), s.phase === 'checking' ? PATIENCE.check : PATIENCE.stall)
    this.opts.changed(s)
  }

  private tried() {
    try {
      return fs.readFileSync(this.opts.file, 'utf8').trim()
    } catch {
      return undefined
    }
  }

  private installNow(version: string) {
    if (this.opts.busy() || this.tried() === version) return
    try {
      fs.writeFileSync(this.opts.file, version)
    } catch {
      // Without the note a failing installer would run again at every start. The button still works.
      return
    }
    this.set({ phase: 'installing', version, opening: true })
    // Long enough to read what is about to happen.
    setTimeout(() => {
      this.opts.source!.quitAndInstall(true, true)
      // Only gets here if the installer did not start.
      setTimeout(() => this.set({ phase: 'ready', version }), 10_000)
    }, 900)
  }

  /** Looks now and every few hours from here on, or stops doing so. */
  automatic(on: boolean) {
    this.enabled = on
    clearInterval(this.timer)
    this.timer = undefined
    if (!on || !this.opts.source) return
    this.timer = setInterval(() => void this.check(false), EVERY)
    void this.check(false)
  }

  /** The launcher's window is about to open. A new version goes first. */
  opening() {
    if (!this.enabled || !this.opts.source || this.opts.portable) return
    if (this.state.phase === 'ready') return this.installNow(this.state.version!)
    void this.check(false)
    this.set({ ...this.state, opening: true })
  }

  /** Lets the user in. Whatever is going on continues in the background. */
  skip() {
    if (this.state.opening && this.state.phase !== 'installing') this.set({ ...this.state, opening: false })
  }

  /** Being offline is only worth a message to somebody who asked. */
  async check(asked: boolean) {
    if (!this.opts.source || ['checking', 'downloading', 'ready', 'installing'].includes(this.state.phase)) return
    this.set({ phase: 'checking' })
    try {
      const r = await this.opts.source.checkForUpdates()
      await r?.downloadPromise
    } catch {
      this.set(asked ? { phase: 'failed' } : { phase: 'idle' })
    }
  }

  /** Closes the launcher, installs without questions and opens it again. */
  install() {
    if (this.state.phase === 'ready') this.opts.source!.quitAndInstall(true, true)
  }
}
