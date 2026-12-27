/** Starts and stops real processes through the engine, with a small Java program in place of Minecraft. */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { offlineUuid } from '../src/core/auth.ts'
import { Engine, type Prepared, type Report } from '../src/core/engine.ts'
import { exists, sleep } from '../src/core/fsx.ts'
import { LinuxPlatform, WindowsPlatform, type Rect } from '../src/core/platform.ts'
import type { Instance, Session } from '../src/shared/types.ts'

const WIN = process.platform === 'win32'
const JAVA = path.join(process.env.TEST_JAVA_HOME ?? process.env.JAVA_HOME ?? '/usr/lib/jvm/openjdk-21', 'bin', WIN ? 'java.exe' : 'java')
let classes = ''
let root = ''
let open: TestEngine[] = []
const makePlatform = () => (WIN ? new WindowsPlatform(path.resolve('resources/windows-helper.ps1')) : new LinuxPlatform())

class TestEngine extends Engine {
  prepares = 0
  failNext = ''
  platform: ReturnType<typeof makePlatform>
  constructor() {
    const platform = makePlatform()
    super({ root, vault: { seal: (s) => s, open: (s) => s }, platform })
    this.platform = platform
    this.relaunchDelay = 50
  }
  protected override async doPrepare(inst: Instance, report: Report): Promise<Prepared> {
    this.prepares++
    report(0.5, 'Pretending')
    await sleep(80)
    if (this.failNext) {
      const m = this.failNext
      this.failNext = ''
      throw new Error(m)
    }
    return {
      version: {
        id: inst.mcVersion, mcVersion: inst.mcVersion, mainClass: 'FakeGame', libraries: [], legacyLog4j: false,
        minecraftArguments: '--username ${auth_player_name} --gameDir ${game_directory}'
      },
      libs: { classpath: [classes], natives: [], downloads: [] },
      java: JAVA,
      assets: { finish: async () => '' }
    }
  }
}

async function start(names: string[]) {
  await fs.writeFile(
    path.join(root, 'accounts.json'),
    JSON.stringify(names.map((name) => ({ account: { id: name, kind: 'offline', name, uuid: offlineUuid(name), needsLogin: false, addedAt: 0 } })))
  )
  return reopen()
}
async function reopen() {
  const e = new TestEngine()
  open.push(e)
  await e.open()
  return e
}
const seats = (names: string[], instanceId: string, over = {}) =>
  names.map((accountId) => ({ accountId, instanceId, server: '', lite: false, relaunch: false, ...over }))
async function until(check: () => boolean, what: string, ms = 30_000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error(`Never happened: ${what}`)
    await sleep(40)
  }
}
const phases = (e: Engine) => e.state().sessions.map((s) => `${s.accountName}:${s.phase}`)
const alive = (s: Session) => {
  try {
    process.kill(s.pid!, 0)
    return true
  } catch {
    return false
  }
}

