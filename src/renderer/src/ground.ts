import * as THREE from 'three'
import { rng } from './skin.ts'

/** The surface of Phobos in one-metre blocks: a level place to stand, craters, and a rim against the sky. */
const X = 54
const NEAR = 12
const FAR = 46

const r2 = (() => {
  const r = rng(1877) // the year Asaph Hall found it
  const t = Float32Array.from({ length: 256 * 256 }, r)
  return (x: number, y: number) => t[((y & 255) << 8) | (x & 255)]!
})()
function smooth(x: number, y: number) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  return (r2(ix, iy) * (1 - u) + r2(ix + 1, iy) * u) * (1 - v) + (r2(ix, iy + 1) * (1 - u) + r2(ix + 1, iy + 1) * u) * v
}
const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const CRATERS = [
  { x: 13, z: -17, r: 7, d: 3 },
  { x: -17, z: -13, r: 6, d: 2.6 },
  { x: -4, z: -25, r: 6, d: 2.4 },
  { x: 27, z: -30, r: 10, d: 4 },
  { x: -30, z: -30, r: 9, d: 4 }
]

/** Where the ledge the players stand on breaks off, towards the viewer. */
const brink = (x: number) => 2 + Math.round((smooth(x * 0.31 + 20, 3) - 0.5) * 2.4) + (Math.abs(x) > 9 ? Math.round((Math.abs(x) - 9) * 0.35) : 0)

function height(x: number, z: number): number {
  const away = Math.hypot(x * 0.8, z)
  let h = (smooth(x * 0.1 + 40, z * 0.1 + 9) - 0.5) * 2.2 + (smooth(x * 0.3, z * 0.3) - 0.5) * 1.1
  // Rims left and right that frame the planet, with a gap in the middle.
  h += 13 * step(13, 38, Math.abs(x + 1)) * step(-10, -34, z) * (0.4 + 0.9 * smooth(x * 0.08 + 3, z * 0.08 + 60))
  h += 3.4 * step(8.5, 19, Math.abs(x)) * step(4, -8, z) * (0.3 + smooth(x * 0.2 + 11, z * 0.2))
  for (const c of CRATERS) {
    const d = Math.hypot(x - c.x, z - c.z) / c.r
    if (d < 1) h += c.d * (d * d - 1)
    h += c.d * 0.42 * Math.exp(-(((d - 1.08) / 0.24) ** 2))
  }
  // Level where the players stand.
  h *= 1 - step(11, 7.5, Math.abs(x)) * step(-9, -4, z)
  // The ground curves away. On a moon this small you can see it.
  h -= Math.max(0, away - 9) ** 2 / 170
  // Past the brink it goes down in broken steps.
  const over = z - brink(x)
  if (over >= 0) h = Math.min(h, 0) - 1 - Math.floor(over * 1.5 + smooth(x * 0.45 + 7, z * 0.45 + 31) * 3.2)
  return Math.round(h)
}

export const groundAt = (x: number, z: number) => height(Math.floor(x), Math.floor(z))

/** Sixteen by sixteen grey pixels, tinted per block. */
function texture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const r = rng(27)
  for (let ty = 0; ty < 4; ty++)
    for (let tx = 0; tx < 4; tx++)
      for (let y = 0; y < 16; y++)
        for (let x = 0; x < 16; x++) {
          const clump = smooth((x + tx * 37) * 0.31, (y + ty * 53) * 0.31)
          let v = 0.86 + 0.09 * (clump - 0.5) * 2 + 0.075 * (r() - 0.5)
          if (r() < 0.022) v *= 0.84
          if (r() < 0.03) v *= 1.1
          // A soft edge, so that every block can be told from the next.
          if (y === 15 || x === 15) v *= 0.9
          else if (y === 0 || x === 0) v *= 1.05
          const n = Math.round(Math.min(1, v) * 255)
          g.fillStyle = `rgb(${n},${n},${n})`
          g.fillRect(tx * 16 + x, ty * 16 + y, 1, 1)
        }
  const t = new THREE.CanvasTexture(c)
  t.magFilter = THREE.NearestFilter
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

const DARK = new THREE.Color('#6c6474')
const PALE = new THREE.Color('#c2b6b8')
const RUST = new THREE.Color('#b08a7e')

