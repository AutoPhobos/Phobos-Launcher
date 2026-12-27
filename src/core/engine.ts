import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  DEFAULT_SETTINGS, DONE_PHASES, LIVE_PHASES,
  MAX_GAMES,
  type AppState, type Instance, type Job, type LaunchSpec, type Lineup, type Loader, type LogLine, type PrismInstance,
  type Session, type Settings, type Slot
} from '../shared/types.ts'
import { unzip } from './archive.ts'
import { buildArgs } from './args.ts'
import { Accounts, type Vault } from './auth.ts'
import { applyLite, chooseDir, keepRunningUnfocused, prepareClientDir, shareAlts } from './clients.ts'
import { downloadAll, type Download } from './download.ts'
import { exists, KeyedMutex, newId, readJson, remove, sleep, writeAtomic } from './fsx.ts'
import { diagnose, LogParser, milestones, Tail } from './gamelog.ts'
import { ensureJava, windowless } from './java.ts'
import { ensureLoader, forgetLoader } from './loaders.ts'
import { refreshLinks, syncMods } from './mods.ts'
import { Paths } from './paths.ts'
import { Players } from './players.ts'
import { tileLayout, type Platform } from './platform.ts'
import { prismExtras } from './prism.ts'
import { assetFiles, clientJar, getVanilla, libraryFiles, loggingFile, merge, type LibraryFiles, type ResolvedVersion } from './versions.ts'

const LOG_LINES = 6000
const KEEP_DONE = 12
const MAX_RELAUNCH = 3
const RELAUNCH_WINDOW = 10 * 60_000

export interface Prepared {
  version: ResolvedVersion
  libs: LibraryFiles
  java: string
  assets: { finish: (gameDir: string) => Promise<string> }
  logging?: { argument: string; path: string }
  jar?: string
}
export type Report = (progress: number, note: string) => void

/** What a session needs while it lives, beyond what the interface sees. */
interface Live {
  seat: LaunchSpec
  batch: string
  dir?: string
  parser: LogParser
  tail: Tail
  lines: LogLine[]
  n: number
  stopAsked: boolean
  crashReport?: string
  /** Log line at which the game was up. Whatever it complained about before that did not stop it. */
  readyAt?: number
  cpuMs?: number
  cpuAt?: number
  /** Times of earlier automatic relaunches in this chain. */
  history: number[]
  mc: string
  loader: string
}

interface Persisted {
  session: Session
  seat: Live['seat']
  mc: string
  loader: string
  ended?: boolean
}

interface SavedState {
  lineup?: Lineup
  /** Version 1.0.0 had lists of accounts instead. */
  crews?: { id: string; seats: { accountId: string; instanceId: string; lite: boolean; relaunch: boolean; enabled: boolean }[] }[]
  activeCrewId?: string
  settings: Partial<Settings>
}

export interface EngineOptions {
  root: string
  vault: Vault
  platform: Platform
  version?: string
  encryptedStorage?: boolean
  onChange?: () => void
  onLog?: (sessionId: string, lines: LogLine[]) => void
  onSession?: (session: Session, event: 'ready' | 'crashed' | 'failed') => void
}

export type InstancePatch = Partial<
  Pick<Instance, 'name' | 'memoryMb' | 'jvmArgs' | 'javaPath' | 'width' | 'height' | 'settingsMode' | 'links' | 'loader' | 'mcVersion'>
>

export class Engine {
  readonly paths: Paths
  readonly accounts: Accounts
  private instances = new Map<string, Instance>()
  private lineup: Lineup = { instanceId: '', accountId: '', slots: [] }
  private players: Players
  settings: Settings = { ...DEFAULT_SETTINGS }
  private sessions: Session[] = []
  private live = new Map<string, Live>()
  private jobs: Job[] = []
  private installs = new Map<string, { promise: Promise<Prepared>; listeners: Set<Report>; last: [number, string] }>()
  private queue: Session[] = []
  private pumping = false
  private lastStarted: Session | undefined
  private lock = new KeyedMutex()
  private timers: NodeJS.Timeout[] = []
  private readyLines: Record<string, number> = {}
  private disposed = false
  /** First wait before an automatic relaunch. Doubles each time. */
  protected relaunchDelay = 5000

  constructor(private opts: EngineOptions) {
    this.paths = new Paths(opts.root)
    this.players = new Players(path.join(this.paths.cache, 'players.json'))
    this.accounts = new Accounts(path.join(opts.root, 'accounts.json'), opts.vault, () => this.changed())
  }

  // ---------------------------------------------------------------- state

