/** Opens the engine on a data folder with games still running from an earlier launcher, and stops them. */
import { Engine } from '../../src/core/engine.ts'
import { sleep } from '../../src/core/fsx.ts'
import { LinuxPlatform, WindowsPlatform } from '../../src/core/platform.ts'
import * as path from 'node:path'
const platform = process.platform === 'win32' ? new WindowsPlatform(path.resolve('resources/windows-helper.ps1')) : new LinuxPlatform()
const e = new Engine({ root: process.argv[2]!, vault: { seal: (s) => s, open: (s) => s }, platform })
await e.open()
await sleep(5000)
const show = () => e.state().sessions.map((s) => `${s.accountName} ${s.phase} adopted=${s.adopted} ${Math.round((s.rss ?? 0) / 1048576)}MB @${s.connectedTo} lines=${e.log(s.id).length}`)
console.log(show())
await e.stopAll()
await sleep(2500)
console.log(show())
e.dispose()
process.exit(0)
