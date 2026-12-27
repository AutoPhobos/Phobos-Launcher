import * as fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as tcp, type AddressInfo } from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildArgs, parseServer, splitArgs, type LaunchContext } from '../src/core/args.ts'
import { Accounts, offlineUuid } from '../src/core/auth.ts'
import { applyLite, chooseDir, liteOptions, prepareClientDir, shareAlts } from '../src/core/clients.ts'
import { download, useFetch } from '../src/core/download.ts'
import { exists, KeyedMutex, safeJoin, writeAtomic } from '../src/core/fsx.ts'
import { diagnose, LogParser, milestones } from '../src/core/gamelog.ts'
import { compareVersions, neoPrefix } from '../src/core/loaders.ts'
import { addMods, listMods, refreshLinks, syncMods, toggleMod } from '../src/core/mods.ts'
import { Paths } from '../src/core/paths.ts'
import { pingServer } from '../src/core/ping.ts'
import { tileLayout } from '../src/core/platform.ts'
import { Players } from '../src/core/players.ts'
import { readPrism } from '../src/core/prism.ts'
import { allowed, currentRepo, mavenPath, merge, type VersionJson } from '../src/core/versions.ts'
import type { Instance } from '../src/shared/types.ts'

let dir = ''
beforeEach(async () => void (dir = await fs.mkdtemp(path.join(os.tmpdir(), 'phobos-'))))
afterEach(() => fs.rm(dir, { recursive: true, force: true }))

const instance = (over: Partial<Instance> = {}): Instance => ({
  id: 'i1', name: 'Test', mcVersion: '1.12.2', loader: { kind: 'forge', version: '1' }, memoryMb: 2048, jvmArgs: '', javaPath: '',
  width: 854, height: 480, settingsMode: 'mirror', links: [], createdAt: 0, playedMs: 0, ...over
})

const main = { id: 'a', name: 'Main', kind: 'microsoft' as const }

describe('versions', () => {
  it('turns coordinates into repository paths', () => {
    expect(mavenPath('net.minecraftforge:forge:1.12.2-14')).toBe('net/minecraftforge/forge/1.12.2-14/forge-1.12.2-14.jar')
    expect(mavenPath('de.oceanlabs.mcp:mcp_config:1.20@zip')).toBe('de/oceanlabs/mcp/mcp_config/1.20/mcp_config-1.20.zip')
    expect(mavenPath('org.lwjgl:lwjgl:3.3:natives-linux')).toBe('org/lwjgl/lwjgl/3.3/lwjgl-3.3-natives-linux.jar')
  })
  it('follows repositories that moved', () => {
    expect(currentRepo('http://files.minecraftforge.net/maven/')).toBe('https://maven.minecraftforge.net/')
    expect(currentRepo('http://maven.minecraftforge.net/')).toBe('https://maven.minecraftforge.net/')
  })
  it('applies operating system and feature rules in order', () => {
    const win = { os: 'windows' as const, arch: 'x64' }
    const linux = { os: 'linux' as const, arch: 'x64' }
    const notMac = [{ action: 'allow' as const }, { action: 'disallow' as const, os: { name: 'osx' } }]
    expect(allowed(notMac, {}, win)).toBe(true)
    expect(allowed(notMac, {}, { os: 'osx', arch: 'x64' })).toBe(false)
    expect(allowed([{ action: 'allow', os: { name: 'windows' } }], {}, linux)).toBe(false)
    expect(allowed([{ action: 'allow', features: { is_demo_user: true } }], {}, win)).toBe(false)
  })
  const vanilla: VersionJson = {
    id: '1.12.2', mainClass: 'Vanilla',
    libraries: [{ name: 'org.apache.logging.log4j:log4j-core:2.8.1' }, { name: 'a:b:1' }],
    logging: { client: { argument: '-Dcfg=${path}', type: 'x', file: { id: 'c.xml', sha1: '', size: 1, url: 'https://x/c.xml' } } }
  }
  it('prefers the loader’s libraries', () => {
    const v = merge(vanilla, { id: 'f', mainClass: 'Launch', libraries: [{ name: 'a:b:2' }] })
    expect(v.mainClass).toBe('Launch')
    expect(v.libraries.filter((l) => l.name.startsWith('a:b')).map((l) => l.name)).toEqual(['a:b:2'])
  })
  it('keeps the Log4Shell fix when a loader drops it but log4j is old', () => {
    const drop = { id: 'f', mainClass: 'L', logging: {}, libraries: [] as VersionJson['libraries'] }
    expect(merge(vanilla, drop).logging?.client).toBeDefined()
    const fixed = { ...drop, libraries: [{ name: 'org.apache.logging.log4j:log4j-core:2.15.0' }] }
    expect(merge(vanilla, fixed).logging).toBeUndefined()
  })
  it('orders loader versions', () => {
    expect(['1.0-beta', '1.10', '1.9', '1.0', '1.0.1'].sort(compareVersions)).toEqual(['1.0-beta', '1.0', '1.0.1', '1.9', '1.10'])
    expect(neoPrefix('1.21.1')).toBe('21.1.')
    expect(neoPrefix('1.21')).toBe('21.0.')
    expect(neoPrefix('26.3')).toBe('26.3.0.')
  })
})

