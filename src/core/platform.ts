import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import * as fs from 'node:fs/promises'
import { createInterface } from 'node:readline'

export interface ProcStats {
  pid: number
  rss: number
  cpuMs: number
  responding: boolean
}
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** What the launcher needs from the operating system beyond starting a process. */
export interface Platform {
  readonly canArrange: boolean
  poll(pids: number[], labels: Record<number, string>): Promise<ProcStats[]>
  commandLine(pid: number): Promise<string>
  /** Asks the game to close the way a click on X would. False when it has no window yet. */
  close(pid: number): Promise<boolean>
  focus(pid: number): Promise<void>
  workArea(): Promise<Rect>
  arrange(rects: (Rect & { pid: number })[]): Promise<number>
  dispose(): void
}

export class WindowsPlatform implements Platform {
  readonly canArrange = true
  private proc: ChildProcessWithoutNullStreams | undefined
  private waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()
  private n = 0

  constructor(private script: string) {}

  private start() {
    const proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script],
      { windowsHide: true }
    )
    this.proc = proc
    const fail = () => {
      if (this.proc === proc) this.proc = undefined
      for (const w of this.waiting.values()) {
        clearTimeout(w.timer)
        w.reject(new Error('The window helper stopped'))
      }
      this.waiting.clear()
    }
    proc.on('error', fail)
    proc.on('exit', fail)
    proc.stdin.on('error', () => {})
    proc.stderr.resume()
    createInterface({ input: proc.stdout }).on('line', (line) => {
      let a: { id: number; error?: string }
      try {
        a = JSON.parse(line)
      } catch {
        return
      }
      const w = this.waiting.get(a.id)
      if (!w) return
      this.waiting.delete(a.id)
      clearTimeout(w.timer)
      if (a.error) w.reject(new Error(a.error))
      else w.resolve(a as never)
    })
    return proc
  }

  ask<T>(op: string, body: object = {}, timeoutMs = 20_000): Promise<T> {
    const proc = this.proc ?? this.start()
    const id = ++this.n
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`The window helper did not answer (${op})`))
        // It is stuck. The next request starts a new one.
        proc.kill()
      }, timeoutMs)
      this.waiting.set(id, { resolve, reject, timer })
      proc.stdin.write(JSON.stringify({ id, op, ...body }) + '\n')
    })
  }

  async poll(pids: number[], labels: Record<number, string>) {
    return (await this.ask<{ procs: ProcStats[] }>('poll', { pids, labels })).procs ?? []
  }
  async commandLine(pid: number) {
    return (await this.ask<{ text: string }>('cmdline', { pid })).text
  }
  async close(pid: number) {
    return (await this.ask<{ ok: boolean }>('close', { pid })).ok
  }
  async focus(pid: number) {
    await this.ask('focus', { pid })
  }
  workArea() {
    return this.ask<Rect>('area')
  }
  async arrange(rects: (Rect & { pid: number })[]) {
    return (await this.ask<{ moved: number }>('arrange', { rects })).moved
  }
  dispose() {
    this.proc?.kill()
  }
}

export class LinuxPlatform implements Platform {
  readonly canArrange = false
  async poll(pids: number[]) {
    const out: ProcStats[] = []
    for (const pid of pids) {
      try {
        const [stat, mem] = await Promise.all([fs.readFile(`/proc/${pid}/stat`, 'utf8'), fs.readFile(`/proc/${pid}/statm`, 'utf8')])
        const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
        if (f[0] === 'Z') continue
        out.push({ pid, rss: Number(mem.split(' ')[1]) * 4096, cpuMs: (Number(f[11]) + Number(f[12])) * 10, responding: true })
      } catch {
        // Gone.
      }
    }
    return out
  }
  commandLine(pid: number) {
    return fs.readFile(`/proc/${pid}/cmdline`, 'utf8').then((s) => s.replaceAll('\0', ' '), () => '')
  }
  async close(pid: number) {
    process.kill(pid, 'SIGTERM')
    return true
  }
  async focus() {}
  async workArea() {
    return { x: 0, y: 0, w: 1920, h: 1080 }
  }
  async arrange() {
    return 0
  }
  dispose() {}
}

/** Splits an area into a grid whose cells come closest to the 16:9 picture the game wants. Fills the last row. */
export function tileLayout(count: number, area: Rect): Rect[] {
  if (count < 1) return []
  let best = { cols: 1, score: -1 }
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols)
    const w = area.w / cols
    const h = area.h / rows
    const score = Math.min(w / 16, h / 9)
    if (score > best.score + 1e-9) best = { cols, score }
  }
  const { cols } = best
  const rows = Math.ceil(count / cols)
  const out: Rect[] = []
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols)
    const inRow = row === rows - 1 ? count - cols * (rows - 1) : cols
    const col = i - row * cols
    const x0 = Math.round((area.w * col) / inRow)
    const x1 = Math.round((area.w * (col + 1)) / inRow)
    const y0 = Math.round((area.h * row) / rows)
    const y1 = Math.round((area.h * (row + 1)) / rows)
    out.push({ x: area.x + x0, y: area.y + y0, w: x1 - x0, h: y1 - y0 })
  }
  return out
}
