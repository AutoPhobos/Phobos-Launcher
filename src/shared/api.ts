import type {
  Account, AppState, DevicePrompt, Instance, Lineup, LinkedBuild, Loader, LoaderKind, LoaderVersionInfo, LogLine, McVersionInfo,
  ModFile, PrismInstance, ServerStatus, Settings, UpdateState
} from './types.ts'

export type InstanceEdit = Partial<
  Pick<Instance, 'name' | 'memoryMb' | 'jvmArgs' | 'javaPath' | 'width' | 'height' | 'settingsMode' | 'loader' | 'mcVersion'>
>
export type FolderKind = 'instance' | 'mods' | 'game' | 'client' | 'data' | 'licenses'

/** Everything the interface can ask the main process to do. */
export interface Api {
  getState(): Promise<AppState>

  /** Starts these places of the line-up. The ones that are up already are left alone. */
  play(slots: number[]): Promise<void>
  stop(id: string): Promise<void>
  kill(id: string): Promise<void>
  stopAll(): Promise<void>
  dismiss(id: string): Promise<void>
  focus(id: string): Promise<void>
  tile(): Promise<number>
  log(id: string): Promise<LogLine[]>
  saveLog(id: string): Promise<string | undefined>

  saveLineup(lineup: Lineup): Promise<void>
  updateSettings(patch: Partial<Settings>): Promise<void>

  createInstance(name: string, mc: string, loader: Loader): Promise<Instance>
  updateInstance(id: string, patch: InstanceEdit): Promise<void>
  duplicateInstance(id: string): Promise<Instance>
  deleteInstance(id: string): Promise<boolean>
  installInstance(id: string, repair: boolean): Promise<void>
  dismissJob(id: string): Promise<void>
  mcVersions(): Promise<McVersionInfo[]>
  loaderVersions(kind: LoaderKind, mc: string): Promise<LoaderVersionInfo[]>
  pickJava(id: string): Promise<void>

  mods(id: string): Promise<ModFile[]>
  pickMods(id: string): Promise<void>
  addMods(id: string, paths: string[]): Promise<void>
  toggleMod(id: string, file: string, on: boolean): Promise<void>
  removeMod(id: string, file: string): Promise<void>
  linkBuild(id: string, kind: 'file' | 'folder'): Promise<LinkedBuild | undefined>
  unlinkBuild(id: string, linkId: string): Promise<void>

  loginMicrosoft(): Promise<Account | undefined>
  cancelLogin(): Promise<void>
  addOffline(name: string): Promise<Account>
  removeAccount(id: string): Promise<void>

  findPrism(pick: boolean): Promise<PrismInstance[]>
  importPrism(src: PrismInstance): Promise<Instance>

  getUpdate(): Promise<UpdateState>
  checkUpdate(): Promise<void>
  /** Restarts into the new version, or opens its page where the launcher cannot replace itself. */
  installUpdate(): Promise<void>
  /** Opens the launcher without waiting for the new version. */
  skipUpdate(): Promise<void>

  ping(address: string): Promise<ServerStatus>
  openFolder(kind: FolderKind, id?: string): Promise<void>
  openUrl(url: string): Promise<void>
}

export interface Events {
  state: AppState
  log: { id: string; lines: LogLine[] }
  device: DevicePrompt | null
  update: UpdateState
}

export interface Bridge {
  /** Failures come back as values, because Electron wraps thrown errors in its own wording. */
  call(name: keyof Api, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>
  on<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): () => void
  pathOf(file: File): string
}