describe('launch arguments', () => {
  const ctx = (over: Partial<LaunchContext> = {}): LaunchContext => ({
    sessionId: 's1',
    instance: { jvmArgs: '', width: 800, height: 450 },
    version: {
      id: '1.12.2-forge', mcVersion: '1.12.2', mainClass: 'Launch', libraries: [], legacyLog4j: false,
      minecraftArguments: '--username ${auth_player_name} --accessToken ${auth_access_token} --gameDir ${game_directory}'
    },
    creds: { name: 'Main', uuid: 'u', accessToken: 'secret', xuid: '', clientId: '', userType: 'msa' },
    memoryMb: 2048, lite: false, server: '', gameDir: 'C:\\My Games\\x', assetsDir: 'A', gameAssets: 'A', libraryDir: 'L', nativesDir: 'N',
    classpath: ['a.jar', 'b.jar'], cores: 12, ...over
  })
  const win = { os: 'windows' as const, arch: 'x64' }
  it('keeps folders with spaces in one argument', () => {
    const a = buildArgs(ctx(), win)
    expect(a[a.indexOf('--gameDir') + 1]).toBe('C:\\My Games\\x')
    expect(a[a.indexOf('-cp') + 1]).toBe('a.jar;b.jar')
  })
  it('joins servers the way each version understands', () => {
    expect(buildArgs(ctx({ server: '5b5t.org' }), win).slice(-4)).toEqual(['--server', '5b5t.org', '--port', '25565'])
    const modern = ctx({ server: 'x.org:1234' })
    modern.version = {
      ...modern.version, minecraftArguments: undefined,
      arguments: { jvm: ['-DignoreList=a,${version_name}.jar', '-cp', '${classpath}'], game: [{ rules: [{ action: 'allow', features: { is_quick_play_multiplayer: true } }], value: ['--quickPlayMultiplayer', '${quickPlayMultiplayer}'] }] }
    }
    const a = buildArgs(modern, win)
    expect(a.slice(-2)).toEqual(['--quickPlayMultiplayer', 'x.org:1234'])
    expect(a).not.toContain('--server')
    // Forge and NeoForge fail to start when this names a jar that is not the game jar.
    expect(a).toContain('-DignoreList=a,1.12.2.jar')
  })
  it('leaves the garbage collector to people who chose one', () => {
    const own = ctx({ instance: { jvmArgs: '-XX:+UseZGC "-Dx=a b"', width: 1, height: 1 } })
    const a = buildArgs(own, win)
    expect(a.filter((x) => /Use\w+GC/.test(x))).toEqual(['-XX:+UseZGC'])
    expect(a).toContain('-Dx=a b')
  })
  it('reads argument lines and addresses', () => {
    expect(splitArgs(`-a "b c" -d='e f'  ""`)).toEqual(['-a', 'b c', '-d=e f', ''])
    expect(parseServer(' play.x.org:25566 ')).toEqual({ host: 'play.x.org', port: 25566 })
    expect(parseServer('[::1]:5')).toEqual({ host: '::1', port: 5 })
    expect(parseServer('a b')).toBeUndefined()
    expect(parseServer('x:99999')).toBeUndefined()
  })
})

