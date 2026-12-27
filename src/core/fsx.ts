import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
export const newId = () => randomBytes(6).toString('hex')

const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])

/** Windows virus scanners hold new files open for a moment, so renames and deletes get a few tries. */
export async function patient<T>(run: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run()
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (i >= tries || !TRANSIENT.has(code)) throw e
      await sleep(40 * i)
    }
  }
}

export async function exists(p: string) {
  return fs.access(p).then(
    () => true,
    () => false
  )
}

export async function sizeOf(p: string): Promise<number> {
  return fs.stat(p).then(
    (s) => (s.isFile() ? s.size : -1),
    () => -1
  )
}

export function sha1File(p: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha1')
    createReadStream(p)
      .on('data', (d) => hash.update(d))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/** Writes next to the target and renames, so a crash or power cut never leaves half a file. */
export async function writeAtomic(p: string, data: string | Uint8Array) {
  await fs.mkdir(path.dirname(p), { recursive: true })
  const tmp = `${p}.${newId()}.tmp`
  const h = await fs.open(tmp, 'w')
  try {
    await h.writeFile(data)
    await h.sync()
  } finally {
    await h.close()
  }
  try {
    await patient(() => fs.rename(tmp, p))
  } catch (e) {
    await fs.rm(tmp, { force: true })
    throw e
  }
}

export async function readJson<T>(p: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8')) as T
  } catch {
    return undefined
  }
}

export async function remove(p: string) {
  await patient(() => fs.rm(p, { recursive: true, force: true }))
}

/** Joins and refuses anything that would land outside `root` (zip and tar entries, import names). */
export function safeJoin(root: string, rel: string): string {
  const full = path.resolve(root, rel)
  const base = path.resolve(root)
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error(`Refusing a path outside ${root}: ${rel}`)
  return full
}

/** Runs work under a key one at a time, in order. */
export class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>()
  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve()
    const next = prev.then(work, work)
    const settled = next.catch(() => {})
    this.tails.set(key, settled)
    void settled.then(() => {
      if (this.tails.get(key) === settled) this.tails.delete(key)
    })
    return next
  }
}
