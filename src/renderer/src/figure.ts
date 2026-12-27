import * as THREE from 'three'
import { parts, rng, type Part, type Skin } from './skin.ts'

/** What a figure on the ground is showing. */
export type Mood = 'stone' | 'waking' | 'awake' | 'fallen'

const PX = 1 / 16
const BLUE = new THREE.Color('#8fcbff')
const CORAL = new THREE.Color('#ff5a40')

type Limb = 'head' | 'body' | 'armR' | 'armL' | 'legR' | 'legL'
/** Where each part hangs from, in pixels above the feet, and how far its box reaches below that. */
const JOINTS: Record<Limb, { x: number; y: number; drop: number }> = {
  head: { x: 0, y: 24, drop: 0 },
  body: { x: 0, y: 24, drop: 12 },
  armR: { x: -4, y: 22, drop: 10 },
  armL: { x: 4, y: 22, drop: 10 },
  legR: { x: -1.95, y: 12, drop: 12 },
  legL: { x: 1.95, y: 12, drop: 12 }
}

/** A box whose six sides show the right piece of the skin. */
function box({ size: [w, h, d] }: Part, [u, v]: [number, number], grow: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry((w + grow * 2) * PX, (h + grow * 2) * PX, (d + grow * 2) * PX)
  const uv = g.attributes.uv as THREE.BufferAttribute
  // three.js order: +x -x +y -y +z -z. The player looks along +z, so +x is their left.
  const sides: [number, number, number, number][] = [
    [u + d + w, v + d, d, h],
    [u, v + d, d, h],
    [u + d, v, w, d],
    [u + d + w, v, w, d],
    [u + d, v + d, w, h],
    [u + 2 * d + w, v + d, w, h]
  ]
  sides.forEach(([x, y, sw, sh], i) => {
    const a = i * 4
    uv.setXY(a, x / 64, 1 - y / 64)
    uv.setXY(a + 1, (x + sw) / 64, 1 - y / 64)
    uv.setXY(a + 2, x / 64, 1 - (y + sh) / 64)
    uv.setXY(a + 3, (x + sw) / 64, 1 - (y + sh) / 64)
  })
  return g
}