describe('game folders', () => {
  it('never gives two running games the same folder, and keeps lite ones out of the main one', () => {
    const p = new Paths(dir)
    const busy = new Set<string>()
    for (const [slot, lite] of [[0, false], [1, false], [1, true], [2, true], [0, true], [0, false]] as const) {
      const d = chooseDir(p, 'i1', slot, lite, busy)
      expect(busy.has(d.dir)).toBe(false)
      expect(d.isMain).toBe(busy.size === 0)
      busy.add(d.dir)
    }
    expect(chooseDir(p, 'i1', 0, true, new Set()).isMain).toBe(false)
    // A game gets its own folder back even when the first one is not running.
    expect(path.basename(chooseDir(p, 'i1', 1, false, new Set()).dir)).toBe('Game 2')
  })
  it('keeps alts that were added in any game', async () => {
    const p = new Paths(dir)
    const main = path.join(p.mainDir('i1'), 'client', 'accounts.json')
    const two = { dir: path.join(p.clients('i1'), 'Game 2'), isMain: false }
    const three = { dir: path.join(p.clients('i1'), 'Game 3'), isMain: false }
    const alts = (d: { dir: string }) => path.join(d.dir, 'client', 'accounts.json')
    const write = async (f: string, text: string, at: number) => {
      await writeAtomic(f, text)
      await fs.utimes(f, at, at)
    }
    const read = (f: string) => fs.readFile(f, 'utf8')
    const launch = async (t: typeof two, over = {}) => {
      await shareAlts(p, 'i1', t)
      await prepareClientDir(p, instance(over), t)
    }
    await write(main, 'one', 1000)
    await launch(two)
    expect(await read(alts(two))).toBe('one')
    // Added in the second game: the first and a third one get it too, also with separate settings.
    await write(alts(two), 'one two', 2000)
    await launch(three, { settingsMode: 'own' })
    expect([await read(main), await read(alts(three))]).toEqual(['one two', 'one two'])
    // Changed in two games at once: the later one counts and the other is set aside.
    await write(alts(two), 'from two', 3000)
    await write(main, 'from main', 4000)
    await launch(two)
    expect([await read(main), await read(alts(two))]).toEqual(['from main', 'from main'])
    const kept = await fs.readdir(path.join(p.instance('i1'), 'alts-backup'))
    expect(await Promise.all(kept.sort().map((f) => read(path.join(p.instance('i1'), 'alts-backup', f))))).toEqual(['one', 'from two'])
    await launch(two)
    expect(await fs.readdir(path.join(p.instance('i1'), 'alts-backup'))).toHaveLength(2)
  })
  it('copies settings each time or only once, and never worlds', async () => {
    const p = new Paths(dir)
    const m = p.mainDir('i1')
    await writeAtomic(path.join(m, 'phobos', 'config.json'), 'one')
    await writeAtomic(path.join(m, 'saves', 'world', 'level.dat'), 'w')
    const target = { dir: path.join(p.clients('i1'), 'Bot'), isMain: false }
    const config = path.join(target.dir, 'phobos', 'config.json')
    await prepareClientDir(p, instance(), target)
    expect(await fs.readFile(config, 'utf8')).toBe('one')
    expect(await exists(path.join(target.dir, 'saves'))).toBe(false)
    await writeAtomic(path.join(m, 'phobos', 'config.json'), 'second')
    await prepareClientDir(p, instance({ settingsMode: 'own' }), target)
    expect(await fs.readFile(config, 'utf8')).toBe('one')
    await prepareClientDir(p, instance(), target)
    expect(await fs.readFile(config, 'utf8')).toBe('second')
  })
  it('lowers graphics without touching keybinds', async () => {
    const t = liteOptions('renderDistance:16\nkey_key.attack:-100\nrenderClouds:true\nsoundCategory_master:1.0\n', 20, '1.12.2')
    expect(t).toContain('renderDistance:2\n')
    expect(t).toContain('key_key.attack:-100')
    expect(t).toContain('maxFps:20')
    expect(t.match(/soundCategory_master/g)).toHaveLength(1)
    await applyLite(dir, 20, '1.12.2')
    expect(await fs.readFile(path.join(dir, 'options.txt'), 'utf8')).toContain('pauseOnLostFocus:false')
  })
})

