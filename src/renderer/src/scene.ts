import * as THREE from 'three'
// Inlined, because a page opened from disk may not hand pictures from disk to WebGL.
import marsUrl from './assets/mars.webp?inline'
import { Figure, type Mood } from './figure.ts'
import { ground, groundAt } from './ground.ts'
import { rng, type Skin } from './skin.ts'

export type View = 'crew' | 'instances' | 'accounts' | 'settings'

export interface Person {
  id: string
  skin: Skin
  mood: Mood
  progress: number
}
export interface Spot {
  id: string
  /** Just above the head, in window pixels. */
  x: number
  y: number
}
/** Where the empty place at the end of the line is reported. */
export const NEXT = 'next'

/** Low, from the left and a little behind the viewer. The planet picture is lit the same way. */
const SUN = new THREE.Vector3(-0.8, 0.52, 0.66).normalize()
const FOV = 27
const CROWN = 2.02

function stars(): THREE.Points {
  const r = rng(7)
  const pos: number[] = []
  const size: number[] = []
  // Denser along a band, which is all the Milky Way it takes.
  const band = new THREE.Vector3(0.55, 0.75, 0.2).normalize()
  while (size.length < 1500) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 1.2 - 0.2, -r()).normalize()
    if (r() > 0.16 + 0.84 * Math.exp(-((v.dot(band) / 0.2) ** 2))) continue
    v.multiplyScalar(500)
    pos.push(v.x, v.y, v.z)
    size.push(r() ** 7)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1))
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { dpr: { value: 1 } },
    vertexShader: `attribute float size; uniform float dpr; varying float vS; void main() { vS = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = (1.3 + size * 1.7) * dpr; }`,
    fragmentShader: `varying float vS; void main() { float d = length(gl_PointCoord - .5); gl_FragColor = vec4(mix(vec3(.80,.84,1.), vec3(1.,.93,.85), fract(vS * 91.)), smoothstep(.5, .15, d) * (.16 + .84 * vS)); }`
  })
  const p = new THREE.Points(g, m)
  p.renderOrder = -3
  return p
}

/** Mars fills 42 degrees of the sky here and always hangs in the same place, because Phobos keeps one side turned to it. */
function mars(done: () => void): THREE.Mesh {
  const map = new THREE.TextureLoader().load(marsUrl, done)
  map.colorSpace = THREE.SRGBColorSpace
  map.premultiplyAlpha = false
  map.anisotropy = 4
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map, transparent: true, premultipliedAlpha: true, depthWrite: false, toneMapped: false })
  )
  m.renderOrder = -2
  m.scale.setScalar(300)
  m.position.set(24, 46, -400)
  return m
}

/** Dust that the last footsteps kicked up. Hardly any gravity, so it stays. */
function dust(): THREE.Points {
  const r = rng(12)
  const pos: number[] = []
  const seed: number[] = []
  for (let i = 0; i < 130; i++) {
    pos.push((r() * 2 - 1) * 13, r() * 6, -9 + r() * 17)
    seed.push(r())
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seed, 1))
  return new THREE.Points(
    g,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time: { value: 0 }, dpr: { value: 1 }, size: { value: 800 } },
      vertexShader: `attribute float seed; uniform float time, dpr, size; varying float vA; void main() {
        vec3 p = position; float t = time * (.05 + seed * .05);
        p.x += sin(t * 2. + seed * 40.) * .9; p.y = mod(p.y + t, 6.); p.z += cos(t * 1.6 + seed * 70.) * .6;
        vec4 v = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v;
        vA = (.25 + .75 * seed) * smoothstep(0., .6, p.y) * smoothstep(6., 4.5, p.y) * smoothstep(3., 6., -v.z);
        gl_PointSize = max(1.5, (.012 + .013 * fract(seed * 17.)) * size / -v.z) * dpr; }`,
      fragmentShader: `varying float vA; void main() { gl_FragColor = vec4(1., .86, .74, vA * .5); }`
    })
  )
}

function glowTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 48
  const g = c.getContext('2d')!
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++) {
      const d = Math.hypot(x - 23.5, y - 23.5) / 24
      g.fillStyle = `rgba(143,203,255,${Math.max(0, 1 - d) ** 2.2})`
      g.fillRect(x, y, 1, 1)
    }
  const t = new THREE.CanvasTexture(c)
  t.magFilter = THREE.NearestFilter
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** A thin square on the ground, for the figure under the pointer and for the free place. */
function marker(color: string, opacity: number, half = 0.62) {
  const w = 0.045
  const shape = new THREE.Shape().moveTo(-half, -half).lineTo(half, -half).lineTo(half, half).lineTo(-half, half)
  shape.holes.push(new THREE.Path().moveTo(-half + w, -half + w).lineTo(-half + w, half - w).lineTo(half - w, half - w).lineTo(half - w, -half + w))
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false }))
  m.rotation.x = -Math.PI / 2
  m.visible = false
  return m
}

