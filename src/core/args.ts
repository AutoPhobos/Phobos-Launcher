import * as path from 'node:path'
import type { Instance } from '../shared/types.ts'
import type { Credentials } from './auth.ts'
import { allowed, HOST, type Arg, type Host, type ResolvedVersion } from './versions.ts'

export interface LaunchContext {
  sessionId: string
  instance: Pick<Instance, 'jvmArgs' | 'width' | 'height'>
  version: ResolvedVersion
  creds: Credentials
  memoryMb: number
  lite: boolean
  server: string
  gameDir: string
  assetsDir: string
  /** Where versions before 1.7 look for sounds. */
  gameAssets: string
  libraryDir: string
  nativesDir: string
  classpath: string[]
  logging?: { argument: string; path: string }
  cores: number
}

/** Splits a line of arguments the way a shell would, with quotes. */
export function splitArgs(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote = ''
  let any = false
  for (const c of line) {
    if (quote) {
      if (c === quote) quote = ''
      else cur += c
    } else if (c === '"' || c === "'") {
      quote = c
      any = true
    } else if (/\s/.test(c)) {
      if (cur || any) out.push(cur)
      cur = ''
      any = false
    } else cur += c
  }
  if (cur || any) out.push(cur)
  return out
}

export function parseServer(s: string): { host: string; port: number } | undefined {
  const t = s.trim()
  if (!t) return undefined
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(t)
  const m = v6 ?? /^([^\s:]+)(?::(\d+))?$/.exec(t)
  const port = m?.[2] ? Number(m[2]) : 25565
  if (!m || port < 1 || port > 65535) return undefined
  return { host: m[1]!, port }
}

/** 1.20 replaced `--server` with quick play. */
const hasQuickPlay = (v: ResolvedVersion) => JSON.stringify(v.arguments?.game ?? []).includes('quickPlayMultiplayer')

function collectorFlags(ctx: LaunchContext, user: string[]): string[] {
  if (user.some((a) => /^-XX:\+Use\w+GC$/.test(a))) return []
  // An idle client is happiest with the collector that keeps no threads and no spare memory of its own.
  if (ctx.lite) return ['-XX:+UseSerialGC', '-XX:MinHeapFreeRatio=10', '-XX:MaxHeapFreeRatio=25']
  // Mojang's own G1 settings, plus a thread cap: by default every client would bring one collector thread
  // per core, and several clients collecting at once then freeze each other.
  return [
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+UseG1GC',
    '-XX:G1NewSizePercent=20',
    '-XX:G1ReservePercent=20',
    '-XX:MaxGCPauseMillis=50',
    '-XX:G1HeapRegionSize=32M',
    `-XX:ParallelGCThreads=${Math.max(2, Math.min(4, Math.floor(ctx.cores / 2)))}`,
    '-XX:ConcGCThreads=1'
  ]
}

export function buildArgs(ctx: LaunchContext, host: Host = HOST): string[] {
  const { version: v, creds } = ctx
  const server = parseServer(ctx.server)
  const quick = !!server && hasQuickPlay(v)
  const features = { has_custom_resolution: true, is_quick_play_multiplayer: quick }
  const sep = host.os === 'windows' ? ';' : ':'
  const address = server ? (server.port === 25565 ? server.host : `${server.host}:${server.port}`) : ''
  const vars: Record<string, string> = {
    auth_player_name: creds.name,
    auth_uuid: creds.uuid,
    auth_access_token: creds.accessToken,
    auth_session: creds.accessToken === '0' ? '-' : `token:${creds.accessToken}:${creds.uuid}`,
    auth_xuid: creds.xuid,
    clientid: creds.clientId,
    user_type: creds.userType,
    user_properties: '{}',
    version_name: v.id,
    version_type: 'Phobos',
    game_directory: ctx.gameDir,
    assets_root: ctx.assetsDir,
    game_assets: ctx.gameAssets,
    assets_index_name: v.assetIndex?.id ?? v.assets ?? 'legacy',
    natives_directory: ctx.nativesDir,
    library_directory: ctx.libraryDir,
    classpath_separator: sep,
    classpath: ctx.classpath.join(sep),
    launcher_name: 'phobos-launcher',
    launcher_version: '1',
    resolution_width: String(ctx.instance.width),
    resolution_height: String(ctx.instance.height),
    quickPlayMultiplayer: address,
    quickPlayPath: path.join(ctx.gameDir, 'quickPlay', 'log.json')
  }
  const fill = (s: string) => s.replace(/\$\{(\w+)\}/g, (all, k: string) => vars[k] ?? all)
  // Forge and NeoForge tell their module loader to skip `${version_name}.jar`, meaning the game jar. Mojang's
  // launcher keeps a copy of it under the loader's name; ours stays under the Minecraft version's.
  const jvmFill = (s: string) => fill(s.replaceAll('${version_name}.jar', `${v.mcVersion}.jar`))
  const expand = (args: Arg[], fill: (s: string) => string) =>
    args.flatMap((a) => {
      if (typeof a === 'string') return [fill(a)]
      if (!allowed(a.rules, features, host)) return []
      return (Array.isArray(a.value) ? a.value : [a.value]).map(fill)
    })

  const user = splitArgs(ctx.instance.jvmArgs)
  const jvm: string[] = [`-Xms${Math.min(512, ctx.memoryMb)}m`, `-Xmx${ctx.memoryMb}m`, ...collectorFlags(ctx, user)]
  jvm.push(`-Dphobos.session=${ctx.sessionId}`, '-Dlog4j2.formatMsgNoLookups=true', '-Dfile.encoding=UTF-8')
  if (ctx.logging) jvm.push(ctx.logging.argument.replace('${path}', ctx.logging.path))
  // Loaders from before 1.13 ship no JVM arguments of their own, and neither did Mojang then.
  const own = v.arguments?.jvm?.length ? expand(v.arguments.jvm, jvmFill) : []
  if (own.length) jvm.push(...own)
  if (!own.includes('-cp')) {
    if (host.os === 'windows')
      jvm.push('-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe_minecraft.exe.heapdump')
    jvm.push(`-Djava.library.path=${ctx.nativesDir}`, '-cp', vars.classpath!)
  }
  jvm.push(...user)

  const game = v.minecraftArguments
    ? [
        ...v.minecraftArguments.split(' ').filter(Boolean).map(fill),
        '--width', vars.resolution_width!, '--height', vars.resolution_height!
      ]
    : expand(v.arguments?.game ?? [], fill)
  if (server && !quick) game.push('--server', server.host, '--port', String(server.port))
  return [...jvm, v.mainClass, ...game]
}
