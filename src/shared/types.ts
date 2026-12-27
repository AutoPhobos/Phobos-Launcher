/** Types shared by the engine, the Electron shell and the interface. */

export type LoaderKind = 'vanilla' | 'forge' | 'neoforge' | 'fabric'

export interface Loader {
  kind: LoaderKind
  /** Loader version, e.g. `14.23.5.2860`. Empty for vanilla. */
  version: string
}

/** A jar (or a build output folder) that is copied into the instance again before every launch. */
export interface LinkedBuild {
  id: string
  /** A .jar file, or a folder whose newest matching jar is used. */
  path: string
  /** File name in the mod library that this link currently owns. */
  installedAs?: string
}

export type ClientSettingsMode =
  /** Extra games take a fresh copy of the first one's settings at every launch. */
  | 'mirror'
  /** Every game keeps its own settings, copied from the first one once. */
  | 'own'

export interface Instance {
  id: string
  name: string
  mcVersion: string
  loader: Loader
  memoryMb: number
  jvmArgs: string
  /** Path to a java executable. Empty: the launcher picks and downloads the right one. */
  javaPath: string
  width: number
  height: number
  settingsMode: ClientSettingsMode
  links: LinkedBuild[]
  createdAt: number
  lastPlayedAt?: number
  /** Total play time in milliseconds, all games added together. */
  playedMs: number
}

export interface Account {
  id: string
  kind: 'microsoft' | 'offline'
  name: string
  uuid: string
  /** Microsoft sign-in has expired or was revoked. */
  needsLogin: boolean
  /** The account's skin as a data URL, once it has been fetched. */
  skin?: string
  addedAt: number
}

/** One of the games that are launched together. */
export interface Slot {
  /** Empty: "Game" and its number. */
  name: string
  /** Low graphics, low frame rate, no sound and less memory, for games that only idle or run a bot. */
  lite: boolean
  /** Start again by itself after a crash. */
  relaunch: boolean
}

/** What the launch button starts: one instance, as often as there are slots. Alts are picked inside the games. */
export interface Lineup {
  instanceId: string
  accountId: string
  slots: Slot[]
}
export const MAX_GAMES = 12

export interface LaunchSpec extends Slot {
  instanceId: string
  accountId: string
  /** Place in the line-up, from 0. It decides the game folder, so a game finds its own settings again. */
  slot: number
  /** `host` or `host:port` to join right away. */
  server?: string
}

export type SessionPhase =
  | 'queued'
  | 'preparing'
  | 'starting'
  | 'loading'
  | 'ready'
  | 'stopping'
  | 'stopped'
  | 'crashed'
  | 'failed'

export const LIVE_PHASES: readonly SessionPhase[] = ['starting', 'loading', 'ready', 'stopping']
export const DONE_PHASES: readonly SessionPhase[] = ['stopped', 'crashed', 'failed']

export interface Diagnosis {
  title: string
  detail: string
}

export interface Session {
  id: string
  instanceId: string
  instanceName: string
  slot: number
  name: string
  /** The account it was launched with. */
  accountId: string
  accountName: string
  /** Who is signed in right now, which changes when an alt is picked in the game. */
  player: string
  playerSkin?: string
  lite: boolean
  relaunch: boolean
  phase: SessionPhase
  /** 0..1 across the whole launch. */
  progress: number
  /** What is happening, in words. */
  note: string
  pid?: number
  queuedAt: number
  startedAt?: number
  endedAt?: number
  exitCode?: number | null
  memoryMb: number
  /** Resident memory in bytes. */
  rss?: number
  /** Percent of one core. */
  cpu?: number
  responding: boolean
  /** Server the client last connected to, from its log. */
  connectedTo?: string
  /** Automatic relaunches that led to this session. */
  attempt: number
  gameDir?: string
  diagnosis?: Diagnosis
  /** Picked up from an earlier run of the launcher. */
  adopted: boolean
}

export type StaggerMode = 'ready' | 'delay'

export interface Settings {
  stagger: StaggerMode
  staggerSeconds: number
  tileAfterLaunch: boolean
  labelWindows: boolean
  /** Stops games from opening the pause menu when another window has focus. */
  runUnfocused: boolean
  liteMemoryMb: number
  liteFps: number
  keepInTray: boolean
  calmMotion: boolean
  /** Azure application (client) id. Empty: the built-in sign-in window. */
  azureClientId: string
  downloadConcurrency: number
  /** Install new versions of the launcher when it opens. */
  autoUpdate: boolean
}

export interface UpdateState {
  /** `off`: this build cannot update itself. `manual`: there is a new version, but it has to be downloaded by hand. */
  phase: 'off' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'installing' | 'manual' | 'failed'
  version?: string
  /** 0..1 */
  progress?: number
  /** The launcher is just being opened and waits for this. */
  opening?: boolean
}

export interface Job {
  id: string
  label: string
  progress: number
  error?: string
}

export interface AppState {
  instances: Instance[]
  accounts: Account[]
  lineup: Lineup
  settings: Settings
  sessions: Session[]
  jobs: Job[]
  system: SystemInfo
}

export interface SystemInfo {
  platform: string
  totalMemMb: number
  freeMemMb: number
  cores: number
  dataDir: string
  appVersion: string
  canArrangeWindows: boolean
  encryptedStorage: boolean
}

export interface LogLine {
  n: number
  time: string
  level: 'info' | 'warn' | 'error' | 'debug' | 'launcher'
  text: string
}

export interface ModFile {
  file: string
  name: string
  version: string
  enabled: boolean
  size: number
  linkId?: string
}

export interface McVersionInfo {
  id: string
  type: string
  releaseTime: string
}

export interface LoaderVersionInfo {
  version: string
  recommended: boolean
}

export interface PrismInstance {
  path: string
  name: string
  mcVersion: string
  loader: Loader
  problem?: string
}

export interface ServerStatus {
  ok: boolean
  online?: number
  max?: number
  latencyMs?: number
  version?: string
  error?: string
}

export interface DevicePrompt {
  userCode: string
  url: string
}

export const DEFAULT_SETTINGS: Settings = {
  stagger: 'ready',
  staggerSeconds: 8,
  tileAfterLaunch: true,
  labelWindows: true,
  runUnfocused: true,
  liteMemoryMb: 1024,
  liteFps: 20,
  keepInTray: true,
  calmMotion: false,
  azureClientId: '',
  downloadConcurrency: 24,
  autoUpdate: true
}
