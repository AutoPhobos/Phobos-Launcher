import * as fs from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import * as path from 'node:path'
import { newId, patient, sha1File, sizeOf, sleep } from './fsx.ts'

export interface Download {
  url: string
  path: string
  sha1?: string
  sha256?: string
  size?: number
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
let doFetch: Fetch = (url, init) => fetch(url, init)
/** Electron passes its own fetch here so the system proxy settings apply. */
export function useFetch(f: Fetch) {
  doFetch = f
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body = ''
  ) {
    super(`${new URL(url).host} answered ${status}`)
  }
}

/** One request with a timeout on silence rather than on total time, so slow lines still finish. */
export async function request(url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
  let res: Response
  try {
    res = await doFetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    // `fetch failed` helps nobody. The host at least says which service is down or blocked.
    throw new Error(`Cannot reach ${new URL(url).host}. Check the internet connection.`, { cause: e })
  }
  if (!res.ok) throw new HttpError(res.status, url, await res.text().catch(() => ''))
  return res
}

const worthRetrying = (e: unknown) => !(e instanceof HttpError) || e.status === 429 || e.status >= 500

export async function withRetry<T>(run: () => Promise<T>, tries = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run()
    } catch (e) {
      if (i >= tries || !worthRetrying(e)) throw e
      await sleep(Math.min(8000, 300 * 2 ** i) * (0.7 + Math.random() * 0.6))
    }
  }
}

export const getJson = <T>(url: string): Promise<T> => withRetry(async () => (await (await request(url)).json()) as T)
export const getText = (url: string): Promise<string> => withRetry(async () => (await request(url)).text())

/** Two launches that need the same file share one transfer. */
const inFlight = new Map<string, Promise<void>>()

async function transfer(d: Download, onBytes?: (n: number) => void) {
  await fs.mkdir(path.dirname(d.path), { recursive: true })
  const part = `${d.path}.${newId()}.part`
  const stall = new AbortController()
  let timer = setTimeout(() => stall.abort(new Error('stalled')), 30_000)
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => stall.abort(new Error('stalled')), 30_000)
  }
  let counted = 0
  try {
    const res = await request(d.url, { signal: stall.signal })
    if (!res.body) throw new Error(`Empty answer from ${new URL(d.url).host}`)
    const algo = d.sha256 ? 'sha256' : 'sha1'
    const hash = createHash(algo)
    let size = 0
    const meter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        alive()
        hash.update(chunk)
        size += chunk.length
        counted += chunk.length
        onBytes?.(chunk.length)
        done(null, chunk)
      }
    })
    await pipeline(Readable.fromWeb(res.body as never), meter, createWriteStream(part))
    const want = d.sha256 ?? d.sha1
    const got = hash.digest('hex')
    if (want && got !== want.toLowerCase()) throw new Error(`${path.basename(d.path)} arrived damaged`)
    if (!want && d.size && d.size !== size) throw new Error(`${path.basename(d.path)} arrived incomplete`)
    await patient(() => fs.rename(part, d.path))
  } catch (e) {
    onBytes?.(-counted)
    throw e
  } finally {
    clearTimeout(timer)
    await fs.rm(part, { force: true })
  }
}

/** True when the file is there. `deep` also checks its hash, which is slow for thousands of files. */
export async function isPresent(d: Download, deep = false): Promise<boolean> {
  const size = await sizeOf(d.path)
  if (size < 0 || (d.size !== undefined && d.size > 0 && size !== d.size)) return false
  if (deep && d.sha1) return (await sha1File(d.path)) === d.sha1.toLowerCase()
  return size > 0 || d.size === 0
}

export function download(d: Download, onBytes?: (n: number) => void): Promise<void> {
  const busy = inFlight.get(d.path)
  if (busy) return busy
  const run = withRetry(() => transfer(d, onBytes)).finally(() => inFlight.delete(d.path))
  inFlight.set(d.path, run)
  return run
}

export interface Tally {
  (done: number, total: number): void
}

/** Fetches whatever is missing. Reports by file count, which moves steadily with many small assets. */
export async function downloadAll(list: Download[], concurrency: number, tally?: Tally, deep = false) {
  const unique = [...new Map(list.map((d) => [d.path, d])).values()]
  const missing: Download[] = []
  await pool(unique, 64, async (d) => {
    if (!(await isPresent(d, deep))) missing.push(d)
  })
  let done = 0
  tally?.(0, missing.length)
  await pool(missing, concurrency, async (d) => {
    await download(d)
    tally?.(++done, missing.length)
  })
  return missing.length
}

export async function pool<T>(items: T[], width: number, work: (t: T) => Promise<void>) {
  let i = 0
  let failed: unknown
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (i < items.length && !failed) {
        const item = items[i++]!
        try {
          await work(item)
        } catch (e) {
          failed ??= e
        }
      }
    })
  )
  if (failed) throw failed
}
