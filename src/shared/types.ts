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
  /** Extra clients take a fresh copy of the main client's settings at every launch. */
  | 'mirror'
  /** Every account keeps its own settings, copied from the main client once. */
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
  /** The account that owns the main game folder when settingsMode is `own`. */
  homeAccountId?: string
  links: LinkedBuild[]
  createdAt: number
  lastPlayedAt?: number
  /** Total play time in milliseconds, all clients added together. */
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

/** One client in a crew: who plays, with what, and where. */
export interface Seat {
  id: string
  accountId: string
  instanceId: string
  /** `host` or `host:port`. Empty: start in the main menu. */
  server: string
  /** Low graphics, low frame rate, no sound and less memory, for clients that only idle or run a bot. */
  lite: boolean
  /** Start again by itself after a crash. */
  relaunch: boolean
  enabled: boolean
}

export interface Crew {
  id: string
  name: string
  seats: Seat[]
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
  accountId: string
  accountName: string
  server: string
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
  /** Stops clients from opening the pause menu when another window has focus. */
  runUnfocused: boolean
  liteMemoryMb: number
  liteFps: number
  keepInTray: boolean
  calmMotion: boolean
  /** Azure application (client) id. Empty: the built-in sign-in window. */
  azureClientId: string
  downloadConcurrency: number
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
  crews: Crew[]
  activeCrewId: string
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
  downloadConcurrency: 24
}