  async open() {
    const p = this.paths
    for (const d of [p.root, p.cache, p.instances, p.sessions]) await fs.mkdir(d, { recursive: true })
    await this.accounts.load()
    const file = path.join(p.root, 'state.json')
    let saved = await readJson<SavedState>(file)
    if (saved) await fs.copyFile(file, `${file}.bak`).catch(() => {})
    else saved = await readJson<SavedState>(`${file}.bak`)
    this.settings = { ...DEFAULT_SETTINGS, ...saved?.settings }
    const old = (saved?.crews?.find((c) => c.id === saved?.activeCrewId) ?? saved?.crews?.[0])?.seats.filter((x) => x.enabled) ?? []
    const plain: Slot = { name: '', lite: false, relaunch: false }
    this.lineup = saved?.lineup ?? {
      instanceId: old[0]?.instanceId ?? '',
      accountId: old[0]?.accountId ?? '',
      slots: old.length ? old.slice(0, MAX_GAMES).map(({ lite, relaunch }) => ({ name: '', lite, relaunch })) : [plain, plain]
    }
    this.readyLines = (await readJson<Record<string, number>>(path.join(p.cache, 'ready-lines.json'))) ?? {}
    for (const id of await fs.readdir(p.instances)) {
      const inst = await readJson<Instance>(path.join(p.instance(id), 'instance.json'))
      if (inst?.id) this.instances.set(inst.id, inst)
    }
    await this.adoptRunning()
    this.timers.push(
      setInterval(() => void this.pollLogs(), 300),
      setInterval(() => void this.pollProcesses(), 2000)
    )
    this.changed()
  }

  /** Lets go of everything. Running games are separate processes and carry on. */
  dispose() {
    this.disposed = true
    this.timers.forEach(clearInterval)
    this.opts.platform.dispose()
  }

  state(): AppState {
    return {
      instances: [...this.instances.values()].sort((a, b) => a.createdAt - b.createdAt),
      accounts: this.accounts.all(),
      lineup: this.chosen(),
      settings: this.settings,
      sessions: this.sessions,
      jobs: this.jobs,
      system: {
        platform: process.platform,
        totalMemMb: Math.round(os.totalmem() / 1048576),
        freeMemMb: Math.round(os.freemem() / 1048576),
        cores: os.cpus().length,
        dataDir: this.paths.root,
        appVersion: this.opts.version ?? 'dev',
        canArrangeWindows: this.opts.platform.canArrange,
        encryptedStorage: this.opts.encryptedStorage ?? true
      }
    }
  }

  private changed() {
    if (!this.disposed) this.opts.onChange?.()
  }

  private async save() {
    const data: SavedState = { lineup: this.lineup, settings: this.settings }
    this.changed()
    await this.lock.run('state', () => writeAtomic(path.join(this.paths.root, 'state.json'), JSON.stringify(data, null, 2)))
  }

  /** Bookkeeping that nobody waits for. A failed write here must not bring the launcher down. */
  private background(work: Promise<unknown>) {
    work.catch((e) => console.error('Background save failed:', message(e)))
  }

  private async saveInstance(inst: Instance) {
    this.changed()
    await this.lock.run(`file:${inst.id}`, () =>
      writeAtomic(path.join(this.paths.instance(inst.id), 'instance.json'), JSON.stringify(inst, null, 2))
    )
  }

  async updateSettings(patch: Partial<Settings>) {
    const s = { ...this.settings, ...patch }
    s.staggerSeconds = clamp(s.staggerSeconds, 1, 120)
    s.liteMemoryMb = clamp(s.liteMemoryMb, 512, 8192)
    s.liteFps = clamp(s.liteFps, 10, 60)
    s.downloadConcurrency = clamp(s.downloadConcurrency, 1, 64)
    this.settings = s
    await this.save()
  }

  /** The line-up, with the first instance and account standing in for ones that were never picked or are gone. */
  private chosen(): Lineup {
    const { instanceId, accountId, slots } = this.lineup
    const accounts = this.accounts.all()
    const first = [...this.instances.values()].sort((a, b) => a.createdAt - b.createdAt)[0]
    return {
      instanceId: this.instances.has(instanceId) ? instanceId : (first?.id ?? ''),
      accountId: accounts.some((a) => a.id === accountId) ? accountId : (accounts[0]?.id ?? ''),
      slots
    }
  }

  async saveLineup(lineup: Lineup) {
    this.lineup = { ...lineup, slots: lineup.slots.slice(0, MAX_GAMES) }
    for (const s of this.sessions) {
      s.name = this.nameOf(s.slot)
      const l = this.live.get(s.id)
      if (l) l.seat.name = this.lineup.slots[s.slot]?.name ?? ''
    }
    await this.save()
  }

  private nameOf(slot: number) {
    return this.lineup.slots[slot]?.name || `Game ${slot + 1}`
  }

  // ------------------------------------------------------------ instances

  instance(id: string): Instance {
    const i = this.instances.get(id)
    if (!i) throw new Error('That instance no longer exists.')
    return i
  }

