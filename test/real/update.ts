/**
 * Installs one version of the launcher on Windows and lets it update itself to another: by just opening it, with the
 * button, and by closing it. A program in the data folder stands in for a running game and has to survive all of them.
 *
 *   tsx test/real/update.ts <folder with the old setup> <folder with the new setup and latest.yml>
 */
import { execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as path from 'node:path'

const [oldDir, newDir] = process.argv.slice(2) as [string, string]
const PORT = 9333
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(what: string, f: () => T | Promise<T>, seconds = 90): Promise<NonNullable<T>> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const v = await Promise.resolve().then(f).catch(() => undefined)
    if (v) return v
  }
  throw new Error(`Timed out: ${what}`)
}
const ps = (script: string) => execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()

const wanted = /^version: (.+)$/m.exec(fs.readFileSync(path.join(newDir, 'latest.yml'), 'utf8'))![1]!.trim()
const asked: string[] = []
let released = false
let identified = false
const server = createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url!, 'http://x').pathname.slice(1))
  asked.push(name)
  if (/[1-9a-f]/.test(String(req.headers['x-user-staging-id'] ?? ''))) identified = true
  const file = path.join(newDir, path.basename(name))
  if (!released || !fs.existsSync(file)) return void res.writeHead(404).end()
  res.writeHead(200, { 'content-length': fs.statSync(file).size })
  fs.createReadStream(file).pipe(res)
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))

const home = path.join(process.env.LOCALAPPDATA!, 'Programs', 'phobos-launcher')
const exe = path.join(home, 'Phobos Launcher.exe')
const version = () => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`).replace(/^(\d+\.\d+\.\d+)\.0$/, '$1')
const launcherPids = () => ps(`(Get-Process | Where-Object { $_.Path -eq '${exe}' }).Id`)
const closeAll = async () => {
  ps(`Get-Process | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`)
  await until('the launcher to close', () => !launcherPids())
}

const java = path.join(process.env.APPDATA!, 'Phobos Launcher', 'java', 'test', 'javaw.exe')
fs.mkdirSync(path.dirname(java), { recursive: true })
fs.copyFileSync(process.execPath, java)
const game = spawn(java, ['-e', 'setTimeout(() => {}, 1200000)'], { detached: true, stdio: 'ignore' })

/** Installs the old version and starts it. */
async function open() {
  fs.rmSync(path.join(process.env.APPDATA!, 'Phobos Launcher', 'update-tried.txt'), { force: true })
  const setup = fs.readdirSync(oldDir).find((f) => /Setup.*\.exe$/.test(f))!
  execFileSync(path.join(oldDir, setup), ['/S'])
  const config = path.join(home, 'resources', 'app-update.yml')
  const text = await until('the installation', () => fs.readFileSync(config, 'utf8'))
  if (!/provider: github/.test(text) || !/owner: AutoPhobos/.test(text) || !/repo: Phobos-Launcher/.test(text)) throw new Error(`Looks for updates in the wrong place:\n${text}`)
  const cache = /^updaterCacheDirName: .+$/m.exec(text)?.[0] ?? ''
  fs.writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${(server.address() as AddressInfo).port}\n${cache}\n`)
  console.log('installed', version())
  if (version() === wanted) throw new Error('The old version is not older')
  spawn(exe, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' }).unref()
}

/** The new version comes out while the old one is open. Returns a way to run code in its window. */
async function openThenRelease() {
  released = false
  await open()
  const page = await until('the window', async () => {
    const list = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
    return list.find((t) => t.type === 'page')
  })
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let n = 0
  const send = (method: string, params: object) =>
    new Promise<any>((resolve) => {
      const id = ++n
      const hear = (e: MessageEvent) => {
        const m = JSON.parse(String(e.data))
        if (m.id !== id) return
        ws.removeEventListener('message', hear)
        resolve(m.result)
      }
      ws.addEventListener('message', hear)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const run = async (expression: string) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
  await until('the launcher to open without a release', () => run(`!!document.querySelector('.top nav')`))
  released = true
  void run(`window.phobos.call('checkUpdate', [])`)
  try {
    await until('the update to be ready', async () => (await run(`document.querySelector('.top > .button')?.textContent`)) === `Restart to get ${wanted}`, 120)
  } catch (e) {
    console.log('state', await run(`window.phobos.call('getUpdate', []).then(JSON.stringify)`), 'asked for', asked)
    throw e
  }
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  return run
}
const survived = () => {
  process.kill(game.pid!, 0)
  if (game.exitCode !== null) throw new Error('The update closed a running game')
}

try {
  released = true
  await open()
  await until('the new version after just opening', () => fs.existsSync(exe) && version() === wanted, 120)
  await until('the launcher to open again', () => launcherPids())
  survived()
  console.log('opening: now', version(), 'and open again')
  await sleep(3000)
  await closeAll()

  let run = await openThenRelease()
  void run(`document.querySelector('.top > .button').click()`)
  await until('the new version after the button', () => fs.existsSync(exe) && version() === wanted)
  await until('the launcher to open again', () => launcherPids())
  survived()
  console.log('button: now', version(), 'and open again')
  await sleep(3000)
  await closeAll()

  run = await openThenRelease()
  void run('window.close()')
  await until('the new version after closing', () => fs.existsSync(exe) && version() === wanted)
  survived()
  await sleep(4000)
  if (launcherPids()) throw new Error('It opened again although it was closed')
  console.log('closing: now', version(), 'and closed')
  if (identified) throw new Error('It sent an id of this computer')
  console.log('asked for', [...new Set(asked)].join(', '))
} finally {
  game.kill()
  server.close()
}
process.exit(0)
