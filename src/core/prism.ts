import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { Loader, PrismInstance } from '../shared/types.ts'
import { exists, readJson } from './fsx.ts'

const HOMES = [
  ...(process.env.APPDATA ? ['PrismLauncher', 'PolyMC', 'MultiMC'].map((d) => path.join(process.env.APPDATA!, d)) : []),
  path.join(os.homedir(), '.local/share/PrismLauncher'),
  path.join(os.homedir(), '.var/app/org.prismlauncher.PrismLauncher/data/PrismLauncher'),
  path.join(os.homedir(), 'Library/Application Support/PrismLauncher')
]

const COMPONENTS: Record<string, Loader['kind']> = {
  'net.minecraftforge': 'forge',
  'net.neoforged': 'neoforge',
  'net.fabricmc.fabric-loader': 'fabric'
}

export const cfgValue = (cfg: string, key: string) => new RegExp(`^${key}=(.*)$`, 'm').exec(cfg)?.[1]?.trim()

export async function readPrism(dir: string): Promise<PrismInstance | undefined> {
  const pack = await readJson<{ components: { uid: string; version: string }[] }>(path.join(dir, 'mmc-pack.json'))
  if (!pack?.components) return undefined
  const cfg = await fs.readFile(path.join(dir, 'instance.cfg'), 'utf8').catch(() => '')
  const mc = pack.components.find((c) => c.uid === 'net.minecraft')?.version ?? ''
  const l = pack.components.find((c) => c.uid in COMPONENTS)
  const other = pack.components.find((c) => /quilt|liteloader/.test(c.uid))
  return {
    path: dir,
    name: cfgValue(cfg, 'name') || path.basename(dir),
    mcVersion: mc,
    loader: l ? { kind: COMPONENTS[l.uid]!, version: l.version } : { kind: 'vanilla', version: '' },
    problem: !mc ? 'No Minecraft version set' : other ? `${other.uid.includes('quilt') ? 'Quilt' : 'LiteLoader'} is not supported` : undefined
  }
}

/** Finds instances in the usual places, or in a folder the user picked. */
export async function findPrism(picked?: string): Promise<PrismInstance[]> {
  const roots = picked ? [picked, path.join(picked, 'instances')] : HOMES.map((h) => path.join(h, 'instances'))
  const out: PrismInstance[] = []
  if (picked) {
    const self = await readPrism(picked)
    if (self) return [self]
  }
  for (const r of roots)
    for (const d of await fs.readdir(r).catch(() => [] as string[])) {
      const i = await readPrism(path.join(r, d))
      if (i) out.push(i)
    }
  return out
}

export async function prismExtras(dir: string) {
  const cfg = await fs.readFile(path.join(dir, 'instance.cfg'), 'utf8').catch(() => '')
  const game = (await exists(path.join(dir, 'minecraft'))) ? path.join(dir, 'minecraft') : path.join(dir, '.minecraft')
  return {
    game,
    memoryMb: cfgValue(cfg, 'OverrideMemory') === 'true' ? Number(cfgValue(cfg, 'MaxMemAlloc')) || undefined : undefined,
    jvmArgs: cfgValue(cfg, 'OverrideJavaArgs') === 'true' ? (cfgValue(cfg, 'JvmArgs') ?? '').replace(/^"|"$/g, '') : ''
  }
}
