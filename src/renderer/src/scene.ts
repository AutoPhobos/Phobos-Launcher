import * as THREE from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import type { SessionPhase } from '../../shared/types.ts'
import type { Head } from './face.ts'

export type View = 'orbit' | 'instances' | 'accounts' | 'settings'

export interface OrbitItem {
  id: string
  phase: SessionPhase
  progress: number
  head: Head
  lite: boolean
}
export interface LabelSpot {
  id: string
  x: number
  y: number
  /** The moon is in front of it. */
  hidden: boolean
}

const BONE = new THREE.Color('#f3e6db')
const ALIVE = new THREE.Color('#8cc7e8')
const DUST = new THREE.Color('#e8b04b')
const RED = new THREE.Color('#ff4a36')
const SUN = new THREE.Vector3(-0.86, 0.46, -0.2).normalize()
const TRAIL = 56

// ------------------------------------------------------------------ noise

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NOISE = /* glsl */ `
  float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
`

// ------------------------------------------------------------------- moon

/** Phobos: 27 by 22 by 18 km, one crater nearly half as wide as the moon itself, and grooves running away from it. */
const AXES = new THREE.Vector3(1.34, 1.02, 1.1)
const STICKNEY = new THREE.Vector3(-0.8, 0.2, 0.62).normalize()

interface Crater {
  dir: THREE.Vector3
  size: number
  depth: number
}
const craters: Crater[] = (() => {
  const r = rng(1877) // the year Asaph Hall found it
  const list: Crater[] = [{ dir: STICKNEY, size: 0.4, depth: 0.17 }]
  for (let i = 0; i < 420; i++) {
    const dir = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize()
    const size = 0.02 + 0.25 * Math.pow(r(), 5.5)
    if (size > 0.09 && dir.angleTo(STICKNEY) < 0.7) continue
    list.push({ dir, size, depth: size * (0.18 + 0.2 * r()) })
  }
  return list
})()

function surface(dir: THREE.Vector3): number {
  let h = 1 / Math.sqrt((dir.x / AXES.x) ** 2 + (dir.y / AXES.y) ** 2 + (dir.z / AXES.z) ** 2)
  h += 0.035 * Math.sin(dir.x * 4.1 + 1.3) * Math.sin(dir.y * 3.7 + 0.4) + 0.028 * Math.sin(dir.z * 5.3 + dir.x * 2.2)
  h += 0.05 * Math.sin(dir.y * 2.3 - dir.x * 3.1) * Math.cos(dir.z * 2.7 + 0.8) + 0.02 * Math.sin(dir.x * 11 + dir.z * 7) * Math.sin(dir.y * 9)
  // Nothing on a real moon is perfectly round.
  const wobble = 1 + 0.09 * Math.sin(dir.x * 13 + dir.y * 7) + 0.07 * Math.sin(dir.y * 17 - dir.z * 11)
  for (const c of craters) {
    const dot = dir.dot(c.dir)
    if (dot < Math.cos(c.size * 1.9)) continue
    const d = (Math.acos(Math.min(1, dot)) / c.size) * wobble
    if (d < 1) h += c.depth * (d * d - 1) * 0.92
    // The rim: thrown-up material that fades outwards.
    h += c.depth * 0.3 * Math.exp(-(((d - 1.02) / 0.22) ** 2))
  }
  const away = dir.angleTo(STICKNEY)
  if (away > 0.5 && away < 1.9) {
    const side = new THREE.Vector3().crossVectors(STICKNEY, dir)
    const turn = Math.atan2(side.y, side.x)
    h -= 0.009 * Math.pow(Math.max(0, Math.sin(turn * 17 + away * 1.4)), 6) * Math.sin(((away - 0.5) / 1.4) * Math.PI)
  }
  return h
}