  async createInstance(name: string, mcVersion: string, loader: Loader): Promise<Instance> {
    const inst: Instance = {
      id: newId(),
      name: name.trim() || `Minecraft ${mcVersion}`,
      mcVersion,
      loader,
      memoryMb: defaultMemory(),
      jvmArgs: '',
      javaPath: '',
      width: 1280,
      height: 720,
      settingsMode: 'mirror',
      links: [],
      createdAt: Date.now(),
      playedMs: 0
    }
    await fs.mkdir(this.paths.mods(inst.id), { recursive: true })
    await fs.mkdir(this.paths.mainDir(inst.id), { recursive: true })
    this.instances.set(inst.id, inst)
    await this.saveInstance(inst)
    return inst
  }

  async updateInstance(id: string, patch: InstancePatch) {
    const inst = this.instance(id)
    Object.assign(inst, patch)
    inst.name = inst.name.trim() || `Minecraft ${inst.mcVersion}`
    inst.memoryMb = clamp(inst.memoryMb, 512, 65536)
    inst.width = clamp(inst.width, 320, 7680)
    inst.height = clamp(inst.height, 240, 4320)
    await this.saveInstance(inst)
  }

  async duplicateInstance(id: string): Promise<Instance> {
    const from = this.instance(id)
    const copy: Instance = { ...structuredClone(from), id: newId(), name: `${from.name} copy`, createdAt: Date.now(), playedMs: 0, lastPlayedAt: undefined }
    const skip = new Set(['logs', 'crash-reports', 'saves', 'screenshots'].map((d) => path.join(this.paths.mainDir(id), d)))
    await fs.cp(this.paths.mods(id), this.paths.mods(copy.id), { recursive: true, preserveTimestamps: true })
    await fs.cp(this.paths.mainDir(id), this.paths.mainDir(copy.id), { recursive: true, preserveTimestamps: true, filter: (s) => !skip.has(s) })
    this.instances.set(copy.id, copy)
    await this.saveInstance(copy)
    return copy
  }

  /** `dispose` decides what happens to the files; the app sends them to the recycle bin. */
  async deleteInstance(id: string, dispose: (dir: string) => Promise<void>) {
    const inst = this.instance(id)
    if (this.sessions.some((s) => s.instanceId === id && !DONE_PHASES.includes(s.phase)))
      throw new Error(`${inst.name} has running games. Stop them first.`)
    await dispose(this.paths.instance(id))
    this.instances.delete(id)
    await this.save()
  }

  async removeAccount(id: string) {
    if (this.sessions.some((s) => s.accountId === id && !DONE_PHASES.includes(s.phase)))
      throw new Error('This account is playing right now. Stop its games first.')
    await this.accounts.remove(id)
    await this.save()
  }

  async importPrism(src: PrismInstance): Promise<Instance> {
    if (src.problem) throw new Error(src.problem)
    const extra = await prismExtras(src.path)
    const inst = await this.createInstance(src.name, src.mcVersion, src.loader)
    if (extra.memoryMb) inst.memoryMb = clamp(extra.memoryMb, 512, 65536)
    inst.jvmArgs = extra.jvmArgs
    const job = this.job(`Copying ${src.name}`)
    try {
      const mods = path.join(extra.game, 'mods')
      const skip = new Set(['logs', 'crash-reports', 'mods', '.index'])
      if (await exists(extra.game))
        await fs.cp(extra.game, this.paths.mainDir(inst.id), {
          recursive: true,
          preserveTimestamps: true,
          filter: (s) => path.dirname(s) !== extra.game || !skip.has(path.basename(s))
        })
      if (await exists(mods))
        await fs.cp(mods, this.paths.mods(inst.id), { recursive: true, preserveTimestamps: true, filter: (s) => path.basename(s) !== '.index' })
      job.done()
    } catch (e) {
      job.fail(e)
      this.instances.delete(inst.id)
      await remove(this.paths.instance(inst.id)).catch(() => {})
      this.changed()
      throw e
    }
    await this.saveInstance(inst)
    return inst
  }

  /** Copies linked builds into the library now, so they show up in the mod list. */
  async refreshLinks(id: string) {
    const inst = this.instance(id)
    await this.lock.run(`dir:${id}`, () => refreshLinks(this.paths, inst))
    await this.saveInstance(inst)
  }

  private job(label: string) {
    const j: Job = { id: newId(), label, progress: 0 }
    this.jobs = [...this.jobs, j]
    this.changed()
    const drop = () => {
      this.jobs = this.jobs.filter((x) => x !== j)
      this.changed()
    }
    return {
      report: (progress: number, note: string) => {
        j.progress = progress
        j.label = `${label}: ${note}`
        this.changed()
      },
      done: drop,
      fail: (e: unknown) => {
        j.error = message(e)
        j.label = label
        this.changed()
      }
    }
  }
  dismissJob(id: string) {
    this.jobs = this.jobs.filter((j) => j.id !== id)
    this.changed()
  }