function picture(skin: Skin) {
  const t = new THREE.CanvasTexture(skin.canvas)
  t.magFilter = t.minFilter = THREE.NearestFilter
  t.generateMipmaps = false
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

const ease = (from: number, to: number, dt: number, speed: number) => from + (to - from) * (1 - Math.exp(-dt * speed))

export class Figure {
  readonly group = new THREE.Group()
  /** Turns and topples as one piece. */
  private pose = new THREE.Group()
  private limb = {} as Record<Limb, THREE.Group>
  private geometries: THREE.BufferGeometry[] = []
  private texture: THREE.CanvasTexture
  private skin: Skin
  private material: THREE.MeshStandardMaterial
  private uniforms = {
    uWake: { value: 0 },
    uBase: { value: 0 },
    uEdge: { value: 0 },
    uHurt: { value: 0 },
    uGlow: { value: BLUE },
    uFocus: { value: 0 }
  }
  mood: Mood = 'stone'
  private progress = 0
  private fall = 0
  private life = 0
  private cheer = -1
  private born = 0
  private leaving = -1
  private walk = 0
  private phase: number
  private stance: number
  private look = { yaw: 0, pitch: 0 }
  /** Where it should stand. It walks there when the line-up changes. */
  readonly spot = new THREE.Vector3()
  facing = 0
  selected = false
  gone = false

  constructor(
    readonly id: string,
    skin: Skin
  ) {
    const r = rng([...id].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) | 0)
    this.phase = r() * 10
    this.stance = r() - 0.5
    this.skin = skin
    this.texture = picture(skin)
    this.material = new THREE.MeshStandardMaterial({ map: this.texture, alphaTest: 0.5, roughness: 0.92, metalness: 0, side: THREE.DoubleSide })
    this.material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms)
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vHigh; uniform float uBase; attribute float rest;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHigh = rest;')
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vHigh; uniform float uWake, uEdge, uHurt, uFocus; uniform vec3 uGlow;
          float pixel(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float grain = pixel(vMapUv * 64.);
          // Colour climbs from the feet to the head, one skin pixel at a time.
          float level = vHigh + (grain - .5) * .16;
          float front = uWake * 1.24 - .12;
          float awake = step(level, front);
          float lum = dot(diffuseColor.rgb, vec3(.3, .55, .15));
          vec3 rock = vec3(.27, .245, .275) * (.16 + 1.42 * pow(lum, .42)) * (.9 + .2 * grain);
          rock = mix(rock, vec3(.36, .13, .10) * (.4 + 1.1 * sqrt(lum)), uHurt * .8);
          diffuseColor.rgb = mix(rock, diffuseColor.rgb, awake);
          float rim = uEdge * smoothstep(.055, 0., abs(level - front)) * step(.3, grain);`
        )
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uGlow * uGlow * rim * 1.5 + diffuseColor.rgb * uFocus * .10;')
    }
    for (const name of Object.keys(JOINTS) as Limb[]) {
      const g = new THREE.Group()
      g.position.set(JOINTS[name].x * PX, JOINTS[name].y * PX, 0)
      this.limb[name] = g
      this.pose.add(g)
    }
    this.build()
    this.pose.scale.setScalar(0.9375)
    this.group.add(this.pose)
  }

  /** Another player: the colours of the new skin climb up over stone, like at the start. */
  dress(skin: Skin) {
    if (skin === this.skin) return
    this.skin = skin
    this.texture.dispose()
    this.material.map = this.texture = picture(skin)
    this.build()
    if (this.mood !== 'awake') return
    this.uniforms.uWake.value = 0
    this.cheer = 0
  }

  private build() {
    this.geometries.forEach((g) => g.dispose())
    this.geometries = []
    const p = parts(this.skin.slim)
    for (const name of Object.keys(JOINTS) as Limb[]) {
      const j = JOINTS[name]
      const part = p[name]
      const g = this.limb[name]
      g.clear()
      const arm = name === 'armR' ? -part.size[0] / 2 : name === 'armL' ? part.size[0] / 2 : 0
      const middle = name === 'head' ? part.size[1] / 2 : part.size[1] / 2 - j.drop
      for (const [at, grow] of [[part.at, 0], [part.over, name === 'head' ? 0.5 : 0.27]] as const) {
        const geo = box(part, at, grow)
        geo.translate(arm * PX, middle * PX, 0)
        // Height on the standing figure, 0 at the feet and 1 at the crown, whatever the pose.
        const pos = geo.attributes.position!
        geo.setAttribute('rest', new THREE.Float32BufferAttribute(Array.from({ length: pos.count }, (_, i) => (pos.getY(i) + j.y * PX) / 2), 1))
        const m = new THREE.Mesh(geo, this.material)
        m.castShadow = m.receiveShadow = true
        this.geometries.push(geo)
        g.add(m)
      }
    }
  }

  set(mood: Mood, progress: number) {
    if (mood === 'awake' && this.mood !== 'awake' && this.born > 0) this.cheer = 0
    if (mood === 'waking' && this.mood !== 'waking') this.progress = Math.min(this.progress, 0.02)
    this.mood = mood
    if (mood === 'waking') this.progress = Math.max(this.progress, progress)
  }
  leave() {
    if (this.leaving < 0) this.leaving = 0
  }

  /** Anything still on its way to where it belongs, so that a still picture knows when it is done. */
  step(dt: number, time: number, gaze: THREE.Vector3, calm: boolean): boolean {
    const u = this.uniforms
    const k = calm ? 1 : dt
    this.born = Math.min(1, this.born + k * 1.7)
    if (this.leaving >= 0) {
      this.leaving += k * 2
      if (this.leaving >= 1) this.gone = true
    }
    const speed = calm ? 1000 : 1
    const goal = this.mood === 'awake' ? 1 : this.mood === 'waking' ? 0.04 + 0.9 * this.progress : 0
    const before = u.uWake.value
    u.uWake.value = ease(before, goal, dt, (goal < before ? 1.4 : 2.2) * speed)
    if (this.mood === 'awake' && u.uWake.value > 0.995) u.uWake.value = 1
    u.uEdge.value = ease(u.uEdge.value, this.mood === 'waking' || (this.mood === 'awake' && u.uWake.value < 0.98) ? 1 : 0, dt, 4 * speed)
    u.uHurt.value = ease(u.uHurt.value, this.mood === 'fallen' ? 1 : 0, dt, 2.5 * speed)
    u.uGlow.value = this.mood === 'fallen' ? CORAL : BLUE
    u.uFocus.value = ease(u.uFocus.value, this.selected ? 1 : 0, dt, 6 * speed)
    this.fall = this.mood === 'fallen' ? Math.min(1, this.fall + k * 1.5) : ease(this.fall, 0, dt, 4 * speed)
    this.life = ease(this.life, this.mood === 'awake' ? 1 : 0, dt, 2 * speed)

    const here = this.group.position
    const dx = this.spot.x - here.x
    const dz = this.spot.z - here.z
    const far = Math.hypot(dx, dz)
    if (this.born < 0.05 || calm) here.copy(this.spot)
    else if (far > 0.002) {
      const go = Math.min(1, (dt * Math.max(1.6, far * 2.4)) / far)
      here.x += dx * go
      here.z += dz * go
      here.y = ease(here.y, this.spot.y, dt, 8)
    }
    this.walk = ease(this.walk, far > 0.06 && !calm ? 1 : 0, dt, 9)

    const t = time + this.phase
    const { head, body, armR, armL, legR, legL } = this.limb
    const swing = Math.sin(t * 9) * 0.6 * this.walk
    const breath = Math.sin(t * 1.5) * this.life
    // Awake, the head follows the pointer. The body only turns a little with it.
    const want = this.life > 0.3 ? gaze.clone().sub(here) : undefined
    const yaw = want ? THREE.MathUtils.clamp(Math.atan2(want.x, want.z) - this.facing, -0.95, 0.95) : this.stance * 0.35
    const pitch = want ? THREE.MathUtils.clamp(-Math.atan2(want.y - 1.6, Math.hypot(want.x, want.z)), -0.5, 0.45) : 0.02
    this.look.yaw = ease(this.look.yaw, yaw, dt, 5 * speed)
    this.look.pitch = ease(this.look.pitch, pitch, dt, 5 * speed)

    // Up for the first time: a small hop, light because the moon hardly pulls, and one wave.
    let hop = 0
    let wave = 0
    if (this.cheer >= 0) {
      this.cheer += k / 2.6
      const c = Math.min(1, this.cheer)
      hop = c < 0.5 ? Math.sin(c * 2 * Math.PI) * 0.34 : 0
      wave = Math.sin(Math.min(1, Math.max(0, (c - 0.12) / 0.8)) * Math.PI)
      if (c >= 1) this.cheer = -1
    }

    head.rotation.set(this.look.pitch + breath * 0.012, this.look.yaw, 0)
    body.rotation.set(0, 0, 0)
    armR.rotation.set(swing + breath * 0.02, 0, -0.05 - breath * 0.022 - 0.04 * Math.abs(this.stance))
    armL.rotation.set(-swing - breath * 0.02, 0, 0.05 + breath * 0.022)
    if (wave) {
      armR.rotation.z = -wave * (2.55 + 0.22 * Math.sin(t * 13))
      armR.rotation.x *= 1 - wave
    }
    legR.rotation.set(-swing, 0, 0)
    legL.rotation.set(swing, 0, 0)
    // Tips over backwards and bounces once.
    const f = this.fall
    const tip = f < 0.62 ? (f / 0.62) ** 2 : 1 - 0.08 * Math.sin(((f - 0.62) / 0.38) * Math.PI)
    if (f > 0.01) {
      armR.rotation.z -= 0.9 * tip
      armL.rotation.z += 0.7 * tip
      legL.rotation.z += 0.16 * tip
    }
    this.pose.rotation.set((-Math.PI / 2) * tip, this.facing * (1 - tip) + (this.facing + this.stance) * tip, 0, 'YXZ')
    this.pose.position.set(0, hop + 0.14 * tip, 0.85 * tip)
    const grown = 1 - (1 - this.born) ** 3
    this.pose.scale.setScalar(0.9375 * (this.leaving >= 0 ? Math.max(0.001, 1 - this.leaving ** 2) : 0.4 + 0.6 * grown))
    return this.mood === 'waking' || Math.abs(u.uWake.value - goal) > 0.004 || far > 0.002 || this.walk > 0.001 || Math.abs(this.look.yaw - yaw) > 0.002 || this.leaving >= 0 || this.born < 1 || (this.fall > 0.001 && this.fall < 1)
  }

  dispose() {
    this.geometries.forEach((g) => g.dispose())
    this.texture.dispose()
    this.material.dispose()
  }
}
