import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { McVersionInfo } from '../shared/types.ts'
import { getJson, withRetry, request, type Download } from './download.ts'
import { readJson, writeAtomic } from './fsx.ts'
import type { Paths } from './paths.ts'

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const LIBRARIES = 'https://libraries.minecraft.net/'

export type OsName = 'windows' | 'linux' | 'osx'
export interface Host {
  os: OsName
  arch: string
}
export const HOST: Host = {
  os: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux',
  arch: process.arch
}

export interface Rule {
  action: 'allow' | 'disallow'
  os?: { name?: string; arch?: string; version?: string }
  features?: Record<string, boolean>
}
interface Artifact {
  path?: string
  url: string
  sha1?: string
  size?: number
}
export interface Library {
  name: string
  url?: string
  sha1?: string
  size?: number
  rules?: Rule[]
  natives?: Partial<Record<OsName, string>>
  extract?: { exclude?: string[] }
  downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> }
}
export type Arg = string | { rules: Rule[]; value: string | string[] }
interface Logging {
  client?: { argument: string; file: { id: string; sha1: string; size: number; url: string }; type: string }
}
export interface VersionJson {
  id: string
  type?: string
  inheritsFrom?: string
  mainClass: string
  minecraftArguments?: string
  arguments?: { game?: Arg[]; jvm?: Arg[] }
  libraries: Library[]
  assetIndex?: { id: string; url: string; sha1: string; size: number }
  assets?: string
  downloads?: { client?: { url: string; sha1: string; size: number } }
  javaVersion?: { component: string; majorVersion: number }
  logging?: Logging
}
/** A version with its parent folded in. */
export interface ResolvedVersion extends VersionJson {
  mcVersion: string
  legacyLog4j: boolean
}

interface Manifest {
  latest: { release: string; snapshot: string }
  versions: (McVersionInfo & { url: string; sha1: string })[]
}

let manifestAt = 0
let manifest: Manifest | undefined
export async function getManifest(p: Paths): Promise<Manifest> {
  if (manifest && Date.now() - manifestAt < 10 * 60_000) return manifest
  const file = path.join(p.cache, 'versions.json')
  try {
    manifest = await getJson<Manifest>(MANIFEST)
    await writeAtomic(file, JSON.stringify(manifest))
  } catch (e) {
    // Offline: the list from last time is enough to launch anything already installed.
    const old = await readJson<Manifest>(file)
    if (!old) throw e
    manifest = old
  }
  manifestAt = Date.now()
  return manifest
}

export async function getVanilla(p: Paths, id: string): Promise<VersionJson> {
  const file = path.join(p.versions, id, `${id}.json`)
  const have = await readJson<VersionJson>(file)
  if (have?.mainClass) return have
  const entry = (await getManifest(p)).versions.find((v) => v.id === id)
  if (!entry) throw new Error(`Mojang has no Minecraft version called ${id}`)
  const text = await withRetry(async () => (await request(entry.url)).text())
  const json = JSON.parse(text) as VersionJson
  await writeAtomic(file, text)
  return json
}

export function allowed(rules: Rule[] | undefined, features: Record<string, boolean> = {}, host: Host = HOST): boolean {
  if (!rules?.length) return true
  let ok = false
  for (const r of rules) {
    let match = true
    if (r.os?.name && r.os.name !== host.os) match = false
    if (r.os?.arch && r.os.arch !== (host.arch === 'ia32' ? 'x86' : host.arch)) match = false
    if (r.os?.version && host.os === 'windows' && !new RegExp(r.os.version).test('10.0')) match = false
    else if (r.os?.version && host.os !== 'windows') match = false
    for (const [k, want] of Object.entries(r.features ?? {})) if ((features[k] ?? false) !== want) match = false
    if (match) ok = r.action === 'allow'
  }
  return ok
}

/** `group:artifact:version[:classifier][@ext]` to a repository path. */
export function mavenPath(name: string): string {
  const [coords = '', ext = 'jar'] = name.split('@')
  const [group = '', artifact = '', version = '', classifier] = coords.split(':')
  return `${group.replaceAll('.', '/')}/${artifact}/${version}/${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`
}

const libraryKey = (l: Library) => {
  const [g, a, , c] = l.name.split('@')[0]!.split(':')
  return `${g}:${a}:${c ?? ''}${l.natives ? ':natives' : ''}`
}

function olderThan(version: string, major: number, minor: number) {
  const [a = 0, b = 0] = version.split('.').map((x) => parseInt(x, 10) || 0)
  return a < major || (a === major && b < minor)
}

export function merge(parent: VersionJson, child: VersionJson | undefined, host: Host = HOST): ResolvedVersion {
  const libs = new Map<string, Library>()
  // The loader's own libraries win over Mojang's older copies of the same artifact.
  for (const l of [...(child?.libraries ?? []), ...parent.libraries]) {
    if (!allowed(l.rules, {}, host)) continue
    const k = libraryKey(l)
    if (!libs.has(k)) libs.set(k, l)
  }
  const libraries = [...libs.values()]
  const log4j = libraries.find((l) => l.name.startsWith('org.apache.logging.log4j:log4j-core:'))?.name.split(':')[2]
  const legacyLog4j = !!log4j && log4j.startsWith('2.') && olderThan(log4j, 2, 15)
  const own = child?.logging?.client
  return {
    ...parent,
    id: child?.id ?? parent.id,
    mcVersion: parent.id,
    mainClass: child?.mainClass ?? parent.mainClass,
    minecraftArguments: child?.minecraftArguments ?? parent.minecraftArguments,
    arguments:
      parent.arguments || child?.arguments
        ? {
            game: [...(parent.arguments?.game ?? []), ...(child?.arguments?.game ?? [])],
            jvm: [...(parent.arguments?.jvm ?? []), ...(child?.arguments?.jvm ?? [])]
          }
        : undefined,
    libraries,
    javaVersion: child?.javaVersion ?? parent.javaVersion,
    // Forge opts out of Mojang's logging file. That is fine with a fixed log4j, but with an old one
    // the file is what blocks Log4Shell, which any player on a public server could use through chat.
    logging: own ? child!.logging : !child?.logging || legacyLog4j ? parent.logging : undefined,
    legacyLog4j
  }
}