function moon(): THREE.Mesh {
  const g = new THREE.SphereGeometry(1, 300, 200)
  const pos = g.attributes.position as THREE.BufferAttribute
  const blue = new Float32Array(pos.count)
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize()
    const a = v.angleTo(STICKNEY)
    // Colour images show bluish, fresher ground around Stickney.
    blue[i] = Math.exp(-(((a - 0.47) / 0.24) ** 2)) * (0.6 + 0.4 * Math.sin(v.x * 9 + v.y * 5))
    v.multiplyScalar(surface(v))
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  g.setAttribute('blue', new THREE.BufferAttribute(blue, 1))
  g.computeVertexNormals()
  // The sphere's seam has two vertices per point, which would show as a line.
  const n = g.attributes.normal as THREE.BufferAttribute
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  for (let row = 0; row <= 200; row++) {
    const i = row * 301
    a.fromBufferAttribute(n, i).add(b.fromBufferAttribute(n, i + 300)).normalize()
    n.setXYZ(i, a.x, a.y, a.z)
    n.setXYZ(i + 300, a.x, a.y, a.z)
  }
  const m = new THREE.ShaderMaterial({
    uniforms: { sun: { value: SUN }, heat: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float blue; varying vec3 vN, vP, vV; varying float vBlue;
      void main() { vN = normal; vP = position; vBlue = blue; vec4 w = modelMatrix * vec4(position, 1.);
        vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sun; uniform float heat; varying vec3 vN, vP, vV; varying float vBlue; ${NOISE}
      float relief(vec3 p) { return fbm(p * 9.) * .6 + noise(p * 46.) * .16 + noise(p * 110.) * .07; }
      void main() {
        vec3 n = normalize(vN); vec2 e = vec2(.006, 0.); float h = relief(vP);
        vec3 slope = vec3(relief(vP + e.xyy) - h, relief(vP + e.yxy) - h, relief(vP + e.yyx) - h) / e.x;
        n = normalize(n - .026 * (slope - n * dot(slope, n)));
        float tone = .72 + .55 * fbm(vP * 3.1 + 4.);
        vec3 ground = mix(vec3(.30, .19, .155), vec3(.23, .27, .33), clamp(vBlue * .85, 0., 1.)) * tone;
        float lit = max(dot(n, sun), 0.);
        lit = pow(lit, .8);
        vec3 c = ground * lit * vec3(3.5, 3.1, 2.8);
        // Light thrown up by Mars, which fills a quarter of the sky here.
        float fill = max(dot(n, normalize(vec3(.35, -.8, .5))) * .6 + .4, 0.);
        c += ground * fill * vec3(.62, .11, .06) * (1. + heat);
        float rim = pow(1. - max(dot(n, normalize(vV)), 0.), 3.);
        c += vec3(.55, .05, .03) * rim * .35 * smoothstep(-.7, .5, dot(n, vec3(.7, -.3, .2)));
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
  return new THREE.Mesh(g, m)
}

// ------------------------------------------------------------------- mars

const MARS_R = 40
function mars(): THREE.Group {
  const group = new THREE.Group()
  const vertexShader = /* glsl */ `varying vec3 vN, vV; void main() { vN = normalize(mat3(modelMatrix) * normal);
    vec4 w = modelMatrix * vec4(position, 1.); vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(MARS_R, 160, 120),
    new THREE.ShaderMaterial({
      uniforms: { sun: { value: SUN } },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform vec3 sun; varying vec3 vN, vV; ${NOISE}
        void main() {
          vec3 n = normalize(vN); vec3 q = n * 6.; q += .9 * fbm(q * 1.4);
          float land = fbm(q * 1.7); float fine = fbm(q * 9.);
          vec3 c = mix(vec3(.17, .035, .022), vec3(.62, .17, .07), smoothstep(.28, .66, land));
          c = mix(c, vec3(.80, .36, .17), smoothstep(.55, .8, land + .25 * fine - .1) * .6);
          c *= .7 + .6 * fine;
          float s = dot(n, sun); float day = smoothstep(-.12, .75, s);
          c *= .03 + .5 * day;
          float haze = pow(1. - max(dot(n, normalize(vV)), 0.), 2.6);
          c += vec3(.95, .36, .18) * haze * (.05 + .42 * day);
          gl_FragColor = vec4(c, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    })
  )
  const air = new THREE.Mesh(
    new THREE.SphereGeometry(MARS_R * 1.022, 160, 120),
    new THREE.ShaderMaterial({
      uniforms: { sun: { value: SUN } },
      vertexShader,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fragmentShader: /* glsl */ `
        uniform vec3 sun; varying vec3 vN, vV;
        void main() { vec3 n = normalize(vN); float d = -dot(n, normalize(vV));
          float a = pow(clamp(d / .21, 0., 1.), 3.2); float day = smoothstep(-.3, .6, dot(n, sun));
          gl_FragColor = vec4(mix(vec3(.75, .12, .06), vec3(.95, .50, .32), day) * a * (.08 + .5 * day), 1.); }`
    })
  )
  group.add(ball, air)
  group.position.set(9, -42.6, -17)
  return group
}

function stars(): THREE.Points {
  const r = rng(7)
  const pos: number[] = []
  const size: number[] = []
  for (let i = 0; i < 700; i++) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, -r()).normalize().multiplyScalar(120)
    pos.push(v.x, v.y, v.z)
    size.push(0.9 + 2.2 * Math.pow(r(), 5))
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1))
  return new THREE.Points(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { dpr: { value: 1 } },
      vertexShader: `attribute float size; uniform float dpr; varying float vS; void main() { vS = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = (size + .8) * dpr; }`,
      fragmentShader: `varying float vS; void main() { float d = length(gl_PointCoord - .5); gl_FragColor = vec4(1., .88, .8, smoothstep(.5, .1, d) * min(1., .3 + vS * .3)); }`
    })
  )
}

// ---------------------------------------------------------------- clients

class Satellite {
  readonly group = new THREE.Group()
  readonly cube: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial[]>
  readonly trail: Line2
  readonly flash: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>
  private e1: THREE.Vector3
  private e2: THREE.Vector3
  private angle: number
  private climb = 0
  private color = DUST.clone()
  private flashAt = -1
  private leaving = 0
  private fall = 0
  private fallFrom = 0
  readonly at = new THREE.Vector3()
  gone = false

  constructor(
    public item: OrbitItem,
    readonly slot: number
  ) {
    const normal = new THREE.Vector3(0.26 * Math.sin(slot * 2.4 + 0.5), 1, 0.42 + 0.2 * Math.cos(slot * 1.9)).normalize()
    this.e1 = new THREE.Vector3(1, 0, 0).cross(normal).normalize()
    this.e2 = new THREE.Vector3().crossVectors(normal, this.e1)
    this.angle = 2.4 + slot * 1.7
    const size = item.lite ? 0.17 : 0.23
    this.cube = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, size),
      item.head.map((c) => {
        const map = new THREE.CanvasTexture(c)
        map.magFilter = THREE.NearestFilter
        map.minFilter = THREE.LinearFilter
        map.colorSpace = THREE.SRGBColorSpace
        return new THREE.MeshStandardMaterial({ map, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.4, roughness: 1, transparent: true })
      })
    )
    this.trail = new Line2(
      new LineGeometry(),
      new LineMaterial({ linewidth: 2.6, vertexColors: true, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthWrite: false })
    )
    this.trail.frustumCulled = false
    this.flash = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1, 48),
      new THREE.MeshBasicMaterial({ color: ALIVE, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
    )
    this.group.add(this.cube, this.trail, this.flash)
    if (item.phase === 'ready') this.climb = 1
  }

  private get radius() {
    return 1.78 + 0.24 * (this.slot % 6)
  }
  private dirAt(a: number, out: THREE.Vector3) {
    return out.copy(this.e1).multiplyScalar(Math.cos(a)).addScaledVector(this.e2, Math.sin(a))
  }

  set(item: OrbitItem) {
    if (item.phase === 'ready' && this.item.phase !== 'ready') this.flashAt = 0
    if (item.phase === 'crashed' && this.item.phase !== 'crashed') this.fallFrom = this.climb
    this.item = item
  }
  leave() {
    if (!this.leaving) this.leaving = 0.001
  }

  step(dt: number, camera: THREE.Camera) {
    const { phase, progress } = this.item
    const parked = phase === 'queued' || phase === 'failed'
    const goal = parked ? 0 : phase === 'ready' || phase === 'stopping' ? 1 : phase === 'crashed' ? 0 : Math.min(0.9, progress)
    if (phase === 'crashed') {
      this.fall = Math.min(1, this.fall + dt / 2.2)
      this.climb = this.fallFrom * (1 - this.fall * this.fall)
    } else if (phase !== 'stopped') this.climb += (goal - this.climb) * (1 - Math.exp(-dt * 1.6))
    if (phase === 'stopped') this.leave()
    if (this.leaving) {
      this.leaving += dt / 1.3
      if (this.leaving >= 1) this.gone = true
    }

    const speed = 0.42 * Math.pow(1.78 / this.radius, 1.5)
    if (this.climb > 0.01) this.angle += dt * speed * Math.min(1, 0.25 + this.climb) * (phase === 'crashed' && this.fall >= 1 ? 0 : 1)

    const dir = this.dirAt(this.angle, new THREE.Vector3())
    const ground = surface(dir) + 0.07
    const ease = this.climb * this.climb * (3 - 2 * this.climb)
    const height = ground + (this.radius - ground) * ease + this.leaving * 1.6
    this.at.copy(dir).multiplyScalar(height)

    const want = phase === 'crashed' || phase === 'failed' ? RED : phase === 'ready' ? ALIVE : DUST
    this.color.lerp(want, 1 - Math.exp(-dt * 5))
    const fade = Math.max(0, 1 - this.leaving)

    this.cube.position.copy(this.at)
    this.cube.lookAt(camera.position)
    // Turned a little to the side, so it reads as a cube and not as a tile.
    this.cube.rotateY(0.5 + 0.18 * Math.sin(this.angle * 1.7))
    this.cube.rotateX(0.2)
    if (phase === 'crashed' && this.fall >= 1) this.cube.rotateZ(0.6)
    for (const m of this.cube.material) {
      m.opacity = fade
      m.color.lerp(phase === 'crashed' ? RED : parked ? new THREE.Color('#8d6f66') : BONE, 0.1)
    }

    const p: number[] = []
    const c: number[] = []
    const v = new THREE.Vector3()
    const length = 1.5 * Math.min(1, this.climb * 2.4)
    for (let i = 0; i < TRAIL; i++) {
      const k = i / (TRAIL - 1)
      this.dirAt(this.angle - k * length, v)
      // While climbing, the trail leads back down to the ground.
      const back = Math.max(0, this.climb - k * (1 - this.climb) * 0.9)
      const e = back * back * (3 - 2 * back)
      v.multiplyScalar(ground + (this.radius - ground) * e + this.leaving * 1.6 * (1 - k))
      p.push(v.x, v.y, v.z)
      const b = Math.pow(1 - k, 1.8) * fade * (length ? 0.95 : 0) * (phase === 'crashed' ? 1 - this.fall : 1)
      c.push(this.color.r * b, this.color.g * b, this.color.b * b)
    }
    this.trail.geometry.setPositions(p)
    this.trail.geometry.setColors(c)

    if (this.flashAt >= 0) {
      this.flashAt += dt / 0.9
      const f = Math.min(1, this.flashAt)
      this.flash.position.copy(this.at)
      this.flash.lookAt(camera.position)
      this.flash.scale.setScalar(0.12 + 0.62 * (1 - (1 - f) ** 3))
      this.flash.material.opacity = 0.9 * (1 - f)
      if (f >= 1) this.flashAt = -1
    }
  }

  get moving() {
    return !(this.item.phase === 'queued' || this.item.phase === 'failed' || (this.item.phase === 'crashed' && this.fall >= 1))
  }

  dispose() {
    this.cube.geometry.dispose()
    for (const m of this.cube.material) {
      m.map?.dispose()
      m.dispose()
    }
    this.trail.geometry.dispose()
    this.trail.material.dispose()
    this.flash.geometry.dispose()
    this.flash.material.dispose()
  }
}

// ------------------------------------------------------------------ scene

interface Pose {
  distance: number
  yaw: number
  pitch: number
  /** Where the moon sits, as a share of the window from its centre. */
  x: number
  y: number
}
const POSES: Record<View, Pose> = {
  orbit: { distance: 9.6, yaw: 0, pitch: 0.1, x: 0.155, y: -0.075 },
  instances: { distance: 6.2, yaw: 0.5, pitch: 0.02, x: 0.5, y: -0.12 },
  accounts: { distance: 5.2, yaw: -0.45, pitch: 0.2, x: 0.46, y: 0.12 },
  settings: { distance: 13, yaw: 0.9, pitch: 0.05, x: 0.38, y: -0.2 }
}

export class OrbitScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400)
  private sats = new Map<string, Satellite>()
  private pose: Pose
  private goal: Pose
  private drag = { yaw: 0, pitch: 0, vYaw: 0 }
  private mouse = { x: 0, y: 0 }
  private last = 0
  private raf = 0
  private time = 0
  private calm = false
  private focused = document.hasFocus()
  private size = { w: 1, h: 1 }
  private starField = stars()
  private planet = mars()
  private stop = new AbortController()
  onLabels: (spots: LabelSpot[]) => void = () => {}

  constructor(
    private canvas: HTMLCanvasElement,
    view: View
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
    this.renderer.setClearColor('#150709')
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    const key = new THREE.DirectionalLight('#ffe9da', 2.6)
    key.position.set(-4, 3, 5)
    this.scene.add(this.starField, this.planet, moon(), key, new THREE.AmbientLight('#ff9a80', 0.5))
    this.goal = { ...POSES[view] }
    // The opening move: the moon comes in from a distance, once.
    this.pose = { ...this.goal, distance: this.goal.distance * 1.7, yaw: this.goal.yaw - 0.7 }

    const { signal } = this.stop
    let from: { x: number; y: number } | undefined
    canvas.addEventListener('pointerdown', (e) => {
      from = { x: e.clientX, y: e.clientY }
      canvas.setPointerCapture(e.pointerId)
    }, { signal })
    canvas.addEventListener('pointermove', (e) => {
      if (!from) return
      this.drag.vYaw = -(e.clientX - from.x) * 0.005
      this.drag.yaw += this.drag.vYaw
      this.drag.pitch = THREE.MathUtils.clamp(this.drag.pitch + (e.clientY - from.y) * 0.004, -0.5, 0.7)
      from = { x: e.clientX, y: e.clientY }
      this.wake()
    }, { signal })
    canvas.addEventListener('pointerup', () => (from = undefined), { signal })
    addEventListener('pointermove', (e) => {
      this.mouse.x = e.clientX / innerWidth - 0.5
      this.mouse.y = e.clientY / innerHeight - 0.5
    }, { signal })
    addEventListener('resize', () => this.resize(), { signal })
    addEventListener('focus', () => { this.focused = true; this.wake() }, { signal })
    addEventListener('blur', () => (this.focused = false), { signal })
    document.addEventListener('visibilitychange', () => this.wake(), { signal })
    this.resize()
  }

  private resize() {
    const w = this.canvas.clientWidth || innerWidth
    const h = this.canvas.clientHeight || innerHeight
    this.size = { w, h }
    const dpr = Math.min(devicePixelRatio, 1.75)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
    ;(this.starField.material as THREE.ShaderMaterial).uniforms.dpr!.value = dpr
    this.camera.aspect = w / h
    this.wake()
  }

  setView(v: View) {
    this.goal = { ...POSES[v] }
    if (this.calm) this.pose = { ...this.goal }
    this.wake()
  }
  setCalm(on: boolean) {
    this.calm = on
    if (on) this.pose = { ...this.goal }
    this.wake()
  }

  setItems(items: OrbitItem[]) {
    const ids = new Set(items.map((i) => i.id))
    for (const [id, s] of this.sats) if (!ids.has(id)) s.leave()
    for (const item of items) {
      const have = this.sats.get(item.id)
      if (have) have.set(item)
      else if (item.phase !== 'stopped') {
        const used = new Set([...this.sats.values()].map((s) => s.slot))
        let slot = 0
        while (used.has(slot)) slot++
        const s = new Satellite(item, slot)
        this.sats.set(item.id, s)
        this.scene.add(s.group)
      }
    }
    this.wake()
  }

  private wake() {
    if (!this.raf && !document.hidden) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    this.raf = 0
    if (document.hidden) return
    // Games need the graphics card more than this window does. In the background it only ticks over.
    const gap = this.focused ? 0 : 125
    if (now - this.last < gap - 4) {
      this.raf = requestAnimationFrame(this.frame)
      return
    }
    const dt = Math.min(0.15, (now - this.last) / 1000 || 0.016)
    this.last = now
    this.step(this.calm ? 0.6 : dt)
    // Calm mode draws still pictures: only while something is on its way to a new place.
    if (!this.calm) this.raf = requestAnimationFrame(this.frame)
  }

  private step(dt: number) {
    this.time += this.calm ? 0 : dt
    const k = this.calm ? 1 : 1 - Math.exp(-dt * 2.3)
    for (const key of Object.keys(this.pose) as (keyof Pose)[]) this.pose[key] += (this.goal[key] - this.pose[key]) * k
    this.drag.yaw += this.drag.vYaw * (this.calm ? 0 : 1)
    this.drag.vYaw *= Math.exp(-dt * 4)
    const drift = this.calm ? 0 : 0.16 * Math.sin(this.time * 0.07)
    const yaw = this.pose.yaw + drift + this.drag.yaw + (this.calm ? 0 : this.mouse.x * 0.07)
    const pitch = this.pose.pitch + this.drag.pitch + (this.calm ? 0 : this.mouse.y * 0.05)
    const d = this.pose.distance
    this.camera.position.set(Math.sin(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d)
    this.camera.lookAt(0, 0, 0)
    const { w, h } = this.size
    this.camera.setViewOffset(w, h, -this.pose.x * w, -this.pose.y * h, w, h)
    // Mars and the stars stay behind the moon however the view turns, as the horizon the picture is built on.
    this.planet.rotation.y = this.time * 0.004
    this.planet.position.set(9, -42.6, -17).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    this.starField.rotation.y = yaw * 0.92

    for (const [id, s] of this.sats) {
      s.step(dt, this.camera)
      s.trail.material.resolution.set(w, h)
      if (s.gone) {
        this.scene.remove(s.group)
        s.dispose()
        this.sats.delete(id)
      }
    }
    this.renderer.render(this.scene, this.camera)
    this.labels()
  }

  private labels() {
    const { w, h } = this.size
    const v = new THREE.Vector3()
    const eye = this.camera.position.clone().normalize()
    this.onLabels(
      [...this.sats.values()].map((s) => {
        const depth = s.at.dot(eye)
        const beside = v.copy(s.at).addScaledVector(eye, -depth).length()
        v.copy(s.at).project(this.camera)
        return { id: s.item.id, x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, hidden: depth < 0 && beside < 1.12 }
      })
    )
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.stop.abort()
    for (const s of this.sats.values()) s.dispose()
    this.renderer.dispose()
  }
}
