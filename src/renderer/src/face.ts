import type { Account } from '../../shared/types.ts'

/** The six sides of a Minecraft head, each 8 by 8 pixels, in the order three.js wants them: +x -x +y -y +z -z. */
export type Head = HTMLCanvasElement[]

const SIDES: [number, number][] = [[16, 8], [0, 8], [8, 0], [16, 0], [8, 8], [24, 8]]
const FRONT = 4

const cache = new Map<string, Promise<Head>>()

function blank(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = c.height = 8
  return [c, c.getContext('2d')!]
}

function hash(s: string) {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}

/** A made-up head for accounts without a skin. The same name always gets the same one. */
function invent(name: string): Head {
  let h = hash(name)
  const next = (n: number) => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
    return h % n
  }
  const skin = ['#c98f6b', '#e0b08c', '#8d5a3c', '#b57a55', '#f0c8a4'][next(5)]!
  const hair = ['#3a241a', '#6b2320', '#1f2933', '#8a5a2b', '#5c5470', '#d8c7a8'][next(6)]!
  const eye = ['#2f6f8f', '#4d7a3a', '#7a3b8f', '#a33327'][next(4)]!
  const fringe = Array.from({ length: 8 }, () => 1 + next(2))
  return SIDES.map((_, side) => {
    const [c, g] = blank()
    g.fillStyle = side === 2 ? hair : skin
    g.fillRect(0, 0, 8, 8)
    g.fillStyle = hair
    if (side === 5) g.fillRect(0, 0, 8, 7)
    else if (side < 2) g.fillRect(0, 0, 8, 4)
    if (side === FRONT) {
      fringe.forEach((n, x) => g.fillRect(x, 0, 1, n))
      g.fillStyle = '#f6efe8'
      g.fillRect(1, 4, 1, 1)
      g.fillRect(6, 4, 1, 1)
      g.fillStyle = eye
      g.fillRect(2, 4, 1, 1)
      g.fillRect(5, 4, 1, 1)
      g.fillStyle = 'rgba(0,0,0,.28)'
      g.fillRect(3, 6, 2, 1)
    }
    return c
  })
}

export function headOf(account: Pick<Account, 'name' | 'skin'>): Promise<Head> {
  const key = account.skin ?? `name:${account.name}`
  let p = cache.get(key)
  if (!p) {
    p = !account.skin
      ? Promise.resolve(invent(account.name))
      : new Promise<Head>((resolve) => {
          const img = new Image()
          img.onload = () =>
            resolve(
              SIDES.map(([x, y]) => {
                const [c, g] = blank()
                g.imageSmoothingEnabled = false
                g.drawImage(img, x, y, 8, 8, 0, 0, 8, 8)
                g.drawImage(img, x + 32, y, 8, 8, 0, 0, 8, 8)
                return c
              })
            )
          img.onerror = () => resolve(invent(account.name))
          img.src = account.skin!
        })
    cache.set(key, p)
  }
  return p
}

export const frontOf = async (a: Pick<Account, 'name' | 'skin'>) => (await headOf(a))[FRONT]!
