import * as fs from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import * as path from 'node:path'
import { pipeline } from 'node:stream/promises'
import * as tar from 'tar'
import yauzl from 'yauzl'
import { safeJoin } from './fsx.ts'

function open(file: string): Promise<yauzl.ZipFile> {
  return new Promise((res, rej) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false }, (e, z) => (e ? rej(e) : res(z!)))
  )
}

/** Walks a zip. `visit` gets a reader for each file entry; return false to stop early. */
async function walk(
  file: string,
  visit: (name: string, stream: () => Promise<NodeJS.ReadableStream>) => Promise<boolean | void>
) {
  const zip = await open(file)
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on('error', reject)
      zip.on('end', resolve)
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName.endsWith('/')) return zip.readEntry()
        const stream = () =>
          new Promise<NodeJS.ReadableStream>((res, rej) =>
            zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s!)))
          )
        visit(entry.fileName, stream).then((go) => (go === false ? resolve() : zip.readEntry()), reject)
      })
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
}

export async function unzip(file: string, dest: string, keep: (name: string) => string | undefined = (n) => n) {
  let count = 0
  await walk(file, async (name, stream) => {
    const target = keep(name)
    if (!target) return
    const out = safeJoin(dest, target)
    await fs.mkdir(path.dirname(out), { recursive: true })
    await pipeline(await stream(), createWriteStream(out))
    count++
  })
  return count
}

/** Reads small files out of a zip by exact name. */
export async function readEntries(file: string, names: string[], maxBytes = 8 << 20): Promise<Map<string, Buffer>> {
  const found = new Map<string, Buffer>()
  await walk(file, async (name, stream) => {
    if (!names.includes(name)) return
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of await stream()) {
      size += (c as Buffer).length
      if (size > maxBytes) throw new Error(`${name} is too large`)
      chunks.push(c as Buffer)
    }
    found.set(name, Buffer.concat(chunks))
    return found.size < names.length
  })
  return found
}

export async function untar(file: string, dest: string) {
  await fs.mkdir(dest, { recursive: true })
  await tar.x({ file, cwd: dest })
}