/** Old loader files name repositories that have moved, or use plain http. */
export function currentRepo(url: string): string {
  return url
    .replace(/^http:\/\//, 'https://')
    .replace('https://files.minecraftforge.net/maven', 'https://maven.minecraftforge.net')
    .replace(/\/?$/, '/')
}

/** Older version files point at a retired host. The same objects live on the current one. */
const mojang = (url: string) => url.replace('https://launcher.mojang.com/', 'https://piston-data.mojang.com/')

export interface LibraryFiles {
  classpath: string[]
  natives: { file: string; exclude: string[] }[]
  downloads: Download[]
}

export function libraryFiles(p: Paths, v: ResolvedVersion, host: Host = HOST): LibraryFiles {
  const out: LibraryFiles = { classpath: [], natives: [], downloads: [] }
  const add = (a: Artifact, rel: string, base?: string) => {
    const file = path.join(p.libraries, ...rel.split('/'))
    // An empty url marks a file the installer already placed on disk.
    const url = a.url || (base ? currentRepo(base) + rel : '')
    if (url) out.downloads.push({ url, path: file, sha1: a.sha1, size: a.size })
    return file
  }
  for (const l of v.libraries) {
    const classifier = l.natives?.[host.os]?.replace('${arch}', host.arch === 'ia32' ? '32' : '64')
    if (l.natives) {
      const n = classifier ? l.downloads?.classifiers?.[classifier] : undefined
      if (n) out.natives.push({ file: add(n, n.path ?? mavenPath(`${l.name}:${classifier}`)), exclude: l.extract?.exclude ?? [] })
      else if (classifier && !l.downloads) {
        const rel = mavenPath(`${l.name}:${classifier}`)
        out.natives.push({ file: add({ url: '' }, rel, l.url ?? LIBRARIES), exclude: l.extract?.exclude ?? [] })
      }
      if (!l.downloads?.artifact) continue
    }
    const a = l.downloads?.artifact
    if (a) out.classpath.push(add(a, a.path ?? mavenPath(l.name)))
    else if (!l.downloads) out.classpath.push(add({ url: '', sha1: l.sha1, size: l.size }, mavenPath(l.name), l.url ?? LIBRARIES))
  }
  out.classpath = [...new Set(out.classpath)]
  return out
}

interface AssetIndex {
  virtual?: boolean
  map_to_resources?: boolean
  objects: Record<string, { hash: string; size: number }>
}

export async function assetFiles(p: Paths, v: ResolvedVersion) {
  if (!v.assetIndex) return { downloads: [] as Download[], finish: async (_gameDir: string) => p.assets }
  const file = path.join(p.assets, 'indexes', `${v.assetIndex.id}.json`)
  let index = await readJson<AssetIndex>(file)
  const meta = path.join(p.assets, 'indexes', `${v.assetIndex.id}.sha1`)
  const known = await fs.readFile(meta, 'utf8').catch(() => '')
  if (!index?.objects || known !== v.assetIndex.sha1) {
    const text = await withRetry(async () => (await request(v.assetIndex!.url)).text())
    index = JSON.parse(text) as AssetIndex
    await writeAtomic(file, text)
    await writeAtomic(meta, v.assetIndex.sha1)
  }
  const objects = index.objects
  const objectPath = (h: string) => path.join(p.assets, 'objects', h.slice(0, 2), h)
  const downloads: Download[] = Object.values(objects).map((o) => ({
    url: `https://resources.download.minecraft.net/${o.hash.slice(0, 2)}/${o.hash}`,
    path: objectPath(o.hash),
    sha1: o.hash,
    size: o.size
  }))
  /** Versions before 1.7 want real file names. Returns the folder to hand to the game. */
  const finish = async (gameDir: string) => {
    if (!index.virtual && !index.map_to_resources) return p.assets
    const root = index.map_to_resources ? path.join(gameDir, 'resources') : path.join(p.assets, 'virtual', 'legacy')
    for (const [name, o] of Object.entries(objects)) {
      const to = path.join(root, ...name.split('/'))
      if ((await fs.stat(to).catch(() => undefined))?.size === o.size) continue
      await fs.mkdir(path.dirname(to), { recursive: true })
      await fs.copyFile(objectPath(o.hash), to)
    }
    return root
  }
  return { downloads, finish }
}

export function clientJar(p: Paths, v: ResolvedVersion): Download | undefined {
  const c = v.downloads?.client
  if (!c) return undefined
  return { url: mojang(c.url), sha1: c.sha1, size: c.size, path: path.join(p.versions, v.mcVersion, `${v.mcVersion}.jar`) }
}

export function loggingFile(p: Paths, v: ResolvedVersion): (Download & { argument: string }) | undefined {
  const c = v.logging?.client
  if (!c?.file) return undefined
  return { url: mojang(c.file.url), sha1: c.file.sha1, size: c.file.size, path: path.join(p.assets, 'log_configs', c.file.id), argument: c.argument }
}