  /** Downloads everything an instance needs, so that the first launch does not have to. */
  async install(id: string, repair = false) {
    const inst = this.instance(id)
    if (repair && this.sessions.some((s) => s.instanceId === id && LIVE_PHASES.includes(s.phase)))
      throw new Error('Stop this instance’s games before repairing it.')
    const job = this.job(`${repair ? 'Repairing' : 'Getting'} ${inst.name}${repair ? '' : ' ready'}`)
    try {
      if (repair) await forgetLoader(this.paths, inst.mcVersion, inst.loader)
      await this.prepare(inst, (p, n) => job.report(p, n), repair)
      job.done()
    } catch (e) {
      job.fail(e)
    }
  }

  // ---------------------------------------------------------- preparation

  /** Games that start together and need the same version share one install and all see its progress. */
  private prepare(inst: Instance, report: Report, deep = false): Promise<Prepared> {
    const key = [inst.mcVersion, inst.loader.kind, inst.loader.version, inst.javaPath, deep].join('|')
    let run = this.installs.get(key)
    if (!run) {
      const listeners = new Set<Report>()
      const entry = { listeners, last: [0, 'Checking files'] as [number, string], promise: undefined as never as Promise<Prepared> }
      entry.promise = this.doPrepare(
        structuredClone(inst),
        (p, n) => {
          entry.last = [p, n]
          listeners.forEach((l) => l(p, n))
        },
        deep
      ).finally(() => this.installs.delete(key))
      this.installs.set(key, entry)
      run = entry
    }
    run.listeners.add(report)
    report(...run.last)
    return run.promise.finally(() => run.listeners.delete(report))
  }

  protected async doPrepare(inst: Instance, report: Report, deep: boolean): Promise<Prepared> {
    const p = this.paths
    report(0.02, `Checking Minecraft ${inst.mcVersion}`)
    const vanilla = await getVanilla(p, inst.mcVersion)
    const major = vanilla.javaVersion?.majorVersion ?? 8
    const java = () => ensureJava(p, major, (n) => report(0.06, n))
    const jar = clientJar(p, { ...vanilla, mcVersion: vanilla.id, legacyLog4j: false })
    // Loader installers patch the game jar, so it has to be there before they run.
    if (jar) await downloadAll([jar], 1)
    const loader = await ensureLoader(p, inst.mcVersion, inst.loader, java, (n) => report(0.1, n))
    const version = merge(vanilla, loader)
    const libs = libraryFiles(p, version)
    const log = loggingFile(p, version)
    report(0.15, 'Checking files')
    const assets = await assetFiles(p, version)
    const all: Download[] = [...(jar ? [jar] : []), ...libs.downloads, ...(log ? [log] : []), ...assets.downloads]
    await downloadAll(
      all,
      this.settings.downloadConcurrency,
      (done, total) => total && report(0.15 + (0.75 * done) / total, `Downloading files, ${done} of ${total}`),
      deep
    )
    for (const f of [...libs.classpath, ...libs.natives.map((n) => n.file)])
      if (!(await exists(f))) throw new Error(`${path.basename(f)} is missing after the install. Use Repair on ${inst.name}.`)
    const exe = inst.javaPath || (await java())
    if (!(await exists(exe))) throw new Error(`There is no Java at ${exe}. Clear the Java path in the instance settings.`)
    report(1, 'Files ready')
    return { version, libs, java: exe, assets, logging: log, jar: jar?.path }
  }

  // ------------------------------------------------------------- launching

  /** Starts places of the line-up. The ones that are up already are left alone. */
  play(slots: number[]) {
    const { instanceId, accountId, slots: all } = this.chosen()
    const free = slots.filter((n) => all[n] && !this.sessions.some((s) => s.slot === n && !this.done(s)))
    for (const s of this.sessions.filter((x) => free.includes(x.slot))) void this.dismiss(s.id)
    this.launch(free.map((slot) => ({ ...all[slot]!, slot, instanceId, accountId })))
  }

  /** Queues games. They start one after another; one failing does not hold up the rest. */
  launch(seats: LaunchSpec[]): string[] {
    const batch = newId()
    const made = seats.map((seat) => this.enqueue(seat, batch, 0, []))
    void this.pump()
    return made.map((s) => s.id)
  }

  private enqueue(seat: Live['seat'], batch: string, attempt: number, history: number[]): Session {
    const inst = this.instance(seat.instanceId)
    const account = this.accounts.get(seat.accountId)
    if (!account) throw new Error('That account is no longer in the launcher.')
    const s: Session = {
      id: newId(),
      instanceId: inst.id,
      instanceName: inst.name,
      slot: seat.slot,
      name: seat.name || this.nameOf(seat.slot),
      accountId: account.id,
      accountName: account.name,
      player: account.name,
      playerSkin: account.skin,
      lite: seat.lite,
      relaunch: seat.relaunch,
      phase: 'queued',
      progress: 0,
      note: 'Waiting for its turn',
      queuedAt: Date.now(),
      memoryMb: seat.lite ? Math.min(this.settings.liteMemoryMb, inst.memoryMb) : inst.memoryMb,
      responding: true,
      attempt,
      adopted: false
    }
    this.live.set(s.id, {
      seat: { ...seat },
      batch,
      parser: new LogParser(),
      tail: new Tail(this.logFile(s.id)),
      lines: [],
      n: 0,
      stopAsked: false,
      history,
      mc: inst.mcVersion,
      loader: inst.loader.kind
    })
    this.sessions = [...this.sessions, s]
    this.queue.push(s)
    this.trim()
    this.changed()
    return s
  }

