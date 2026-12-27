import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { Instance, ModFile } from '../shared/types.ts'
import { readEntries } from './archive.ts'
import { exists, newId, patient, readJson, safeJoin, writeAtomic } from './fsx.ts'
import type { Paths } from './paths.ts'

const JAR = /\.(jar|zip|litemod)$/i
const OFF = '.disabled'
const LEDGER = '.phobos-mods.json'

async function identify(file: string): Promise<{ name?: string; version?: string }> {
  try {
    const names = ['mcmod.info', 'fabric.mod.json', 'META-INF/mods.toml', 'META-INF/neoforge.mods.toml']
    const found = await readEntries(file, names, 1 << 20)
    const text = (n: string) => found.get(n)?.toString('utf8')
    // Mod authors leave raw line breaks inside strings, which JSON does not allow.
    const parse = (s: string) => JSON.parse(s.replace(/[\r\n\t]+/g, ' ')) as unknown
    if (text('fabric.mod.json')) {
      const j = parse(text('fabric.mod.json')!) as { name?: string; id?: string; version?: string }
      return { name: j.name ?? j.id, version: j.version }
    }
    if (text('mcmod.info')) {
      const j = parse(text('mcmod.info')!) as { modList?: unknown[] } | unknown[]
      const m = (Array.isArray(j) ? j[0] : j.modList?.[0]) as { name?: string; version?: string } | undefined
      return { name: m?.name, version: m?.version }
    }
    const toml = text('META-INF/neoforge.mods.toml') ?? text('META-INF/mods.toml')
    if (toml) {
      const get = (k: string) => new RegExp(`^\\s*${k}\\s*=\\s*["']([^"']+)["']`, 'm').exec(toml)?.[1]
      return { name: get('displayName'), version: get('version') }
    }
  } catch {
    // Not a readable zip. The file name has to do.
  }
  return {}
}

const known = new Map<string, { name?: string; version?: string }>()