interface Shot {
  eye: THREE.Vector3
  look: THREE.Vector3
  /** Moves the picture sideways, as a share of the window, to make room for a panel. */
  shift: number
}

export class CrewScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1200)
  private people = new Map<string, Figure>()
  private glows = new Map<string, THREE.Mesh>()
  private order: string[] = []
  private free: THREE.Vector3 | undefined
  private view: View
  private selected: string | undefined
  private hover: string | undefined
  /** Width in pixels that a panel on the right takes. */
  private panel = 0
  private shot: Shot
  private pointer = { x: 0, y: -0.1 }
  private gaze = new THREE.Vector3(0, 1.6, 9)
  private drag = 0
  private last = 0
  private raf = 0
  private time = 0
  private calm = false
  private busy = false
  private settled = false
  private focused = document.hasFocus()
  private touched = performance.now()
  private size = { w: 1, h: 1 }
  private sky = stars()
  private motes = dust()
  private ring = marker('#f5f0ec', 0.85)
  private place = marker('#f5f0ec', 0.4)
  private stop = new AbortController()
  onSpots: (spots: Spot[]) => void = () => {}
  onPick: (id: string | undefined) => void = () => {}

  constructor(
    private canvas: HTMLCanvasElement,
    view: View
  ) {
    this.view = view
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
    this.renderer.setClearColor('#06050a')
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.12
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false

    const sun = new THREE.DirectionalLight('#ffdcb4', 4.1)
    sun.position.copy(SUN).multiplyScalar(60).add(new THREE.Vector3(0, 0, -4))
    sun.target.position.set(0, 0, -4)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 15, bottom: -15, near: 10, far: 110 })
    sun.shadow.normalBias = 0.03
    sun.shadow.bias = -0.0004
    // Light that Mars throws back. It warms every edge that faces the planet.
    const shine = new THREE.DirectionalLight('#ff9a5c', 1.1)
    shine.position.set(3, 7, -30)
    this.scene.add(this.sky, mars(() => this.wake()), ground(), this.motes, this.ring, this.place, sun, sun.target, shine, new THREE.HemisphereLight('#8a86e0', '#8a4a3a', 1.25))
    this.shot = this.wanted()
    // The opening move, once: down from the sky to the crew.
    this.shot.eye.add(new THREE.Vector3(0, 1.4, 5))
    this.shot.look.y += 3.4

    const { signal } = this.stop
    let from: { x: number; moved: number } | undefined
    canvas.addEventListener('pointerdown', (e) => {
      from = { x: e.clientX, moved: 0 }
      canvas.setPointerCapture(e.pointerId)
    }, { signal })
    canvas.addEventListener('pointermove', (e) => {
      if (from) {
        from.moved += Math.abs(e.clientX - from.x)
        this.drag = THREE.MathUtils.clamp(this.drag - (e.clientX - from.x) * 0.0022, -0.5, 0.5)
        from.x = e.clientX
      } else {
        this.setHover(this.under(e.clientX, e.clientY))
        canvas.style.cursor = this.hover ? 'pointer' : ''
      }
      this.wake()
    }, { signal })
    canvas.addEventListener('pointerup', (e) => {
      if (from && from.moved < 5) this.onPick(this.under(e.clientX, e.clientY))
      from = undefined
    }, { signal })
    addEventListener('pointermove', (e) => {
      this.pointer.x = (e.clientX / innerWidth) * 2 - 1
      this.pointer.y = 1 - (e.clientY / innerHeight) * 2
      this.touched = performance.now()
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
    const dpr = Math.min(devicePixelRatio, 2)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
    for (const p of [this.sky, this.motes]) (p.material as THREE.ShaderMaterial).uniforms.dpr!.value = dpr
    ;(this.motes.material as THREE.ShaderMaterial).uniforms.size!.value = h * 2
    this.camera.aspect = w / h
    this.arrange()
    this.wake()
  }

  // ------------------------------------------------------------ line-up

  /** Everyone side by side in a shallow arc. From eight on, a second row stands in the gaps. */
  private arrange() {
    const n = this.order.length + (this.free ? 1 : 0)
    const front = n > 7 ? Math.ceil((n + 1) / 2) : n
    const gap = n > 7 ? 2.1 : n > 4 ? 1.85 : 2.2
    const put = (i: number, to: THREE.Vector3) => {
      const back = i >= front
      const count = back ? n - front : front
      // The back row is shifted by half a place where it would otherwise stand right behind the front one.
      const k = (back ? i - front : i) - (count - 1) / 2 + (back && (front - count) % 2 === 0 ? 0.5 : 0)
      const x = k * gap
      to.set(x, 0, (back ? -4.2 : 0) + 0.035 * x * x * (back ? 0.4 : 1) + (back ? 0 : 0.22 * ((i % 2) - 0.5)))
      to.y = groundAt(to.x, to.z)
      return -x * 0.045
    }
    this.order.forEach((id, i) => {
      const f = this.people.get(id)
      if (f) f.facing = put(i, f.spot) - 0.08
    })
    if (this.free) put(this.order.length, this.free)
  }

  private span() {
    const n = this.order.length + (this.free ? 1 : 0)
    const front = n > 7 ? Math.ceil((n + 1) / 2) : Math.max(n, 3)
    return (front - 1) * (n > 7 ? 2.1 : n > 4 ? 1.85 : 2.2) + 2.6
  }

  private wanted(): Shot {
    const { w, h } = this.size
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
    if (this.view === 'instances') return { eye: v(-0.5, 2.5, 17), look: v(0.6, 3.5, 0), shift: 0.35 }
    if (this.view === 'accounts') return { eye: v(-2.6, 1.9, 12.5), look: v(0, 2.5, 0), shift: 0.26 }
    if (this.view === 'settings') return { eye: v(1, 4, 22), look: v(0, 5.2, 0), shift: 0.25 }
    const f = this.selected ? this.people.get(this.selected) : undefined
    const shift = -this.panel / 2 / w
    if (f) {
      const s = f.spot
      const wide = Math.max(0.2, (w - this.panel) / h)
      const d = Math.max(6.4, 1.5 / (tan * wide))
      if (f.mood === 'fallen') return { eye: v(s.x * 0.9 - 0.7, s.y + 3.3, s.z + d), look: v(s.x, s.y + 0.75, s.z), shift }
      return { eye: v(s.x * 0.9 - 0.7, s.y + 1.75, s.z + d), look: v(s.x, s.y + 1.42, s.z), shift }
    }
    const n = this.order.length + (this.free ? 1 : 0)
    const d = Math.max(8.8, this.span() / (2 * tan * (w / h) * 0.9))
    return { eye: v(0, 1.55 + d * 0.12 + (n > 7 ? 1.7 : 0), d), look: v(0, 0.72 + d * 0.075, 0), shift }
  }

  setPeople(list: Person[], withFree: boolean) {
    const ids = new Set(list.map((p) => p.id))
    for (const [id, f] of this.people) if (!ids.has(id)) f.leave()
    for (const p of list) {
      let f = this.people.get(p.id)
      if (!f || f.gone) {
        f = new Figure(p.id, p.skin)
        this.people.set(p.id, f)
        this.scene.add(f.group)
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), new THREE.MeshBasicMaterial({ map: this.glowMap, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }))
        glow.rotation.x = -Math.PI / 2
        this.glows.set(p.id, glow)
        this.scene.add(glow)
      }
      f.set(p.mood, p.progress)
    }
    this.order = list.map((p) => p.id)
    this.free = withFree ? (this.free ?? new THREE.Vector3()) : undefined
    this.arrange()
    this.wake()
  }
  private glowMap = glowTexture()

  setView(v: View) {
    this.view = v
    this.drag = 0
    this.wake()
  }
  /** Walks up to one figure, or back to everyone. */
  select(id: string | undefined, panel: number) {
    this.selected = id
    this.panel = panel
    this.drag = 0
    for (const [k, f] of this.people) f.selected = k === (this.hover ?? id)
    this.wake()
  }
  setHover(id: string | undefined) {
    if (this.hover === id) return
    this.hover = id
    for (const [k, f] of this.people) f.selected = k === (id ?? this.selected)
    this.wake()
  }
  setCalm(on: boolean) {
    this.calm = on
    this.wake()
  }

  // ------------------------------------------------------------- picture

  private wake() {
    if (!this.raf && !document.hidden) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = (now: number) => {
    this.raf = 0
    if (document.hidden) return
    // Games need the graphics card more than this window does. In the background it only ticks over.
    // Even in front, thirty frames are enough while clients run or nobody touches the launcher.
    const gap = !this.focused ? 125 : this.busy || now - this.touched > 5000 ? 33 : 0
    if (now - this.last < gap - 4) {
      this.raf = requestAnimationFrame(this.frame)
      return
    }
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0.016)
    this.last = now
    const moving = this.step(dt)
    // Calm mode draws still pictures: only while something is on its way to a new place.
    if (!this.calm || moving) this.raf = requestAnimationFrame(this.frame)
  }

  private step(dt: number): boolean {
    if (!this.calm) this.time += dt
    const k = this.calm ? 1 : 1 - Math.exp(-dt * 2.7)
    const goal = this.wanted()
    this.shot.eye.lerp(goal.eye, k)
    this.shot.look.lerp(goal.look, k)
    this.shot.shift += (goal.shift - this.shot.shift) * k

    const still = this.calm ? 0 : 1
    const yaw = this.drag + still * (this.pointer.x * -0.035 + 0.018 * Math.sin(this.time * 0.13))
    const arm = this.shot.eye.clone().sub(this.shot.look).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    this.camera.position.copy(this.shot.look).add(arm)
    this.camera.position.y += still * (this.pointer.y * 0.12 + 0.04 * Math.sin(this.time * 0.21))
    this.camera.lookAt(this.shot.look)
    const { w, h } = this.size
    this.camera.setViewOffset(w, h, -this.shot.shift * w, 0, w, h)
    this.camera.updateMatrixWorld()

    // Where the pointer is, on a sheet of glass a few steps in front of the crew.
    const ray = new THREE.Vector3(this.pointer.x, this.pointer.y, 0.5).unproject(this.camera).sub(this.camera.position).normalize()
    const depth = (this.camera.position.z * 0.45 - this.camera.position.z) / (ray.z || -1)
    if (depth > 0) this.gaze.copy(this.camera.position).addScaledVector(ray, depth)

    let moving = false
    this.busy = false
    for (const [id, f] of this.people) {
      moving = f.step(dt, this.time, this.gaze, this.calm) || moving
      if (f.mood === 'awake' || f.mood === 'waking') this.busy = true
      const glow = this.glows.get(id)!
      glow.position.copy(f.group.position).y += 0.02
      const m = glow.material as THREE.MeshBasicMaterial
      m.opacity += ((f.mood === 'waking' ? 0.75 : 0) - m.opacity) * k
      glow.visible = m.opacity > 0.01
      if (f.gone) {
        this.scene.remove(f.group, glow)
        f.dispose()
        glow.geometry.dispose()
        m.dispose()
        this.people.delete(id)
        this.glows.delete(id)
      }
    }
    const marked = this.view === 'crew' ? this.people.get(this.hover ?? '') : undefined
    this.ring.visible = !!marked
    if (marked) this.ring.position.copy(marked.group.position).y += 0.025
    this.place.visible = !!this.free && this.view === 'crew' && !this.selected
    if (this.free) this.place.position.copy(this.free).y += 0.02
    const motes = this.motes.material as THREE.ShaderMaterial
    motes.uniforms.time!.value = this.time

    // Shadows only change when someone moves.
    this.renderer.shadowMap.needsUpdate = moving || this.busy || !this.settled
    this.settled = !moving
    this.renderer.render(this.scene, this.camera)
    this.report()
    return moving
  }

  private project(v: THREE.Vector3, up: number) {
    const p = v.clone()
    p.y += up
    p.project(this.camera)
    return { x: ((p.x + 1) / 2) * this.size.w, y: ((1 - p.y) / 2) * this.size.h }
  }

  private report() {
    const spots: Spot[] = this.order.flatMap((id) => {
      const f = this.people.get(id)
      if (!f) return []
      const up = f.mood === 'sitting' ? CROWN - 0.55 : f.mood === 'fallen' ? 0.8 : CROWN
      return [{ id, ...this.project(f.group.position, up) }]
    })
    if (this.free) spots.push({ id: NEXT, ...this.project(this.free, 0.55) })
    this.onSpots(spots)
  }

  private under(x: number, y: number): string | undefined {
    if (this.view !== 'crew') return undefined
    let best: { id: string; z: number } | undefined
    for (const id of this.order) {
      const f = this.people.get(id)
      if (!f) continue
      const a = this.project(f.group.position, 0)
      const b = this.project(f.group.position, CROWN)
      const tall = a.y - b.y
      if (y < b.y - 6 || y > a.y + 8 || Math.abs(x - (a.x + b.x) / 2) > tall * 0.27) continue
      if (!best || f.spot.z > best.z) best = { id, z: f.spot.z }
    }
    return best?.id
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.stop.abort()
    for (const f of this.people.values()) f.dispose()
    this.renderer.dispose()
  }
}
