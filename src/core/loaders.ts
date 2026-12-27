import { execFile } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { promisify } from 'node:util'
import type { Loader, LoaderKind, LoaderVersionInfo } from '../shared/types.ts'
import { readEntries, unzip } from './archive.ts'
import { download, getJson, getText, type Download } from './download.ts'
import { exists, KeyedMutex, readJson, writeAtomic } from './fsx.ts'
import type { Paths } from './paths.ts'
import type { VersionJson } from './versions.ts'

const run = promisify(execFile)
const FORGE = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
const FORGE_PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
const NEO = 'https://maven.neoforged.net/releases/net/neoforged/neoforge'
const FABRIC = 'https://maven.fabricmc.net/net/fabricmc'

export async function mavenVersions(url: string): Promise<string[]> {
  const xml = await getText(`${url}/maven-metadata.xml`)
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]!)
}

export function compareVersions(a: string, b: string): number {
  const split = (s: string) => s.split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x))
  const x = split(a)
  const y = split(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i]
    const q = y[i]
    if (p === q) continue
    // `1.0` is newer than `1.0-beta`, but older than `1.0.1`.
    if (p === undefined) return typeof q === 'number' ? -1 : 1
    if (q === undefined) return typeof p === 'number' ? 1 : -1
    if (typeof p === 'number' && typeof q === 'number') return p - q
    return String(p) < String(q) ? -1 : 1
  }
  return 0
}

/** NeoForge numbers itself after Minecraft: 1.21.1 is 21.1.x, 26.1.2 is 26.1.2.x. */
export function neoPrefix(mc: string): string {
  if (mc.startsWith('1.')) {
    const [, minor = '0', patch = '0'] = mc.split('.')
    return `${minor}.${patch}.`
  }
  const parts = mc.split('.')
  while (parts.length < 3) parts.push('0')
  return `${parts.join('.')}.`
}

export async function listLoaderVersions(kind: LoaderKind, mc: string): Promise<LoaderVersionInfo[]> {
  if (kind === 'vanilla') return []
  if (kind === 'forge') {
    const [all, promos] = await Promise.all([
      mavenVersions(FORGE),
      getJson<{ promos: Record<string, string> }>(FORGE_PROMOS).catch(() => ({ promos: {} as Record<string, string> }))
    ])
    const best = promos.promos[`${mc}-recommended`] ?? promos.promos[`${mc}-latest`]
    const list = all
      .filter((v) => v.startsWith(`${mc}-`))
      .map((v) => v.slice(mc.length + 1))
      .sort(compareVersions)
      .reverse()
    return list.map((version, i) => ({ version, recommended: best ? version === best || version.startsWith(`${best}-`) : i === 0 }))
  }
  if (kind === 'neoforge') {
    const pre = neoPrefix(mc)
    const list = (await mavenVersions(NEO)).filter((v) => v.startsWith(pre)).sort(compareVersions).reverse()
    const best = list.find((v) => !v.includes('-')) ?? list[0]
    return list.map((version) => ({ version, recommended: version === best }))
  }
  const [loaders, maps] = await Promise.all([mavenVersions(`${FABRIC}/fabric-loader`), mavenVersions(`${FABRIC}/intermediary`)])
  // From 26.1 on Minecraft ships unobfuscated, so Fabric needs no name mappings for it.
  if (!maps.includes(mc) && mc.startsWith('1.')) return []
  const list = loaders.filter((v) => !v.includes('+')).sort(compareVersions).reverse()
  const best = list.find((v) => !v.includes('-'))
  return list.map((version) => ({ version, recommended: version === best }))
}

interface FabricMeta {
  mainClass: string | { client: string }
  libraries: { client: FabricLib[]; common: FabricLib[] }
}
type FabricLib = { name: string; url?: string; sha1?: string; size?: number }

/** Builds what Fabric's own installer would write, from the metadata file published next to the loader. */
async function fabricVersion(mc: string, version: string): Promise<VersionJson> {
  const meta = await getJson<FabricMeta>(`${FABRIC}/fabric-loader/${version}/fabric-loader-${version}.json`)
  const maps = await mavenVersions(`${FABRIC}/intermediary`)
  const url = 'https://maven.fabricmc.net/'
  return {
    id: `fabric-loader-${version}-${mc}`,
    inheritsFrom: mc,
    mainClass: typeof meta.mainClass === 'string' ? meta.mainClass : meta.mainClass.client,
    arguments: { game: [], jvm: ['-DFabricMcEmu= net.minecraft.client.main.Main '] },
    libraries: [
      ...meta.libraries.common,
      ...meta.libraries.client,
      { name: `net.fabricmc:fabric-loader:${version}`, url },
      ...(maps.includes(mc) ? [{ name: `net.fabricmc:intermediary:${mc}`, url }] : [])
    ]
  }
}