  private logFile(id: string) {
    return path.join(this.paths.session(id), 'game.log')
  }

  private async pump() {
    if (this.pumping) return
    this.pumping = true
    try {
      while (this.queue.length && !this.disposed) {
        const s = this.queue[0]!
        await this.gate(s)
        this.queue.shift()
        if (this.done(s)) continue
        try {
          await this.start(s)
          this.lastStarted = s
        } catch (e) {
          if (!this.done(s)) await this.finish(s, 'failed', message(e))
        }
      }
    } finally {
      this.pumping = false
    }
  }

  private done = (s: Session) => DONE_PHASES.includes(s.phase)

  /** Starting a game is heavy. Waiting for the last one to settle makes four starts reliable instead of four slow ones. */
  private async gate(next: Session) {
    const last = this.lastStarted
    if (!last) return
    const byTime = this.settings.stagger === 'delay'
    const until = (last.startedAt ?? 0) + (byTime ? this.settings.staggerSeconds * 1000 : 120_000)
    while (Date.now() < until && !this.done(next) && !this.disposed) {
      if (!byTime && (last.phase === 'ready' || last.phase === 'stopping')) break
      if (this.done(last)) break
      this.update(next, { note: byTime ? `Starts in ${Math.ceil((until - Date.now()) / 1000)} s` : `Waiting for ${last.name} to finish loading` })
      await sleep(250)
    }
  }

  private update(s: Session, patch: Partial<Session>) {
    Object.assign(s, patch)
    this.changed()
  }

  private say(s: Session, text: string) {
    this.push(s.id, [{ time: new Date().toTimeString().slice(0, 8), level: 'launcher', text }])
  }

  private push(id: string, entries: Omit<LogLine, 'n'>[]) {
    const l = this.live.get(id)
    if (!l || !entries.length) return
    const lines = entries.map((e) => ({ ...e, n: ++l.n }))
    l.lines.push(...lines)
    if (l.lines.length > LOG_LINES) l.lines.splice(0, l.lines.length - LOG_LINES)
    this.opts.onLog?.(id, lines)
  }

  log(id: string): LogLine[] {
    return this.live.get(id)?.lines ?? []
  }

