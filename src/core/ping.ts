import { resolveSrv } from 'node:dns/promises'
import { connect } from 'node:net'
import type { ServerStatus } from '../shared/types.ts'
import { parseServer } from './args.ts'

const varint = (n: number) => {
  const out: number[] = []
  do {
    let b = n & 0x7f
    n >>>= 7
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return Buffer.from(out)
}
const packet = (...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([varint(body.length), body])
}
const readVarint = (b: Buffer, at: number): [number, number] | undefined => {
  let v = 0
  for (let i = 0; i < 5; i++) {
    const x = b[at + i]
    if (x === undefined) return undefined
    v |= (x & 0x7f) << (7 * i)
    if (!(x & 0x80)) return [v, at + i + 1]
  }
  throw new Error('bad varint')
}

/** Asks a server for its player count, the same way the in-game server list does. */
export async function pingServer(address: string, timeoutMs = 5000): Promise<ServerStatus> {
  const target = parseServer(address)
  if (!target) return { ok: false, error: 'Not a server address' }
  let { host, port } = target
  if (!/:\d+$/.test(address.trim()) && !/^[\d.]+$/.test(host)) {
    const srv = await resolveSrv(`_minecraft._tcp.${host}`).catch(() => [])
    if (srv[0]) ({ name: host, port } = srv[0])
  }
  return new Promise((resolve) => {
    const sock = connect({ host, port })
    const end = (s: ServerStatus) => {
      sock.destroy()
      resolve(s)
    }
    sock.setTimeout(timeoutMs, () => end({ ok: false, error: 'No answer' }))
    sock.on('error', () => end({ ok: false, error: 'Offline' }))
    let buf = Buffer.alloc(0)
    let sent = 0
    let status: ServerStatus | undefined
    sock.on('connect', () => {
      const name = Buffer.from(target.host)
      const p = Buffer.alloc(2)
      p.writeUInt16BE(port)
      sock.write(packet(varint(0), varint(340), varint(name.length), name, p, varint(1)))
      sock.write(packet(varint(0)))
    })
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      try {
        const len = readVarint(buf, 0)
        if (!len || buf.length < len[1] + len[0]) return
        const body = buf.subarray(len[1], len[1] + len[0])
        buf = buf.subarray(len[1] + len[0])
        if (status) return end({ ...status, latencyMs: Math.round(performance.now() - sent) })
        const id = readVarint(body, 0)!
        const n = readVarint(body, id[1])!
        const j = JSON.parse(body.subarray(n[1], n[1] + n[0]).toString('utf8')) as {
          players?: { online: number; max: number }
          version?: { name: string }
        }
        status = { ok: true, online: j.players?.online, max: j.players?.max, version: j.version?.name }
        sent = performance.now()
        sock.write(packet(varint(1), Buffer.alloc(8)))
        // Some proxies never answer the ping. The player count is still good.
        sock.setTimeout(1500, () => end(status!))
      } catch {
        end({ ok: false, error: 'Not a Minecraft server' })
      }
    })
    sock.on('close', () => end(status ?? { ok: false, error: 'Closed the connection' }))
  })
}
