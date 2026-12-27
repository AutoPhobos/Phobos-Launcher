/**
 * Runs real Minecraft clients through the engine. Not part of `npm test`: it downloads about 300 MB and
 * needs a display (use xvfb-run on a server).
 *
 *   npx tsx test/real/run.ts <data dir> <mc> <loader> <loader version|recommended> <count> [mod.jar] [server]
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { DONE_PHASES, type LoaderKind } from '../../src/shared/types.ts'
import { offlineUuid } from '../../src/core/auth.ts'
import { Engine } from '../../src/core/engine.ts'
import { sleep } from '../../src/core/fsx.ts'
import { ensureJava } from '../../src/core/java.ts'
import { listLoaderVersions } from '../../src/core/loaders.ts'
import { addMods } from '../../src/core/mods.ts'
import { LinuxPlatform, WindowsPlatform } from '../../src/core/platform.ts'

const [root = '', mc = '1.12.2', kind = 'forge', want = 'recommended', count = '3', mod = '', server = ''] = process.argv.slice(2)
const names = ['MainAcc', 'BotOne', 'BotTwo', 'BotThree', 'BotFour'].slice(0, Number(count))
await fs.mkdir(root, { recursive: true })
await fs.writeFile(
  path.join(root, 'accounts.json'),
  JSON.stringify(names.map((name) => ({ account: { id: name, kind: 'offline', name, uuid: offlineUuid(name), needsLogin: false, addedAt: 0 } })))
)
const platform = process.platform === 'win32' ? new WindowsPlatform(path.resolve('resources/windows-helper.ps1')) : new LinuxPlatform()
const t0 = Date.now()
const clock = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s`
const last = new Map<string, string>()
const engine = new Engine({
  root,
  vault: { seal: (s) => s, open: (s) => s },
  platform,
  onChange: () => {
    for (const s of engine.state().sessions) {
      const line = `${s.phase} ${s.note.replace(/, \d+ of \d+| in \d+ s/, '')}${s.connectedTo ? ` @${s.connectedTo}` : ''}`
      if (last.get(s.id) !== line) console.log(clock(), s.accountName.padEnd(9), line)
      last.set(s.id, line)
    }
  }
})
await engine.open()
const version =
  kind === 'vanilla' ? '' : want === 'recommended' ? (await listLoaderVersions(kind as LoaderKind, mc)).find((v) => v.recommended)!.version : want
const label = `${mc} ${kind} ${version}`
const inst = engine.state().instances.find((i) => i.name === label) ?? (await engine.createInstance(label, mc, { kind: kind as LoaderKind, version }))
await engine.updateInstance(inst.id, { memoryMb: 1500, width: 640, height: 360 })
if (mod) await addMods(engine.paths, inst.id, [mod])
if (process.env.MESA_DLLS) {
  // Windows looks for opengl32.dll next to the program first.
  const bin = path.dirname(await ensureJava(engine.paths, 8))
  for (const f of ['opengl32.dll', 'libgallium_wgl.dll', 'libglapi.dll', 'dxil.dll'])
    await fs.copyFile(path.join(process.env.MESA_DLLS, f), path.join(bin, f)).catch(() => console.log('no', f))
}
const ids = engine.launch(names.map((n, i) => ({ accountId: n, instanceId: inst.id, slot: i, name: '', server, lite: i > 0, relaunch: false })))
const mine = () => engine.state().sessions.filter((s) => ids.includes(s.id))
const limit = Date.now() + 12 * 60_000
while (Date.now() < limit && mine().some((s) => s.phase !== 'ready' && !DONE_PHASES.includes(s.phase))) await sleep(500)
await sleep(Number(process.env.HOLD ?? 15) * 1000)
for (const s of mine()) {
  console.log(clock(), s.accountName, s.phase, `${Math.round((s.rss ?? 0) / 1048576)} MB`, `${Math.round(s.cpu ?? 0)}% cpu`, s.gameDir)
  if (process.env.TAIL || s.phase !== 'ready') console.log(engine.log(s.id).slice(-Number(process.env.TAIL ?? 40)).map((l) => `   ${l.level} ${l.text}`).join('\n'), s.diagnosis)
}
const ok = mine().every((s) => s.phase === 'ready')
if (process.env.SHOT) {
  const { execFileSync } = await import('node:child_process')
  if (process.platform !== 'win32') execFileSync('import', ['-window', 'root', process.env.SHOT])
  else {
    const grab =
      'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; ' +
      '$i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save($env:SHOT)'
    execFileSync('powershell.exe', ['-NoProfile', '-Command', grab])
  }
}
if (process.env.LEAVE) process.exit(0)
const seen = new Map(mine().map((s) => [s.id, engine.log(s.id).at(-1)?.n ?? 0]))
await engine.stopAll()
await sleep(500)
for (const s of mine()) console.log(clock(), s.accountName, 'said while closing:', engine.log(s.id).filter((l) => l.n > seen.get(s.id)!).slice(0, 12).map((l) => l.text))
console.log(clock(), 'after stop:', mine().map((s) => `${s.accountName} ${s.phase}/${s.exitCode}`).join(', '))
engine.dispose()
console.log(ok ? 'PASS' : 'FAIL')
process.exit(ok ? 0 : 1)
