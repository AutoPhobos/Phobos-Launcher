// Collects the licenses of everything that ships inside the launcher into out/licenses, which the build packs next to
// the program. Electron adds its own and Chromium's.
import * as fs from 'node:fs'
import * as path from 'node:path'

const root = path.join(import.meta.dirname, '..')
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'))
const own = read(path.join(root, 'package.json'))
/** Built into the interface, so they are only development packages for npm. */
const BUNDLED = ['react', 'react-dom', 'three', '@fontsource/jersey-10', '@fontsource-variable/funnel-sans', '@fontsource-variable/martian-mono']

const found = new Map()
function add(name, from) {
  let dir = from
  while (!fs.existsSync(path.join(dir, 'node_modules', name, 'package.json'))) {
    if (dir === path.dirname(dir)) throw new Error(`${name} is not installed`)
    dir = path.dirname(dir)
  }
  const home = path.join(dir, 'node_modules', name)
  if (found.has(home)) return
  const p = read(path.join(home, 'package.json'))
  const file = fs.readdirSync(home).find((f) => /^(licen[cs]e|copying)/i.test(f))
  const license = typeof p.license === 'string' ? p.license : p.license?.type
  if (!license) throw new Error(`${name} does not name its license`)
  const author = typeof p.author === 'string' ? p.author : p.author?.name
  const text = file ? fs.readFileSync(path.join(home, file), 'utf8').trim() : `Licensed under ${license}. The package comes without the text.${author ? ` Author: ${author}.` : ''}`
  if (!file) console.warn(`${name} has no license file`)
  found.set(home, { title: `${p.name} ${p.version} (${license})`, text })
  for (const d of Object.keys(p.dependencies ?? {})) add(d, home)
}
for (const n of [...Object.keys(own.dependencies), ...BUNDLED]) add(n, root)

const out = path.join(root, 'out', 'licenses')
fs.mkdirSync(out, { recursive: true })
const list = [...found.values()].sort((a, b) => a.title.localeCompare(b.title))
const crlf = (s) => s.replace(/\r?\n/g, '\r\n')
fs.writeFileSync(path.join(out, 'Phobos Launcher.txt'), crlf(fs.readFileSync(path.join(root, 'LICENSE'), 'utf8')))
fs.writeFileSync(
  path.join(out, 'Third parties.txt'),
  crlf(
    `Phobos Launcher contains the work of others, under these licenses. Those of Electron and Chromium are next to the\nprogram itself.\n\nMars is made from Viking and Mars Global Surveyor data, NASA/JPL/USGS.\n\n${list.map((l) => `${'='.repeat(100)}\n${l.title}\n${'='.repeat(100)}\n\n${l.text}\n`).join('\n')}`
  )
)
console.log(`${list.length} licenses collected`)