describe('mods', () => {
  const jar = async (name: string, body: string) => {
    const f = path.join(dir, 'src', name)
    await writeAtomic(f, body)
    return f
  }
  it('copies on, removes off, and adopts jars dropped into the game folder', async () => {
    const p = new Paths(path.join(dir, 'root'))
    const game = p.mainDir('i1')
    await addMods(p, 'i1', [await jar('a.jar', 'a'), await jar('b.jar', 'b')])
    await syncMods(p, 'i1', game, true)
    await writeAtomic(path.join(game, 'mods', 'dropped.jar'), 'd')
    await writeAtomic(path.join(game, 'mods', 'settings.cfg'), 's')
    await toggleMod(p, 'i1', 'b.jar', false)
    await syncMods(p, 'i1', game, true)
    expect((await fs.readdir(path.join(game, 'mods'))).sort()).toEqual(['a.jar', 'dropped.jar', 'settings.cfg'])
    expect((await listMods(p, instance())).map((m) => `${m.file}:${m.enabled}`)).toEqual(['a.jar:true', 'b.jar.disabled:false', 'dropped.jar:true'])
    // A client's own folder follows the library exactly.
    const client = path.join(p.clients('i1'), 'Bot')
    await syncMods(p, 'i1', client, false)
    expect((await fs.readdir(path.join(client, 'mods'))).sort()).toEqual(['a.jar', 'dropped.jar'])
  })
  it('follows the newest build and replaces the older one', async () => {
    const p = new Paths(path.join(dir, 'root'))
    const libs = path.join(dir, 'src')
    const inst = instance({ links: [{ id: 'l', path: libs }] })
    await fs.utimes(await jar('client-1.jar', '1'), 1000, 1000)
    await jar('client-9-sources.jar', 'x')
    expect(await refreshLinks(p, inst)).toBe(true)
    expect(await fs.readdir(p.mods('i1'))).toEqual(['client-1.jar'])
    await fs.utimes(await jar('client-2.jar', '2'), 2000, 2000)
    await refreshLinks(p, inst)
    expect(await fs.readdir(p.mods('i1'))).toEqual(['client-2.jar'])
    await toggleMod(p, 'i1', 'client-2.jar', false)
    await fs.utimes(await jar('client-3.jar', '3'), 3000, 3000)
    await refreshLinks(p, inst)
    expect(await fs.readdir(p.mods('i1'))).toEqual(['client-3.jar.disabled'])
    expect(await fs.readFile(path.join(p.mods('i1'), 'client-3.jar.disabled'), 'utf8')).toBe('3')
  })
})

