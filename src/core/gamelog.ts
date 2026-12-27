import * as fs from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import type { Diagnosis, LogLine } from '../shared/types.ts'

type Entry = Omit<LogLine, 'n'>

const PLAIN = /^\[(\d\d:\d\d:\d\d)\] ?(?:\[([^\]]*)\/(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\])?:?\s?(.*)$/
const LEVELS: Record<string, LogLine['level']> = { TRACE: 'debug', DEBUG: 'debug', INFO: 'info', WARN: 'warn', ERROR: 'error', FATAL: 'error' }

/** Turns raw game output into lines. Understands Mojang's XML log events as well as plain text. */
export class LogParser {
  private rest = ''
  private event: string[] | undefined
  private last: LogLine['level'] = 'info'

  constructor(private secrets: string[] = []) {}

  private clean(s: string) {
    for (const x of this.secrets) if (x.length > 8) s = s.replaceAll(x, '(login token hidden)')
    // Minecraft before 1.13 prints the whole session at start.
    return s.replace(/\(Session ID is [^)]*\)/g, '(login token hidden)').replace(/eyJ[\w-]{20,}\.[\w-]+\.[\w-]+/g, '(login token hidden)')
  }

  feed(chunk: string): Entry[] {
    this.rest += chunk
    const lines = this.rest.split(/\r?\n/)
    this.rest = lines.pop() ?? ''
    return lines.flatMap((l) => this.line(l))
  }

  private line(raw: string): Entry[] {
    if (this.event) {
      this.event.push(raw)
      if (!raw.includes('</log4j:Event>')) return []
      const xml = this.event.join('\n')
      this.event = undefined
      return this.xml(xml)
    }
    if (raw.trimStart().startsWith('<log4j:Event')) {
      this.event = [raw]
      if (raw.includes('</log4j:Event>')) {
        this.event = undefined
        return this.xml(raw)
      }
      return []
    }
    const text = this.clean(raw.replace(/\u001b\[[0-9;]*m/g, ''))
    if (!text) return []
    const m = PLAIN.exec(text)
    if (m) {
      this.last = LEVELS[m[3] ?? 'INFO'] ?? 'info'
      return [{ time: m[1]!, level: this.last, text: m[4]! }]
    }
    // Stack traces belong to the line above them.
    const trace = /^\s+at |^Caused by:|^\s+\.\.\. \d+ more|^[\w.$]+(Exception|Error)(:|$)/.test(text)
    return [{ time: '', level: trace ? (this.last === 'info' ? 'error' : this.last) : 'info', text }]
  }

  private xml(x: string): Entry[] {
    const attr = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(x)?.[1] ?? ''
    const cdata = (tag: string) => new RegExp(`<log4j:${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></log4j:${tag}>`).exec(x)?.[1]
    const level = LEVELS[attr('level')] ?? 'info'
    const ts = Number(attr('timestamp'))
    const time = ts ? new Date(ts).toTimeString().slice(0, 8) : ''
    this.last = level
    const body = [cdata('Message') ?? '', cdata('Throwable') ?? ''].join('\n')
    return this.clean(body)
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((text, i) => ({ time: i ? '' : time, level, text }))
  }
}

/** Follows a file another process writes to. Survives the writer and the reader restarting. */
export class Tail {
  private at = 0
  private decoder = new StringDecoder('utf8')
  private busy = false
  constructor(private file: string) {}

  async read(): Promise<string> {
    if (this.busy) return ''
    this.busy = true
    try {
      const h = await fs.open(this.file, 'r')
      try {
        const { size } = await h.stat()
        if (size <= this.at) return ''
        const buf = Buffer.alloc(Math.min(size - this.at, 4 << 20))
        const { bytesRead } = await h.read(buf, 0, buf.length, this.at)
        this.at += bytesRead
        return this.decoder.write(buf.subarray(0, bytesRead))
      } finally {
        await h.close()
      }
    } catch {
      return ''
    } finally {
      this.busy = false
    }
  }
}

export interface Milestones {
  ready: boolean
  connectedTo?: string
  crashReport?: string
  /** Who the game is signed in as: at the start, and again whenever a client's alt manager switches. */
  player?: string
}

const legacyForge = (loader: string, mc: string) => loader === 'forge' && /^1\.([0-9]|1[0-2])(\.|$)/.test(mc)

export function milestones(text: string, loader: string, mc: string): Milestones {
  const out: Milestones = { ready: false }
  // Old Forge starts the sound engine long before it has finished loading mods.
  out.ready = legacyForge(loader, mc)
    ? text.includes('Forge Mod Loader has successfully loaded')
    : /Sound engine started|Created: \d+x\d+(x\d+)? .*(atlas|textures)/.test(text)
  const c = /Connecting to ([^\s,]+), (\d+)/.exec(text)
  if (c) {
    out.ready = true
    out.connectedTo = c[2] === '25565' ? c[1]!.replace(/\.$/, '') : `${c[1]!.replace(/\.$/, '')}:${c[2]}`
  }
  const who = text.includes('[CHAT]') ? null : /\b(?:Setting user: |(?:user|account|session) is now |logged in as )(\w{3,16})\W*$/i.exec(text)
  if (who) out.player = who[1]
  const r = /#@!@# Game crashed! Crash report saved to: #@!@# (.+)$/.exec(text)
  if (r) out.crashReport = r[1]!.trim()
  return out
}

