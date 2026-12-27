import type { Account } from '../../shared/types.ts'

/** A complete 64 by 64 Minecraft skin, and whether its arms are three pixels wide instead of four. */
export interface Skin {
  canvas: HTMLCanvasElement
  slim: boolean
}
type Who = Pick<Account, 'name' | 'skin'>

export interface Part {
  /** Top left corner of the box in the skin, and of its outer layer. */
  at: [number, number]
  over: [number, number]
  /** Width, height, depth in pixels. */
  size: [number, number, number]
}
export const parts = (slim: boolean): Record<'head' | 'body' | 'armR' | 'armL' | 'legR' | 'legL', Part> => ({
  head: { at: [0, 0], over: [32, 0], size: [8, 8, 8] },
  body: { at: [16, 16], over: [16, 32], size: [8, 12, 4] },
  armR: { at: [40, 16], over: [40, 32], size: [slim ? 3 : 4, 12, 4] },
  armL: { at: [32, 48], over: [48, 48], size: [slim ? 3 : 4, 12, 4] },
  legR: { at: [0, 16], over: [0, 32], size: [4, 12, 4] },
  legL: { at: [16, 48], over: [0, 48], size: [4, 12, 4] }
})

const cache = new Map<string, Promise<Skin>>()

function sheet(w = 64, h = 64): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingEnabled = false
  return [c, g]
}

export function hash(s: string) {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// --------------------------------------------------------------- made up

const SKIN = ['#b97f5e', '#d9a27c', '#7d4c33', '#a2694a', '#ecc09b']
const HAIR = ['#33201a', '#702a20', '#1c222c', '#8f5a2a', '#cfb98f', '#4a4358']
const OUTFITS = [
  { top: '#c4562f', trim: '#f1d9b8', legs: '#2f3546', shoes: '#1d1c22' },
  { top: '#2d5f73', trim: '#a9d8dc', legs: '#3b2f2c', shoes: '#1f1a18' },
  { top: '#e0b04a', trim: '#5a3a22', legs: '#39474a', shoes: '#22262a' },
  { top: '#4f6a45', trim: '#d8d2a5', legs: '#4a3a30', shoes: '#231d1a' },
  { top: '#6a4a78', trim: '#e6c3d2', legs: '#26283a', shoes: '#17171f' },
  { top: '#e8e1d6', trim: '#b23c34', legs: '#35384a', shoes: '#c9c0b4' }
]

/** A made-up skin for accounts without one. The same name always gets the same one. */
function invent(name: string): Skin {
  const [canvas, g] = sheet()
  const r = rng(hash(name.toLowerCase()))
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!
  const skin = pick(SKIN)
  const hair = pick(HAIR)
  const eye = pick(['#3b7d9a', '#567f42', '#7a5136', '#4a4f8f'])
  const { top, trim, legs, shoes } = pick(OUTFITS)
  const open = r() < 0.5
  /** Fills with small changes in brightness, the way skins are shaded by hand. */
  const fill = (x: number, y: number, w: number, h: number, color: string, amount = 0.1, fall = 0.14) => {
    const n = parseInt(color.slice(1), 16)
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = 1 + (r() - 0.5) * amount - (h > 1 ? (j / h) * fall : 0)
        g.fillStyle = `rgb(${[16, 8, 0].map((s) => Math.min(255, ((n >> s) & 255) * k)).join()})`
        g.fillRect(x + i, y + j, 1, 1)
      }
  }
  const p = parts(false)
  /** Paints all six sides of a box; `from` and `to` are rows on its sides. */
  const box = (at: [number, number], [w, h, d]: Part['size'], color: string, from = 0, to = h, ends = true) => {
    fill(at[0], at[1] + d + from, 2 * (w + d), to - from, color)
    if (ends && from === 0) fill(at[0] + d, at[1], w, d, color)
    if (ends && to === h) fill(at[0] + d + w, at[1], w, d, color, 0.05, 0.3)
  }
  box(p.head.at, p.head.size, skin)
  box(p.body.at, p.body.size, top)
  for (const a of [p.armR, p.armL]) {
    box(a.at, a.size, top, 0, 9)
    box(a.at, a.size, trim, 9, 10, false)
    box(a.at, a.size, skin, 10, 12)
  }
  for (const l of [p.legR, p.legL]) {
    box(l.at, l.size, legs, 0, 10)
    box(l.at, l.size, shoes, 10, 12)
  }
  // Clothes: a collar and either an open jacket or a band across the chest.
  if (open) {
    fill(23, 20, 2, 12, trim)
    fill(22, 20, 1, 5, trim)
    fill(25, 20, 1, 4, trim)
  } else {
    fill(16, 23, 24, 2, trim)
    fill(22, 20, 4, 1, skin)
  }
  fill(16, 31, 24, 1, shoes)
  // Hair: a cap on the head and a fringe on the layer above it.
  fill(8, 0, 8, 8, hair)
  fill(24, 8, 8, 7, hair)
  const long = r() < 0.4
  for (const x of [0, 16]) fill(x, 8, 8, long ? 7 : 4, hair)
  if (!long) {
    fill(0, 12, 3, 2, hair)
    fill(21, 12, 3, 2, hair)
  }
  fill(40, 0, 8, 8, hair)
  for (let x = 0; x < 8; x++) fill(40 + x, 8, 1, x === 0 || x === 7 ? 3 + Math.floor(r() * 2) : 1 + Math.floor(r() * 2.4), hair)
  for (const x of [32, 48]) for (let i = 0; i < 8; i++) fill(x + i, 8, 1, 3 + (long ? 3 : 0) + Math.floor(r() * 2), hair)
  for (let i = 0; i < 8; i++) fill(56 + i, 8, 1, long ? 8 : 5 + Math.floor(r() * 2), hair)
  // Face.
  const dot = (x: number, y: number, c: string) => {
    g.fillStyle = c
    g.fillRect(x, y, 1, 1)
  }
  dot(9, 12, '#f7f3ee')
  dot(14, 12, '#f7f3ee')
  dot(10, 12, eye)
  dot(13, 12, eye)
  g.fillStyle = 'rgba(40,10,5,.12)'
  g.fillRect(11, 13, 2, 1)
  g.fillStyle = 'rgba(60,10,5,.3)'
  g.fillRect(11, 14, 2, 1)
  return { canvas, slim: false }
}

