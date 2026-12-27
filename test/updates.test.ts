import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Updates } from '../src/main/updates.ts'
import type { UpdateState } from '../src/shared/types.ts'

/** Stands in for GitHub, the download and the installer. */
class Source extends EventEmitter {
  newest: string | undefined
  answer = Promise.resolve()
  download = Promise.resolve()
  installs = 0
  autoDownload = true
  async checkForUpdates() {
    await this.answer
    if (!this.newest) return void this.emit('update-not-available', {})
    const version = this.newest
    this.emit('update-available', { version })
    if (!this.autoDownload) return undefined
    return { downloadPromise: this.download.then(() => void this.emit('update-downloaded', { version })) }
  }
  quitAndInstall() {
    this.installs++
  }
}

let file: string
let source: Source
let seen: UpdateState[]
let busy: boolean
const create = (portable = false) => new Updates({ source: source as never, portable, file, busy: () => busy, changed: (s) => seen.push(s) })
/** What the launcher does when it starts. */
const start = async (u: Updates) => {
  u.automatic(true)
  u.opening()
  await vi.advanceTimersByTimeAsync(1000)
}

beforeEach(() => {
  vi.useFakeTimers()
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'phobos-update-')), 'tried')
  source = new Source()
  seen = []
  busy = false
})
afterEach(() => vi.useRealTimers())

test('opening the launcher installs a new version by itself', async () => {
  source.newest = '2.0.0'
  await start(create())
  expect(source.installs).toBe(1)
  expect(seen.map((s) => s.phase)).toContain('installing')
  expect(seen.filter((s) => s.phase === 'downloading').every((s) => s.opening)).toBe(true)
})

test('without a new version it just opens', async () => {
  const u = create()
  await start(u)
  expect(u.state).toEqual({ phase: 'current' })
  expect(source.installs).toBe(0)
})

test('offline it opens as well', async () => {
  source.answer = Promise.reject(new Error('offline'))
  const u = create()
  await start(u)
  expect(u.state).toEqual({ phase: 'idle' })
})

test('it does not wait long for an answer', async () => {
  source.answer = new Promise(() => {})
  const u = create()
  await start(u)
  expect(u.state.opening).toBe(true)
  await vi.advanceTimersByTimeAsync(6000)
  expect(u.state.opening).toBe(false)
})

test('a download that stops moving lets the user in', async () => {
  source.newest = '2.0.0'
  source.download = new Promise(() => {})
  const u = create()
  await start(u)
  await vi.advanceTimersByTimeAsync(15_000)
  source.emit('download-progress', { percent: 40 })
  await vi.advanceTimersByTimeAsync(15_000)
  expect(u.state).toMatchObject({ phase: 'downloading', progress: 0.4, opening: true })
  await vi.advanceTimersByTimeAsync(6000)
  expect(u.state).toMatchObject({ phase: 'downloading', opening: false })
})

test('skipping keeps the download and leaves the restart to the user', async () => {
  source.newest = '2.0.0'
  let done = () => {}
  source.download = new Promise((r) => (done = r))
  const u = create()
  await start(u)
  u.skip()
  done()
  await vi.advanceTimersByTimeAsync(2000)
  expect(u.state).toEqual({ phase: 'ready', version: '2.0.0' })
  expect(source.installs).toBe(0)
})

test('an installer that fails is not run at every start', async () => {
  source.newest = '2.0.0'
  await start(create())
  const again = create()
  await start(again)
  expect(source.installs).toBe(1)
  expect(again.state).toEqual({ phase: 'ready', version: '2.0.0' })
  source.newest = '2.0.1'
  await start(create())
  expect(source.installs).toBe(2)
})

test('an installer that does not start lets the user in', async () => {
  source.newest = '2.0.0'
  const u = create()
  await start(u)
  await vi.advanceTimersByTimeAsync(11_000)
  expect(u.state).toEqual({ phase: 'ready', version: '2.0.0' })
})

test('a version found while the launcher is open goes in when it is opened from the tray', async () => {
  const u = create()
  await start(u)
  source.newest = '2.0.0'
  await vi.advanceTimersByTimeAsync(3 * 3600_000)
  expect(u.state).toEqual({ phase: 'ready', version: '2.0.0' })
  expect(source.installs).toBe(0)
  busy = true
  u.opening()
  await vi.advanceTimersByTimeAsync(2000)
  expect(source.installs).toBe(0)
  busy = false
  u.opening()
  await vi.advanceTimersByTimeAsync(2000)
  expect(source.installs).toBe(1)
})

test('turned off or portable, opening never installs', async () => {
  source.newest = '2.0.0'
  const off = create()
  off.automatic(false)
  off.opening()
  await vi.advanceTimersByTimeAsync(2000)
  expect(off.state).toEqual({ phase: 'idle' })
  const portable = create(true)
  await start(portable)
  expect(portable.state).toEqual({ phase: 'manual', version: '2.0.0' })
  expect(source.installs).toBe(0)
})