  private async start(s: Session) {
    const l = this.live.get(s.id)!
    const inst = this.instance(s.instanceId)
    const cancelled = () => this.done(s)

    this.update(s, { phase: 'preparing', note: 'Checking files' })
    const ready = await this.prepare(inst, (p, note) => !cancelled() && this.update(s, { progress: p * 0.42, note }))
    if (cancelled()) return
    this.update(s, { note: 'Signing in', progress: 0.44 })
    const creds = await this.accounts.credentials(s.accountId)
    if (cancelled()) return
    const account = this.accounts.get(s.accountId)!
    l.parser = new LogParser([creds.accessToken])
    this.update(s, { note: 'Setting up its game folder', progress: 0.47, accountName: creds.name, player: creds.name, playerSkin: account.skin })

    const target = await this.lock.run(`dir:${inst.id}`, async () => {
      const busy = new Set([...this.live.values()].flatMap((x) => (x.dir ? [x.dir] : [])))
      const dir = chooseDir(this.paths, inst.id, s.slot, s.lite, busy)
      l.dir = dir.dir
      if (await refreshLinks(this.paths, inst)) await this.saveInstance(inst)
      // A locked file must not keep a game from starting.
      await shareAlts(this.paths, inst.id, dir).catch((e: Error) => this.say(s, `Could not bring over the alts from the other games: ${e.message}`))
      await prepareClientDir(this.paths, inst, dir)
      await syncMods(this.paths, inst.id, dir.dir, dir.isMain)
      if (s.lite) await applyLite(dir.dir, this.settings.liteFps, inst.mcVersion)
      else if (this.settings.runUnfocused) await keepRunningUnfocused(dir.dir)
      return dir
    })
    const home = this.paths.session(s.id)
    const natives = path.join(home, 'natives')
    await fs.mkdir(natives, { recursive: true })
    for (const n of ready.libs.natives) await unzip(n.file, natives, (f) => (n.exclude.some((x) => f.startsWith(x)) ? undefined : f))
    const gameAssets = await ready.assets.finish(target.dir)
    if (cancelled()) return

    const args = buildArgs({
      sessionId: s.id,
      instance: inst,
      version: ready.version,
      creds,
      memoryMb: s.memoryMb,
      lite: s.lite,
      server: l.seat.server ?? '',
      gameDir: target.dir,
      assetsDir: this.paths.assets,
      gameAssets,
      libraryDir: this.paths.libraries,
      nativesDir: natives,
      classpath: [...ready.libs.classpath, ...(ready.jar ? [ready.jar] : [])],
      logging: ready.logging,
      cores: os.cpus().length
    })
    const exe = await windowless(ready.java)
    this.say(s, `${s.name}, ${s.accountName} on ${inst.name}: Minecraft ${inst.mcVersion}${inst.loader.kind === 'vanilla' ? '' : `, ${inst.loader.kind} ${inst.loader.version}`}, ${s.memoryMb} MB`)
    this.say(s, `Game folder: ${target.dir}`)
    this.say(s, `Java: ${exe}`)

    // Output goes to a file rather than a pipe, and the process gets its own group. Closing or crashing the
    // launcher then cannot take a game down with it, and the next launcher picks the log up again.
    const out = openSync(this.logFile(s.id), 'a')
    let child
    try {
      child = spawn(exe, args, { cwd: target.dir, detached: true, stdio: ['ignore', out, out], env: gameEnv() })
    } finally {
      closeSync(out)
    }
    const pid = await new Promise<number>((resolve, reject) => {
      child.once('error', (e) => reject(new Error(`Java did not start: ${e.message}`)))
      child.once('spawn', () => resolve(child.pid!))
    })
    child.unref()
    // Somebody pressed stop in the last moments before the process existed.
    if (cancelled()) return void process.kill(pid, 'SIGKILL')
    // Ended by a signal (out of memory on Linux, for example): no code, but certainly not a clean exit.
    child.once('exit', (code) => void this.exited(s, code ?? 137))
    if (s.lite) lowerPriority(pid)
    this.update(s, { phase: 'starting', pid, startedAt: Date.now(), gameDir: target.dir, note: 'Starting Java', progress: 0.5 })
    inst.lastPlayedAt = Date.now()
    this.background(this.saveInstance(inst))
    await this.persist(s)
  }

  private persist(s: Session, ended = false) {
    const l = this.live.get(s.id)!
    const data: Persisted = { session: s, seat: l.seat, mc: l.mc, loader: l.loader, ended }
    return writeAtomic(path.join(this.paths.session(s.id), 'session.json'), JSON.stringify(data))
  }

  // ------------------------------------------------------------- watching

  private async readLog(s: Session) {
    const l = this.live.get(s.id)
    if (!l) return
    for (;;) {
      const chunk = await l.tail.read()
      if (!chunk) return
      const entries = l.parser.feed(chunk)
      const before = l.n
      this.push(s.id, entries)
      for (const [i, e] of entries.entries()) {
        const m = milestones(e.text, l.loader, l.mc)
        if (m.crashReport) l.crashReport = m.crashReport
        if (m.player && m.player !== s.player) this.playing(s, m.player)
        if (m.connectedTo && m.connectedTo !== s.connectedTo) this.update(s, { connectedTo: m.connectedTo })
        if (m.ready && (s.phase === 'starting' || s.phase === 'loading')) this.becameReady(s, l, before + i + 1)
      }
      if (s.phase === 'starting' && l.n > 5) this.update(s, { phase: 'loading', note: 'Loading the game' })
      if (s.phase === 'loading') {
        const usual = this.readyLines[s.instanceId]
        const part = usual ? Math.min(1, l.n / usual) : 1 - Math.exp(-l.n / 150)
        this.update(s, { progress: 0.52 + 0.45 * part })
      }
    }
  }

  /** Somebody picked another alt in the game. */
  private playing(s: Session, player: string) {
    const known = this.accounts.all().find((a) => a.name.toLowerCase() === player.toLowerCase())
    this.update(s, { player, playerSkin: known?.skin })
    if (known) return
    void this.players.skin(player).then((playerSkin) => s.player === player && playerSkin && this.update(s, { playerSkin }))
  }

  private becameReady(s: Session, l: Live, line: number) {
    this.readyLines[s.instanceId] = l.n
    l.readyAt = line
    void writeAtomic(path.join(this.paths.cache, 'ready-lines.json'), JSON.stringify(this.readyLines)).catch(() => {})
    this.update(s, { phase: 'ready', progress: 1, note: 'Running' })
    if (!s.adopted) this.opts.onSession?.(s, 'ready')
    void this.maybeTile(l.batch)
  }

  private async pollLogs() {
    await Promise.all(this.sessions.filter((s) => LIVE_PHASES.includes(s.phase)).map((s) => this.readLog(s)))
  }