export function ground(): THREE.Mesh {
  const w = X * 2
  const d = NEAR + FAR
  const map = new Int16Array(w * d)
  const at = (x: number, z: number) => map[(z + FAR) * w + x + X] ?? -99
  for (let z = -FAR; z < NEAR; z++) for (let x = -X; x < X; x++) map[(z + FAR) * w + x + X] = height(x, z)
  // Boulders that landed here and stayed.
  const r = rng(5)
  for (let i = 0; i < 90; i++) {
    const x = Math.floor((r() * 2 - 1) * (X - 3))
    const z = Math.floor(-FAR + 3 + r() * (d - 6))
    if (Math.abs(x) < 14 || z > 1) continue
    const size = r() < 0.25 ? 2 : 1
    const tall = 1 + Math.floor(r() * (size + 0.6))
    for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) map[(z + b + FAR) * w + x + a + X]! += tall - (a + b === 2 ? 1 : 0)
  }
  const solid = (x: number, y: number, z: number) => (x < -X || x >= X || z < -FAR || z >= NEAR ? false : y < at(x, z))

  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const col: number[] = []
  const idx: number[] = []
  const tint = new THREE.Color()
  /** One side of a block. `o` is its corner, `u` and `v` its edges, `n` points out. */
  const face = (o: number[], u: number[], v: number[], n: number[], cell: [number, number, number], depth: number) => {
    const base = pos.length / 3
    const [cx, cy, cz] = cell
    const seed = r2(cx * 3 + cy * 7, cz * 5 + cy * 13)
    const patch = smooth(cx * 0.16 + 5, cz * 0.16 + 77)
    tint.copy(DARK).lerp(PALE, 0.12 + 0.62 * patch + 0.3 * (seed - 0.5)).lerp(RUST, 0.5 * step(0.5, 0.85, smooth(cx * 0.11 + 90, cz * 0.11)))
    if (depth > 0) tint.multiplyScalar(0.93)
    const tx = Math.floor(seed * 4)
    const ty = Math.floor((seed * 16) % 4)
    const shade: number[] = []
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      pos.push(o[0]! + u[0]! * a + v[0]! * b, o[1]! + u[1]! * a + v[1]! * b, o[2]! + u[2]! * a + v[2]! * b)
      nor.push(...n)
      uv.push((tx + 0.002 + a * 0.996) / 4, (ty + 0.002 + b * 0.996) / 4)
      // Corners that touch other blocks get less light from the sky.
      const su = a ? 1 : -1
      const sv = b ? 1 : -1
      const q = (i: number, j: number) => solid(cx + n[0]! + u[0]! * i + v[0]! * j, cy + n[1]! + u[1]! * i + v[1]! * j, cz + n[2]! + u[2]! * i + v[2]! * j)
      const s1 = q(su, 0)
      const s2 = q(0, sv)
      const k = s1 && s2 ? 0 : 3 - Number(s1) - Number(s2) - Number(q(su, sv))
      const light = [0.5, 0.68, 0.86, 1][k]!
      shade.push(light)
      col.push(tint.r * light, tint.g * light, tint.b * light)
    }
    // Split along the brighter diagonal, or the shading would show a crease.
    if (shade[0]! + shade[2]! > shade[1]! + shade[3]!) idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    else idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base)
  }
  for (let z = -FAR; z < NEAR; z++)
    for (let x = -X; x < X; x++) {
      const h = at(x, z)
      face([x, h, z + 1], [1, 0, 0], [0, 0, -1], [0, 1, 0], [x, h - 1, z], 0)
      for (let y = at(x - 1, z); x > -X && y < h; y++) face([x, y, z], [0, 0, 1], [0, 1, 0], [-1, 0, 0], [x, y, z], h - y)
      for (let y = at(x + 1, z); x < X - 1 && y < h; y++) face([x + 1, y, z + 1], [0, 0, -1], [0, 1, 0], [1, 0, 0], [x, y, z], h - y)
      for (let y = z + 1 < NEAR ? at(x, z + 1) : h - 12; y < h; y++) face([x, y, z + 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [x, y, z], h - y)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: texture(), vertexColors: true }))
  m.castShadow = m.receiveShadow = true
  return m
}