const CASES: [RegExp, (m: RegExpExecArray) => Diagnosis][] = [
  [
    /java\.lang\.OutOfMemoryError: (Java heap space|GC overhead)/,
    () => ({ title: 'The game ran out of memory', detail: 'Give this instance more memory in its settings. 1.12.2 clients are comfortable with 2 to 3 GB.' })
  ],
  [
    /Could not reserve enough space|insufficient memory for the Java Runtime|errno=12|The paging file is too small/,
    () => ({ title: 'Windows had no memory left for this game', detail: 'Close something, open fewer games, or lower the memory per game. Lite games need far less.' })
  ],
  [
    /UnsupportedClassVersionError: (\S+).*class file version (\d+)/,
    (m) => ({ title: 'A mod needs a newer Java', detail: `${m[1]!.replaceAll('/', '.')} was built for Java ${Number(m[2]) - 44}. Use the mod’s version for this Minecraft, or clear the custom Java path of the instance.` })
  ],
  [
    /AppClassLoader cannot be cast to class java\.net\.URLClassLoader|class jdk\.internal\.loader/,
    () => ({ title: 'This Minecraft needs Java 8', detail: 'Clear the custom Java path in the instance settings. The launcher then uses its own Java 8.' })
  ],
  [
    /DuplicateModsFoundException|Found a duplicate mod (\S+)|Duplicate Mods/i,
    () => ({ title: 'The same mod is installed twice', detail: 'Open the instance’s mods and switch off or delete the older copy.' })
  ],
  [
    /MissingModsException: Mod (\S+) \(([^)]*)\) requires \[?([^\]\n]+)/,
    (m) => ({ title: `${m[2] || m[1]} needs another mod`, detail: `Missing: ${m[3]}. Add it to the instance’s mods.` })
  ],
  [
    /(?:requires|depends on) (?:any version|version \S+(?: or later)?) of (\S+?),? which is missing/i,
    (m) => ({ title: `The mod ${m[1]} is missing`, detail: 'Another mod depends on it. Add it to the instance’s mods.' })
  ],
  [
    /Mixin apply (?:for mod (\S+) )?failed (\S+)|MixinApplyError|InvalidInjectionException/,
    (m) => ({ title: 'A mixin failed to apply', detail: `${m[2] ? `${m[2]} did not fit. ` : ''}Two mods change the same code, or a mod does not match this Minecraft version. Switch off the mod you added last.` })
  ],
  [
    /Pixel format not accelerated|GLFW error 65542|does not appear to support OpenGL|Could not create context/i,
    () => ({ title: 'The graphics driver refused to start', detail: 'Install the current driver for your graphics card. Remote desktop sessions cause this too.' })
  ],
  [
    /GL_OUT_OF_MEMORY|OpenGL error 1285|1285: Out of memory/i,
    () => ({ title: 'The graphics card ran out of memory', detail: 'Too many games draw at full quality. Turn on Lite for the ones you are not playing.' })
  ],
  [
    /EXCEPTION_ACCESS_VIOLATION[\s\S]{0,900}?# C\s+\[([\w.-]+)/,
    (m) => ({ title: `Java crashed inside ${m[1]}`, detail: 'That is native code: usually the graphics driver, or an overlay such as a recorder or FPS counter. Update the driver and close overlays.' })
  ],
  [
    /UnsatisfiedLinkError: (.+)/,
    (m) => ({ title: 'A native library could not be loaded', detail: `${m[1]}. Use Repair on the instance. Antivirus software sometimes removes these files.` })
  ],
  [
    /(?:Invalid session|Failed to verify username|InvalidCredentialsException)/i,
    () => ({ title: 'The server did not accept the login', detail: 'Restart this client so that it gets a fresh login. If the account is used by another launcher at the same time, close that one.' })
  ],
  [
    /NoClassDefFoundError: (\S+)|ClassNotFoundException: (\S+)/,
    (m) => ({ title: 'A class is missing', detail: `${(m[1] ?? m[2])!.replaceAll('/', '.')} was not found. A mod is built for another Minecraft or loader version, or needs a library mod.` })
  ]
]

/** Explains a crash from the end of its log. Undefined when nothing known matches. */
export function diagnose(text: string): Diagnosis | undefined {
  for (const [re, say] of CASES) {
    const m = re.exec(text)
    if (m) return say(m)
  }
  return undefined
}
