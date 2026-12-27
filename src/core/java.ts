import { execFile } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { promisify } from 'node:util'
import { untar, unzip } from './archive.ts'
import { download, getJson } from './download.ts'
import { exists, KeyedMutex, newId, patient, remove } from './fsx.ts'
import type { Paths } from './paths.ts'

const run = promisify(execFile)
const WIN = process.platform === 'win32'
const EXE = WIN ? 'java.exe' : 'java'

/** Reads the major version by running it, which also proves that it runs on this machine. */
export async function probeJava(exe: string): Promise<number | undefined> {
  try {
    const { stdout, stderr } = await run(exe, ['-version'], { timeout: 20_000, windowsHide: true })
    const m = /version "(?:1\.)?(\d+)/.exec(stderr + stdout)
    return m ? Number(m[1]) : undefined
  } catch {
    return undefined
  }
}

async function findIn(dir: string): Promise<string | undefined> {
  for (const sub of ['bin', path.join('jre', 'bin'), path.join('Contents', 'Home', 'bin')]) {
    const exe = path.join(dir, sub, EXE)
    if (await exists(exe)) return exe
  }
  return undefined
}

async function systemJava(major: number): Promise<string | undefined> {
  const roots = WIN
    ? ['Java', 'Eclipse Adoptium', 'Zulu', 'Microsoft', 'BellSoft', 'Amazon Corretto'].map((d) =>
        path.join(process.env.ProgramFiles ?? 'C:\\Program Files', d)
      )
    : ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines', path.join(os.homedir(), '.sdkman/candidates/java')]
  const dirs = process.env.JAVA_HOME ? [process.env.JAVA_HOME] : []
  for (const r of roots) for (const d of await fs.readdir(r).catch(() => [] as string[])) dirs.push(path.join(r, d))
  for (const d of dirs) {
    const exe = await findIn(d)
    if (exe && (await probeJava(exe)) === major) return exe
  }
  return undefined
}

interface Adoptium {
  binary: { package: { link: string; checksum: string; size: number; name: string } }
  release_name: string
}

const lock = new KeyedMutex()

/** The launcher's own copy of a Java version. Downloaded once, shared by every client. */
export function ensureJava(p: Paths, major: number, note: (s: string) => void = () => {}): Promise<string> {
  return lock.run(String(major), async () => {
    const home = path.join(p.java, String(major))
    const have = await findIn(home)
    if (have && (await probeJava(have)) === major) return have

    note(`Downloading Java ${major}`)
    const osName = WIN ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux'
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x64'
    const staging = path.join(p.java, `.${major}-${newId()}`)
    try {
      const ask = (type: string, a: string) =>
        getJson<Adoptium[]>(
          `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${a}&image_type=${type}&os=${osName}&vendor=eclipse`
        )
      let list = await ask('jre', arch)
      if (!list.length) list = await ask('jdk', arch)
      // Java 8 has no ARM build for Windows, where x64 programs run through emulation.
      if (!list.length && arch !== 'x64') list = await ask('jre', 'x64')
      const pkg = list[0]?.binary.package
      if (!pkg) throw new Error(`Adoptium has no Java ${major} for this system`)
      const file = path.join(p.cache, pkg.name)
      await download({ url: pkg.link, path: file, sha256: pkg.checksum, size: pkg.size })
      note(`Unpacking Java ${major}`)
      await (pkg.name.endsWith('.zip') ? unzip(file, staging) : untar(file, staging))
      const top = (await fs.readdir(staging)).find((d) => !d.startsWith('.'))
      if (!top) throw new Error(`The Java ${major} download was empty`)
      await remove(home)
      await patient(() => fs.rename(path.join(staging, top), home))
      await fs.rm(file, { force: true })
      const exe = await findIn(home)
      if (!exe || (await probeJava(exe)) !== major) throw new Error(`Java ${major} was unpacked but does not run`)
      return exe
    } catch (e) {
      const fallback = await systemJava(major)
      if (fallback) return fallback
      throw e
    } finally {
      await remove(staging)
    }
  })
}

/** On Windows the game runs under javaw, which opens no console window. */
export async function windowless(exe: string): Promise<string> {
  if (!WIN) return exe
  const w = exe.replace(/java\.exe$/i, 'javaw.exe')
  return (await exists(w)) ? w : exe
}