export async function listMods(p: Paths, inst: Instance): Promise<ModFile[]> {
  const dir = p.mods(inst.id)
  const out: ModFile[] = []
  for (const file of await fs.readdir(dir).catch(() => [] as string[])) {
    const base = file.endsWith(OFF) ? file.slice(0, -OFF.length) : file
    if (!JAR.test(base)) continue
    const full = path.join(dir, file)
    const st = await fs.stat(full).catch(() => undefined)
    if (!st?.isFile()) continue
    const key = `${full}|${st.size}|${st.mtimeMs}`
    const id = known.get(key) ?? (await identify(full))
    known.set(key, id)
    const version = id.version && !id.version.includes('${') && !id.version.includes('@') ? id.version : ''
    out.push({
      file,
      name: id.name || base.replace(JAR, ''),
      version,
      enabled: file === base,
      size: st.size,
      linkId: inst.links.find((l) => l.installedAs === base)?.id
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export async function addMods(p: Paths, id: string, files: string[]) {
  const dir = p.mods(id)
  await fs.mkdir(dir, { recursive: true })
  for (const f of files) {
    if (!JAR.test(f)) throw new Error(`${path.basename(f)} is not a mod file. Add .jar, .zip or .litemod files.`)
    await replaceFile(f, path.join(dir, path.basename(f)))
  }
}

export async function toggleMod(p: Paths, id: string, file: string, enabled: boolean) {
  const from = safeJoin(p.mods(id), file)
  const base = file.endsWith(OFF) ? file.slice(0, -OFF.length) : file
  const to = safeJoin(p.mods(id), enabled ? base : base + OFF)
  if (from !== to) await patient(() => fs.rename(from, to))
}

export async function removeMod(p: Paths, id: string, file: string) {
  await patient(() => fs.rm(safeJoin(p.mods(id), file)))
}

async function replaceFile(from: string, to: string) {
  const tmp = `${to}.${newId()}.part`
  try {
    await fs.copyFile(from, tmp)
    const st = await fs.stat(from)
    await fs.utimes(tmp, st.atime, st.mtime)
    await patient(() => fs.rename(tmp, to))
  } finally {
    await fs.rm(tmp, { force: true })
  }
}

/** The jar a linked path points at right now: the file itself, or the newest real build in the folder. */
export async function newestBuild(target: string): Promise<string> {
  const st = await fs.stat(target).catch(() => undefined)
  if (!st) throw new Error(`The linked build ${target} does not exist.`)
  if (st.isFile()) return target
  let best: { file: string; at: number } | undefined
  for (const f of await fs.readdir(target)) {
    if (!/\.jar$/i.test(f) || /-(sources|javadoc|dev|slim|api|unoptimized)\.jar$/i.test(f)) continue
    const at = (await fs.stat(path.join(target, f))).mtimeMs
    if (!best || at > best.at) best = { file: path.join(target, f), at }
  }
  if (!best) throw new Error(`There is no .jar in the linked folder ${target}.`)
  return best.file
}

/** Brings linked builds into the library. Returns true when the instance record changed. */
export async function refreshLinks(p: Paths, inst: Instance): Promise<boolean> {
  const dir = p.mods(inst.id)
  let changed = false
  for (const link of inst.links) {
    const src = await newestBuild(link.path)
    const name = path.basename(src)
    const to = path.join(dir, name)
    if (link.installedAs !== name && link.installedAs) {
      // Switched off stays switched off, under the new file name.
      const wasOff = await exists(path.join(dir, link.installedAs + OFF))
      await fs.rm(path.join(dir, link.installedAs), { force: true })
      await fs.rm(path.join(dir, link.installedAs + OFF), { force: true })
      if (wasOff) await fs.writeFile(to + OFF, '')
    }
    if (link.installedAs !== name) {
      link.installedAs = name
      changed = true
    }
    const target = (await exists(to + OFF)) ? to + OFF : to
    const [a, b] = await Promise.all([fs.stat(src), fs.stat(target).catch(() => undefined)])
    if (!b || a.size !== b.size || Math.abs(a.mtimeMs - b.mtimeMs) > 2) {
      await fs.mkdir(dir, { recursive: true })
      await replaceFile(src, target)
    }
  }
  return changed
}

async function tree(dir: string, rel = ''): Promise<Map<string, { size: number; mtimeMs: number }>> {
  const out = new Map<string, { size: number; mtimeMs: number }>()
  for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) for (const [k, v] of await tree(dir, r)) out.set(k, v)
    else if (e.isFile()) {
      const st = await fs.stat(path.join(dir, r))
      out.set(r, { size: st.size, mtimeMs: st.mtimeMs })
    }
  }
  return out
}

/**
 * Copies the library into one client's game folder. Copies rather than links: Windows locks a jar that a
 * running game has open under every name it has, and the point of the library is that it is never locked.
 *
 * A jar that somebody put into the main game folder by hand is moved into the library instead of deleted.
 */
export async function syncMods(p: Paths, id: string, gameDir: string, isMain: boolean) {
  const lib = p.mods(id)
  const dest = path.join(gameDir, 'mods')
  await fs.mkdir(lib, { recursive: true })
  await fs.mkdir(dest, { recursive: true })
  const ledgerFile = path.join(gameDir, LEDGER)
  const placed = new Set((await readJson<string[]>(ledgerFile)) ?? [])

  if (isMain)
    for (const f of await fs.readdir(dest)) {
      if (!JAR.test(f) || placed.has(f) || (await exists(path.join(lib, f)))) continue
      if ((await fs.stat(path.join(dest, f))).isFile()) await replaceFile(path.join(dest, f), path.join(lib, f))
    }

  const want = await tree(lib)
  for (const f of want.keys()) if (f.endsWith(OFF) || f.endsWith('.part')) want.delete(f)
  const have = await tree(dest)
  for (const [f, w] of want) {
    const h = have.get(f)
    if (h && h.size === w.size && Math.abs(h.mtimeMs - w.mtimeMs) <= 2) continue
    await fs.mkdir(path.dirname(path.join(dest, f)), { recursive: true })
    await replaceFile(path.join(lib, f), path.join(dest, f))
  }
  for (const f of have.keys()) {
    // Only mods are ours to remove. Folders and data files that mods write next to themselves stay.
    if (!want.has(f) && (placed.has(f) || (JAR.test(f) && !f.includes('/')))) await patient(() => fs.rm(path.join(dest, f), { force: true }))
  }
  await writeAtomic(ledgerFile, JSON.stringify([...want.keys()]))
}