  private polling = false
  private async pollProcesses() {
    const list = this.sessions.filter((s) => s.pid && LIVE_PHASES.includes(s.phase))
    if (!list.length || this.polling) return
    this.polling = true
    try {
      const labels: Record<number, string> = {}
      if (this.settings.labelWindows) for (const s of list) if (s.phase === 'ready') labels[s.pid!] = `${s.name} (${s.player})`
      const stats = new Map((await this.opts.platform.poll(list.map((s) => s.pid!), labels)).map((x) => [x.pid, x]))
      const now = Date.now()
      for (const s of list) {
        const l = this.live.get(s.id)!
        const st = stats.get(s.pid!)
        if (!st) {
          // Only games from an earlier launcher run need this; the others report their own exit.
          if (s.adopted) await this.exited(s, null)
          continue
        }
        const cpu = l.cpuMs !== undefined && now > l.cpuAt! ? ((st.cpuMs - l.cpuMs) / (now - l.cpuAt!)) * 100 : undefined
        l.cpuMs = st.cpuMs
        l.cpuAt = now
        Object.assign(s, { rss: st.rss, cpu: cpu === undefined ? s.cpu : Math.max(0, cpu), responding: st.responding })
      }
      this.changed()
    } catch {
      // Numbers are nice to have. The next round tries again.
    } finally {
      this.polling = false
    }
  }

  private async exited(s: Session, code: number | null) {
    if (this.done(s)) return
    await this.readLog(s)
    const l = this.live.get(s.id)!
    if (this.done(s)) return
    s.exitCode = code
    // A game from an earlier launcher run leaves no exit code, so its log has to tell.
    const bad = code === null ? !!l.crashReport : code !== 0
    if (l.stopAsked || !bad) return this.finish(s, 'stopped', l.stopAsked ? 'Stopped' : 'Closed')
    await this.finish(s, 'crashed', code === null ? 'Crashed' : `Crashed with exit code ${code}`)
  }

  private async finish(s: Session, phase: 'stopped' | 'crashed' | 'failed', note: string) {
    const l = this.live.get(s.id)!
    this.update(s, { phase, note, endedAt: Date.now(), cpu: undefined, rss: undefined, responding: true })
    if (phase === 'failed') this.push(s.id, note.split('\n').map((text) => ({ time: '', level: 'error' as const, text })))
    if (phase === 'crashed') {
      const report = l.crashReport ? await fs.readFile(l.crashReport, 'utf8').catch(() => '') : ''
      const tail = l.lines
        .filter((x) => x.n > (l.readyAt ?? 0) && x.level !== 'warn')
        .slice(-400)
        .map((x) => x.text)
        .join('\n')
      s.diagnosis = diagnose(report) ?? diagnose(tail)
      if (!s.diagnosis && !report && l.readyAt)
        s.diagnosis = {
          title: 'It vanished without a crash report',
          detail: `The game was running and then ended without a word (${note.toLowerCase()}). Usually another program or the system closed it, or the graphics driver gave up.`
        }
      this.say(s, s.diagnosis ? `${s.diagnosis.title}. ${s.diagnosis.detail}` : note)
    }
    l.dir = undefined
    const inst = this.instances.get(s.instanceId)
    if (inst && s.startedAt) {
      inst.playedMs += s.endedAt! - s.startedAt
      this.background(this.saveInstance(inst))
    }
    if (s.startedAt) await this.persist(s, true).catch(() => {})
    await remove(path.join(this.paths.session(s.id), 'natives')).catch(() => {})
    this.changed()
    if (phase !== 'stopped') this.opts.onSession?.(s, phase)
    if (phase === 'crashed' && l.seat.relaunch && !this.disposed) this.relaunch(s, l)
    void this.maybeTile(l.batch)
  }