interface InstallProfile {
  version?: string
  json?: string
  processors?: { sides?: string[] }[]
  /** Installers from before 2018. */
  versionInfo?: VersionJson
  install?: { path: string; filePath: string }
}

async function installerVersion(
  p: Paths,
  mc: string,
  loader: Loader,
  java: () => Promise<string>,
  note: (s: string) => void
): Promise<VersionJson> {
  const neo = loader.kind === 'neoforge'
  const full = neo ? loader.version : `${mc}-${loader.version}`
  const file = `${neo ? 'neoforge' : 'forge'}-${full}-installer.jar`
  const jar: Download = { url: `${neo ? NEO : FORGE}/${full}/${file}`, path: path.join(p.cache, file) }
  const sum = await getText(`${jar.url}.sha1`).catch(() => '')
  if (/^[0-9a-f]{40}$/i.test(sum.trim())) jar.sha1 = sum.trim()
  note(`Downloading ${neo ? 'NeoForge' : 'Forge'} ${loader.version}`)
  await fs.rm(jar.path, { force: true })
  await download(jar)

  const entries = await readEntries(jar.path, ['install_profile.json', 'version.json'])
  const profile = JSON.parse(entries.get('install_profile.json')?.toString('utf8') ?? '{}') as InstallProfile

  if (profile.versionInfo && profile.install) {
    const coords = profile.install.path.split(':')
    const rel = `${coords[0]!.replaceAll('.', '/')}/${coords[1]}/${coords[2]}`
    const target = path.join(p.libraries, ...rel.split('/'))
    await unzip(jar.path, target, (n) => (n === profile.install!.filePath ? `${coords[1]}-${coords[2]}.jar` : undefined))
    const json = profile.versionInfo
    json.libraries = json.libraries.map((l) =>
      l.name === profile.install!.path ? { name: l.name, downloads: { artifact: { url: '' } } } : l
    )
    return { ...json, inheritsFrom: mc }
  }

  const version = JSON.parse(entries.get('version.json')?.toString('utf8') ?? 'null') as VersionJson | null
  if (!version) throw new Error(`The installer for ${loader.kind} ${loader.version} has a layout this launcher does not know`)
  const steps = (profile.processors ?? []).filter((s) => !s.sides || s.sides.includes('client'))
  if (steps.length) {
    // The installer patches the game jar itself. It expects a folder shaped like .minecraft, which ours is.
    note(`Running the ${neo ? 'NeoForge' : 'Forge'} installer`)
    await fs.writeFile(path.join(p.root, 'launcher_profiles.json'), '{"profiles":{}}', { flag: 'wx' }).catch(() => {})
    try {
      await run(await java(), ['-jar', jar.path, '--installClient', p.root], {
        cwd: p.cache,
        maxBuffer: 64 << 20,
        timeout: 15 * 60_000,
        windowsHide: true
      })
    } catch (e) {
      const out = String((e as { stdout?: string }).stdout ?? '').trim().split('\n').slice(-6).join('\n')
      throw new Error(`The ${neo ? 'NeoForge' : 'Forge'} installer failed.\n${out || (e as Error).message}`)
    }
  } else {
    await unzip(jar.path, p.libraries, (n) => (n.startsWith('maven/') ? n.slice(6) : undefined))
  }
  return { ...version, inheritsFrom: mc }
}

const installs = new KeyedMutex()

/** Returns the loader's version file, installing the loader first if needed. */
export function ensureLoader(
  p: Paths,
  mc: string,
  loader: Loader,
  java: () => Promise<string>,
  note: (s: string) => void = () => {}
): Promise<VersionJson | undefined> {
  if (loader.kind === 'vanilla') return Promise.resolve(undefined)
  const id = `${loader.kind}-${mc}-${loader.version}`
  // Written last, so an install that was interrupted starts over.
  const done = path.join(p.versions, id, 'phobos.json')
  return installs.run('loader', async () => {
    const have = await readJson<VersionJson>(done)
    if (have) return have
    const json = loader.kind === 'fabric' ? await fabricVersion(mc, loader.version) : await installerVersion(p, mc, loader, java, note)
    await writeAtomic(done, JSON.stringify(json))
    return json
  })
}

export async function forgetLoader(p: Paths, mc: string, loader: Loader) {
  const dir = path.join(p.versions, `${loader.kind}-${mc}-${loader.version}`)
  if (await exists(dir)) await fs.rm(dir, { recursive: true, force: true })
}