// ------------------------------------------------------------------ real

/** Brings any skin into today's layout. Skins from before 2014 are half as high and share limbs. */
function modern(img: HTMLImageElement): Skin {
  const [canvas, g] = sheet()
  const old = img.height < img.width
  g.drawImage(img, 0, 0, 64, old ? 32 : 64)
  if (old) {
    const mirror = (x: number, y: number, w: number, h: number, tx: number, ty: number) => {
      g.save()
      g.translate(tx + w, ty)
      g.scale(-1, 1)
      g.drawImage(canvas, x, y, w, h, 0, 0, w, h)
      g.restore()
    }
    for (const [from, to] of [[0, 16], [40, 32]] as const) {
      mirror(from + 4, 16, 4, 4, to + 4, 48)
      mirror(from + 8, 16, 4, 4, to + 8, 48)
      mirror(from, 20, 4, 12, to + 8, 52)
      mirror(from + 4, 20, 4, 12, to + 4, 52)
      mirror(from + 8, 20, 4, 12, to, 52)
      mirror(from + 12, 20, 4, 12, to + 12, 52)
    }
  }
  const slim = !old && g.getImageData(54, 20, 1, 1).data[3] === 0
  // The inner layer is always solid in the game, even where the file says otherwise.
  const all = g.getImageData(0, 0, 64, 64)
  for (const { at, size: [w, h, d] } of Object.values(parts(slim)))
    for (let y = at[1]; y < at[1] + d + h; y++) for (let x = at[0]; x < at[0] + 2 * (w + d); x++) all.data[(y * 64 + x) * 4 + 3] = 255
  g.putImageData(all, 0, 0)
  return { canvas, slim }
}

export function skinOf(who: Who): Promise<Skin> {
  const key = who.skin ?? `name:${who.name}`
  let p = cache.get(key)
  if (!p) {
    p = !who.skin
      ? Promise.resolve(invent(who.name))
      : new Promise<Skin>((resolve) => {
          const img = new Image()
          img.onload = () => resolve(modern(img))
          img.onerror = () => resolve(invent(who.name))
          img.src = who.skin!
        })
    cache.set(key, p)
  }
  return p
}

/** Draws the player from the front, one canvas pixel per skin pixel: 16 by 32, or the head alone. */
export async function paintFront(who: Who, target: HTMLCanvasElement, headOnly: boolean) {
  const { canvas, slim } = await skinOf(who)
  const g = target.getContext('2d')!
  g.imageSmoothingEnabled = false
  g.clearRect(0, 0, target.width, target.height)
  const p = parts(slim)
  const put = (part: Part, x: number, y: number) => {
    const [w, h, d] = part.size
    for (const [u, v] of [part.at, part.over]) g.drawImage(canvas, u + d, v + d, w, h, x, y, w, h)
  }
  if (headOnly) return put(p.head, 0, 0)
  const arm = p.armR.size[0]
  put(p.head, 4, 0)
  put(p.body, 4, 8)
  put(p.armR, 4 - arm, 8)
  put(p.armL, 12, 8)
  put(p.legR, 4, 20)
  put(p.legL, 8, 20)
}