  private relaunch(s: Session, l: Live) {
    const recent = l.history.filter((t) => Date.now() - t < RELAUNCH_WINDOW)
    if (recent.length >= MAX_RELAUNCH) {
      this.update(s, { note: `${s.note}. Crashed ${MAX_RELAUNCH + 1} times in 10 minutes, so it stays off.` })
      return
    }
    const wait = this.relaunchDelay * 2 ** recent.length
    this.update(s, { note: `${s.note}. Starting again in ${wait / 1000} s` })
    const timer = setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== timer)
      if (l.stopAsked || !this.instances.has(s.instanceId) || !this.accounts.get(s.accountId)) return
      this.update(s, { note: s.note.replace(/\. Starting again.*$/, '. Started again') })
      this.enqueue(l.seat, l.batch, s.attempt + 1, [...recent, Date.now()])
      void this.pump()
    }, wait)
    this.timers.push(timer)
  }

  /** Drops the oldest finished sessions from the list. */
  private trim() {
    const done = this.sessions.filter(this.done)
    for (const s of done.slice(0, Math.max(0, done.length - KEEP_DONE))) void this.dismiss(s.id)
  }

  async dismiss(id: string) {
    const s = this.sessions.find((x) => x.id === id)
    if (!s || !this.done(s)) return
    const l = this.live.get(id)
    if (l) l.stopAsked = true
    this.sessions = this.sessions.filter((x) => x !== s)
    this.live.delete(id)
    this.changed()
    await remove(this.paths.session(id)).catch(() => {})
  }

  // ------------------------------------------------------------- stopping

  async stop(id: string) {
    const s = this.sessions.find((x) => x.id === id)
    const l = this.live.get(id)
    if (!s || !l) return
    l.stopAsked = true
    if (this.done(s)) {
      if (s.note.includes('Starting again')) this.update(s, { note: s.note.replace(/\. Starting again.*$/, '') })
      return
    }
    if (!s.pid) return this.finish(s, 'stopped', 'Cancelled')
    this.update(s, { phase: 'stopping', note: 'Closing' })
    const asked = await this.opts.platform.close(s.pid).catch(() => false)
    const end = Date.now() + (asked ? 20_000 : 0)
    while (Date.now() < end && !this.done(s)) await sleep(200)
    if (this.done(s)) return
    this.kill(id)
    for (let i = 0; i < 50 && !this.done(s); i++) await sleep(100)
  }

  kill(id: string) {
    const s = this.sessions.find((x) => x.id === id)
    const l = this.live.get(id)
    if (!s?.pid || !l || this.done(s)) return
    l.stopAsked = true
    try {
      process.kill(s.pid, 'SIGKILL')
    } catch {
      void this.exited(s, null)
    }
  }

  stopAll() {
    return Promise.all(this.sessions.map((s) => this.stop(s.id))).then(() => {})
  }

  // -------------------------------------------------------------- windows

  async focus(id: string) {
    const s = this.sessions.find((x) => x.id === id)
    if (s?.pid) await this.opts.platform.focus(s.pid)
  }

  /** Lays all running games out in a grid, in their order, lite ones last. */
  async tile() {
    if (!this.opts.platform.canArrange) return 0
    const list = this.sessions.filter((s) => s.phase === 'ready' && s.pid).sort((a, b) => Number(a.lite) - Number(b.lite) || a.slot - b.slot)
    const area = await this.opts.platform.workArea()
    return this.opts.platform.arrange(tileLayout(list.length, area).map((r, i) => ({ ...r, pid: list[i]!.pid! })))
  }

  private async maybeTile(batch: string) {
    if (!this.settings.tileAfterLaunch) return
    const mine = this.sessions.filter((s) => this.live.get(s.id)?.batch === batch)
    if (mine.some((s) => !this.done(s) && s.phase !== 'ready')) return
    if (mine.filter((s) => s.phase === 'ready').length < 2) return
    await this.tile().catch(() => {})
  }

  // --------------------------------------------- picking up running games

  private async adoptRunning() {
    for (const id of await fs.readdir(this.paths.sessions)) {
      const rec = await readJson<Persisted>(path.join(this.paths.session(id), 'session.json'))
      const s = rec?.session
      const running =
        !!s?.pid && !rec!.ended && (await this.opts.platform.commandLine(s.pid).catch(() => '')).includes(`phobos.session=${id}`)
      if (!running) {
        await remove(this.paths.session(id)).catch(() => {})
        continue
      }
      const l: Live = {
        seat: rec!.seat,
        batch: id,
        dir: s.gameDir,
        parser: new LogParser(),
        tail: new Tail(this.logFile(id)),
        lines: [],
        n: 0,
        stopAsked: false,
        history: [],
        mc: rec!.mc,
        loader: rec!.loader
      }
      this.live.set(id, l)
      // Version 1.0.0 did not number its games.
      if (s.slot === undefined) {
        while (this.sessions.some((x) => x.slot === (s.slot ?? 0))) s.slot = (s.slot ?? 0) + 1
        s.slot ??= 0
        l.seat = { ...l.seat, name: '', slot: s.slot }
      }
      s.name = this.nameOf(s.slot)
      s.player ??= s.accountName
      Object.assign(s, { adopted: true, phase: 'loading', note: 'Loading the game', cpu: undefined, rss: undefined })
      this.sessions.push(s)
      await this.readLog(s)
    }
    this.sessions.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
  }
}

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : lo)
const message = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  if ((e as NodeJS.ErrnoException)?.code === 'ENOSPC') return 'The disk is full.'
  return m
}

function defaultMemory() {
  const total = os.totalmem() / 1048576
  return total >= 24_000 ? 3072 : total >= 12_000 ? 2048 : 1536
}

/** Leftover Java variables from other tools change how the game starts, so it does not get to see them. */
function gameEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const k of ['_JAVA_OPTIONS', 'JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', 'CLASSPATH', 'ELECTRON_RUN_AS_NODE']) delete env[k]
  return env
}

function lowerPriority(pid: number) {
  try {
    os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
  } catch {
    // Not allowed here. It only costs smoothness.
  }
}
