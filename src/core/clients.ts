import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Account, Instance } from '../shared/types.ts'
import { exists, patient } from './fsx.ts'
import type { Paths } from './paths.ts'

/** Shared with the main folder through a link: large, and games only read them. */
const LINKED = ['resourcepacks', 'shaderpacks', 'texturepacks']
/** Belongs to one client, or is rebuilt by the game. */
const PRIVATE = new Set([
  ...LINKED, 'mods', 'saves', 'logs', 'crash-reports', 'screenshots', 'backups', 'downloads', 'server-resource-packs',
  'resources', '.mixin.out', '.fabric', '.cache', 'local', 'debug'
])
const TOO_BIG = 64 << 20

export interface ClientDir {
  dir: string
  isMain: boolean
}

/**
 * Picks the game folder for one client. Two running games never share one: that is what breaks options, logs
 * and client configs when the same instance is started twice.
 */
export function chooseDir(
  p: Paths,
  inst: Pick<Instance, 'id' | 'settingsMode' | 'homeAccountId'>,
  account: Pick<Account, 'id' | 'name' | 'kind'>,
  lite: boolean,
  busy: ReadonlySet<string>
): ClientDir {
  const main = p.mainDir(inst.id)
  const mayUseMain = inst.settingsMode === 'mirror' || !inst.homeAccountId || inst.homeAccountId === account.id
  if (!lite && mayUseMain && !busy.has(main)) return { dir: main, isMain: true }
  // An offline name and a real account can be spelled the same.
  const base = account.name + (account.kind === 'offline' ? ' (offline)' : '')
  for (let n = 1; ; n++) {
    const dir = path.join(p.clients(inst.id), n === 1 ? base : `${base} ${n}`)
    if (!busy.has(dir)) return { dir, isMain: false }
  }
}

async function copyTree(from: string, to: string): Promise<void> {
  const st = await fs.lstat(from).catch(() => undefined)
  if (!st || st.isSymbolicLink()) return
  if (st.isDirectory()) {
    await fs.mkdir(to, { recursive: true })
    for (const f of await fs.readdir(from)) await copyTree(path.join(from, f), path.join(to, f))
    return
  }
  if (!st.isFile() || st.size > TOO_BIG || /\.(log|lock|part)$/i.test(from)) return
  const have = await fs.stat(to).catch(() => undefined)
  if (have && have.size === st.size && have.mtimeMs === st.mtimeMs) return
  try {
    await patient(() => fs.copyFile(from, to), 4)
    await fs.utimes(to, st.atime, st.mtime)
  } catch (e) {
    // The main client may be holding a file open. An older copy of one file is better than no launch.
    if (!['EBUSY', 'EPERM', 'EACCES', 'ENOENT'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
  }
}

/** Gets an extra client's folder ready, with settings from the main one. */
export async function prepareClientDir(p: Paths, inst: Instance, target: ClientDir) {
  const main = p.mainDir(inst.id)
  await fs.mkdir(main, { recursive: true })
  if (target.isMain) return
  const fresh = !(await exists(target.dir))
  await fs.mkdir(target.dir, { recursive: true })
  if (fresh || inst.settingsMode === 'mirror')
    for (const f of await fs.readdir(main))
      if (!PRIVATE.has(f) && !f.startsWith('.phobos')) await copyTree(path.join(main, f), path.join(target.dir, f))
  for (const f of LINKED) {
    const to = path.join(target.dir, f)
    if (await exists(to)) continue
    await fs.mkdir(path.join(main, f), { recursive: true })
    // Junctions need no administrator rights, unlike symlinks on Windows.
    await fs.rm(to, { force: true }).catch(() => {})
    await fs.symlink(path.join(main, f), to, 'junction').catch(() => {})
  }
}

/** The cheapest picture Minecraft can draw, for clients nobody is looking at. */
export function liteOptions(text: string, fps: number, mcVersion: string): string {
  // Older versions number these, newer ones name them.
  const named = !/^1\.([0-9]|1[0-8])(\.|$)/.test(mcVersion)
  const set: Record<string, string> = {
    maxFps: String(Math.max(10, Math.round(fps / 10) * 10)),
    enableVsync: 'false',
    renderDistance: '2',
    simulationDistance: '5',
    fancyGraphics: 'false',
    graphicsMode: '0',
    graphicsPreset: '"fast"',
    ao: named ? 'false' : '0',
    renderClouds: '"false"',
    particles: '2',
    mipmapLevels: '0',
    entityShadows: 'false',
    entityDistanceScaling: '0.5',
    biomeBlendRadius: '0',
    guiScale: '1',
    fullscreen: 'false',
    pauseOnLostFocus: 'false',
    soundCategory_master: '0.0'
  }
  const old = text.split(/\r?\n/).filter(Boolean)
  const seen = new Set<string>()
  const out = old.map((line) => {
    const key = line.slice(0, line.indexOf(':'))
    if (!(key in set)) return line
    seen.add(key)
    // Keep whichever quoting this version already uses.
    const quoted = line.slice(line.indexOf(':') + 1).startsWith('"')
    const v = set[key]!.replaceAll('"', '')
    return `${key}:${quoted ? `"${v}"` : v}`
  })
  // A key the version does not know is ignored by the game, but the two graphics keys conflict across versions.
  const basics = ['maxFps', 'enableVsync', 'renderDistance', 'particles', 'mipmapLevels', 'pauseOnLostFocus', 'soundCategory_master']
  for (const k of basics) if (!seen.has(k)) out.push(`${k}:${set[k]}`)
  return out.join('\n') + '\n'
}

export async function applyLite(dir: string, fps: number, mcVersion: string) {
  const file = path.join(dir, 'options.txt')
  const text = await fs.readFile(file, 'utf8').catch(() => '')
  await fs.writeFile(file, liteOptions(text, fps, mcVersion))
}

/** Without this a client stops at the pause menu as soon as another window has focus. */
export async function keepRunningUnfocused(dir: string) {
  const file = path.join(dir, 'options.txt')
  const text = await fs.readFile(file, 'utf8').catch(() => '')
  if (/^pauseOnLostFocus:false/m.test(text)) return
  const next = /^pauseOnLostFocus:/m.test(text)
    ? text.replace(/^pauseOnLostFocus:.*$/m, 'pauseOnLostFocus:false')
    : `${text}pauseOnLostFocus:false\n`
  await fs.writeFile(file, next)
}