describe('game log', () => {
  it('reads plain lines, stack traces and Mojang’s XML events split across reads', () => {
    const p = new LogParser(['verysecrettoken'])
    expect(p.feed('[12:00:01] [main/WARN]: careful\n[12:0')).toEqual([{ time: '12:00:01', level: 'warn', text: 'careful' }])
    expect(p.feed('0:02] [main/INFO] [FML]: token verysecrettoken\n')[0]!.text).toBe('[FML]: token (login token hidden)')
    expect(p.feed('\tat a.b.c(X.java)\n')[0]!.level).toBe('error')
    const x = '<log4j:Event logger="a" timestamp="1700000000000" level="ERROR" thread="t">\n  <log4j:Message><![CDATA[boom]]></log4j:Message>\n'
    expect(p.feed(x)).toEqual([])
    expect(p.feed('  <log4j:Throwable><![CDATA[Oops\n\tat x]]></log4j:Throwable>\n</log4j:Event>\n').map((l) => [l.level, l.text])).toEqual([
      ['error', 'boom'], ['error', 'Oops'], ['error', '\tat x']
    ])
  })
  it('hides the session line old versions print', () => {
    expect(new LogParser().feed('[1] (Session ID is token:abc:def)\n')[0]!.text).not.toContain('abc')
  })
  it('knows when a client is really up', () => {
    expect(milestones('Sound engine started', 'forge', '1.12.2').ready).toBe(false)
    expect(milestones('Forge Mod Loader has successfully loaded 5 mods', 'forge', '1.12.2').ready).toBe(true)
    expect(milestones('Sound engine started', 'fabric', '1.21.1').ready).toBe(true)
    expect(milestones('Connecting to 5b5t.org., 25565', 'forge', '1.12.2').connectedTo).toBe('5b5t.org')
  })
  it('explains common crashes', () => {
    expect(diagnose('x\njava.lang.OutOfMemoryError: Java heap space')?.title).toContain('memory')
    expect(diagnose('java.lang.UnsupportedClassVersionError: a/B has been compiled by a more recent version (class file version 61.0)')?.detail).toContain('Java 17')
    expect(diagnose('# EXCEPTION_ACCESS_VIOLATION (0xc0000005)\n# Problematic frame:\n# C  [nvoglv64.dll+0x1]')?.title).toContain('nvoglv64.dll')
    expect(diagnose('all good')).toBeUndefined()
  })
})

describe('windows', () => {
  it('fills the screen without gaps or overlaps', () => {
    const area = { x: 10, y: 20, w: 1917, h: 1031 }
    for (let n = 1; n <= 9; n++) {
      const t = tileLayout(n, area)
      expect(t).toHaveLength(n)
      expect(t.reduce((s, r) => s + r.w * r.h, 0)).toBe(area.w * area.h)
      expect(Math.max(...t.map((r) => r.x + r.w))).toBe(area.x + area.w)
    }
    expect(tileLayout(4, area).map((r) => [r.x, r.y])).toHaveLength(4)
    expect(tileLayout(0, area)).toEqual([])
  })
})