beforeAll(async () => {
  classes = await fs.mkdtemp(path.join(os.tmpdir(), 'phobos-classes-'))
  execFileSync(JAVA.replace(/java(\.exe)?$/, 'javac$1'), ['-d', classes, path.resolve('test/fake/FakeGame.java')], { stdio: 'pipe' })
})
beforeEach(async () => void (root = await fs.mkdtemp(path.join(os.tmpdir(), 'phobos sup '))))
afterEach(async () => {
  for (const e of open) {
    for (const s of e.state().sessions) e.kill(s.id)
    e.dispose()
  }
  open = []
  await sleep(150)
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

describe('running several clients', () => {
  it('starts four from one instance, each in its own folder, one after another', async () => {
    const names = ['Aaa', 'Bbb', 'Ccc', 'Ddd']
    const e = await start(names)
    const i = await e.createInstance('X', '1.21.1', { kind: 'vanilla', version: '' })
    e.launch(seats(names, i.id))
    let most = 0
    await until(() => {
      const s = e.state().sessions
      most = Math.max(most, s.filter((x) => x.phase === 'starting' || x.phase === 'loading').length)
      return s.every((x) => x.phase === 'ready')
    }, 'all four ready')
    expect(most).toBe(1)
    const s = e.state().sessions
    expect(new Set(s.map((x) => x.gameDir)).size).toBe(4)
    expect(new Set(s.map((x) => x.pid)).size).toBe(4)
    await e.stopAll()
    expect(phases(e)).toEqual(names.map((n) => `${n}:stopped`))
    await until(() => !s.some(alive), 'every process gone')
    for (const x of s) expect(await exists(path.join(e.paths.session(x.id), 'natives'))).toBe(false)
    // A folder is free again once its client has stopped.
    e.launch(seats(['Ddd'], i.id))
    await until(() => e.state().sessions.at(-1)!.phase === 'ready', 'relaunch')
    expect(e.state().sessions.at(-1)!.gameDir).toBe(e.paths.mainDir(i.id))
  })

  it('carries on when one of them fails or crashes', async () => {
    const names = ['Broken', 'Crasher', 'Quitter', 'Fine']
    const e = await start(names)
    const i = await e.createInstance('X', '1.21.1', { kind: 'vanilla', version: '' })
    e.failNext = 'No disk'
    e.launch(seats(names, i.id))
    await until(() => phases(e).join() === 'Broken:failed,Crasher:crashed,Quitter:stopped,Fine:ready', phases(e).join())
    const [broken, crasher] = e.state().sessions
    expect(broken!.note).toBe('No disk')
    expect(crasher!.exitCode).toBe(1)
    expect(crasher!.diagnosis?.title).toContain('memory')
  })

  it('shares one install between clients and lets a waiting one be cancelled', async () => {
    const e = await start(['Aaa', 'Bbb', 'Ccc'])
    const i = await e.createInstance('X', '1.21.1', { kind: 'vanilla', version: '' })
    const installing = Promise.all([e.install(i.id), e.install(i.id)])
    const ids = e.launch(seats(['Aaa', 'Bbb', 'Ccc'], i.id))
    await installing
    expect(e.prepares).toBe(1)
    await e.stop(ids[1]!)
    await until(() => phases(e).join() === 'Aaa:ready,Bbb:stopped,Ccc:ready', phases(e).join())
    expect(e.state().sessions[1]!.pid).toBeUndefined()
  })

  it('relaunches after crashes, but not for ever', async () => {
    const e = await start(['Crasher'])
    const i = await e.createInstance('X', '1.21.1', { kind: 'vanilla', version: '' })
    e.launch(seats(['Crasher'], i.id, { relaunch: true }))
    await until(() => e.state().sessions.length === 4 && e.state().sessions.every((s) => s.phase === 'crashed'), 'four crashes')
    await sleep(700)
    expect(e.state().sessions).toHaveLength(4)
    expect(e.state().sessions.at(-1)!.note).toContain('stays off')
  })

  it('leaves games running when the launcher goes away, and finds them again', async () => {
    const first = await start(['Aaa', 'Bbb'])
    const i = await first.createInstance('X', '1.21.1', { kind: 'vanilla', version: '' })
    first.launch(seats(['Aaa', 'Bbb'], i.id))
    await until(() => first.state().sessions.length === 2 && first.state().sessions.every((s) => s.phase === 'ready'), 'both ready')
    const pids = first.state().sessions.map((s) => s.pid)
    first.dispose()
    const second = await reopen()
    expect(second.state().sessions.map((s) => s.pid)).toEqual(pids)
    expect(phases(second)).toEqual(['Aaa:ready', 'Bbb:ready'])
    expect(second.log(second.state().sessions[0]!.id).some((l) => l.text.includes('Setting user: Aaa'))).toBe(true)
    // The main folder still belongs to the first client.
    second.launch(seats(['Bbb'], i.id))
    await until(() => second.state().sessions.at(-1)!.phase === 'ready', 'third ready')
    expect(new Set(second.state().sessions.map((s) => s.gameDir)).size).toBe(3)
    await second.stopAll()
    expect(phases(second).every((p) => p.endsWith(':stopped'))).toBe(true)
  })
})

describe.runIf(WIN)('windows on Windows', () => {
  it('labels, arranges and closes them', async () => {
    const e = await start(['WinA', 'WinB'])
    const i = await e.createInstance('X', '1.21.1', { kind: 'vanilla', version: '' })
    e.launch(seats(['WinA', 'WinB'], i.id))
    const s = e.state().sessions
    await until(() => s.every((x) => x.phase === 'ready' && x.rss), 'both ready with numbers')
    const p = e.platform as WindowsPlatform
    const rect = (x: Session) => p.ask<Rect & { title: string }>('rect', { pid: x.pid })
    await until(() => s.every((x) => x.cpu !== undefined), 'processor use')
    expect((await rect(s[0]!)).title).toBe('WinA - Minecraft 1.12.2')
    expect(await e.tile()).toBe(2)
    await sleep(300)
    const [a, b] = [await rect(s[0]!), await rect(s[1]!)]
    const area = await p.workArea()
    expect(a.w * a.h + b.w * b.h).toBe(area.w * area.h)
    await e.focus(s[1]!.id)
    await e.stopAll()
    // Closed through the window, not killed.
    expect(s.map((x) => x.exitCode)).toEqual([0, 0])
  }, 120_000)
})