describe('files and accounts', () => {
  it('refuses paths that climb out', () => {
    expect(() => safeJoin(dir, '../x')).toThrow()
    expect(safeJoin(dir, 'a/b')).toBe(path.join(dir, 'a', 'b'))
  })
  it('runs work under one key in order', async () => {
    const m = new KeyedMutex()
    const out: number[] = []
    await Promise.all([30, 5, 1].map((ms, i) => m.run('k', async () => { await new Promise((r) => setTimeout(r, ms)); out.push(i) })))
    expect(out).toEqual([0, 1, 2])
  })
  it('retries a damaged download and shares one between callers', async () => {
    let hits = 0
    const s = createServer((_q, r) => r.end(++hits === 1 ? 'bad' : 'good')).listen(0)
    const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/f`
    const d = { url, path: path.join(dir, 'f'), sha1: '' }
    const { createHash } = await import('node:crypto')
    d.sha1 = createHash('sha1').update('good').digest('hex')
    await Promise.all([download(d), download(d)])
    expect(hits).toBe(2)
    expect(await fs.readFile(d.path, 'utf8')).toBe('good')
    expect(await fs.readdir(dir)).toEqual(['f'])
    s.close()
  })
  it('asks for a real account before offline names, and matches the server’s ids', async () => {
    const vault = { seal: (s: string) => s, open: (s: string) => s }
    const a = new Accounts(path.join(dir, 'a.json'), vault)
    await a.load()
    await expect(a.addOffline('Steve')).rejects.toThrow('Microsoft account')
    expect(offlineUuid('Notch')).toBe('b50ad385829d3141a2167e7d7539ba7f')
  })
  it('asks for a new sign-in when a saved one cannot be read', async () => {
    await writeAtomic(path.join(dir, 'a.json'), JSON.stringify([{ account: { ...main, uuid: 'u', needsLogin: false, addedAt: 0 }, secret: 'junk' }]))
    const a = new Accounts(path.join(dir, 'a.json'), { seal: (s) => s, open: () => { throw new Error('other PC') } })
    await a.load()
    await expect(a.credentials('a')).rejects.toThrow('Sign in to Main again')
    expect(a.get('a')?.needsLogin).toBe(true)
  })
  it('reads Prism instances', async () => {
    await writeAtomic(path.join(dir, 'mmc-pack.json'), JSON.stringify({ components: [{ uid: 'net.minecraft', version: '1.12.2' }, { uid: 'net.minecraftforge', version: '14.23.5.2860' }] }))
    await writeAtomic(path.join(dir, 'instance.cfg'), '[General]\nname=My PvP\n')
    expect(await readPrism(dir)).toMatchObject({ name: 'My PvP', mcVersion: '1.12.2', loader: { kind: 'forge', version: '14.23.5.2860' } })
  })
  it('pings a server', async () => {
    const s = tcp((c) => {
      let step = 0
      c.on('data', () => {
        if (step++ === 0) {
          const j = Buffer.from(JSON.stringify({ players: { online: 7, max: 20 }, version: { name: 'x' } }))
          c.write(Buffer.concat([Buffer.from([j.length + 2, 0, j.length]), j]))
        } else c.write(Buffer.from([9, 1, 0, 0, 0, 0, 0, 0, 0, 0]))
      })
      c.on('error', () => {})
    }).listen(0)
    const r = await pingServer(`127.0.0.1:${(s.address() as AddressInfo).port}`)
    expect(r).toMatchObject({ ok: true, online: 7, max: 20 })
    expect(r.latencyMs).toBeGreaterThanOrEqual(0)
    expect((await pingServer('127.0.0.1:1')).ok).toBe(false)
    s.close()
  })
})

describe('who is playing', () => {
  it('reads it from the log, but not from chat', () => {
    const who = (t: string) => milestones(t, 'forge', '1.12.2').player
    expect(who('[minecraft/Minecraft]: Setting user: Deimos')).toBe('Deimos')
    expect(who('[client]: Account is now Kallisto')).toBe('Kallisto')
    expect(who('[minecraft/GuiNewChat]: [CHAT] <x> logged in as Notch')).toBeUndefined()
    expect(who('Logged in as an administrator of things')).toBeUndefined()
  })
  it('finds a skin once and remembers it', async () => {
    const asked: string[] = []
    let down = true
    const textures = Buffer.from(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc' } } })).toString('base64')
    useFetch(async (url) => {
      asked.push(String(url))
      if (down) return new Response('', { status: 404 })
      if (String(url).includes('/lookup/name/')) return Response.json({ id: 'f00', name: 'Kallisto' })
      if (String(url).includes('/profile/f00')) return Response.json({ properties: [{ name: 'textures', value: textures }] })
      return new Response('png')
    })
    try {
      const file = path.join(dir, 'players.json')
      const p = new Players(file)
      expect(await p.skin('Kallisto')).toBeUndefined()
      down = false
      expect(await p.skin('kallisto')).toBe(`data:image/png;base64,${Buffer.from('png').toString('base64')}`)
      expect(asked.at(-1)).toBe('https://textures.minecraft.net/texture/abc')
      const n = asked.length
      await new Players(file).skin('Kallisto')
      expect(asked).toHaveLength(n)
    } finally {
      useFetch(fetch)
    }
  })
})
