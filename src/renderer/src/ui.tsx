import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Account, Instance, Session } from '../../shared/types.ts'
import { hash, paintFront, rng } from './skin.ts'

/** A player from the front, drawn from the skin: the head, or all of them. */
export function Player({ account, size, whole }: { account?: Pick<Account, 'name' | 'skin'>; size: number; whole?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { name = '?', skin } = account ?? {}
  const [w, h] = whole ? [16, 32] : [8, 8]
  useEffect(() => void (ref.current && paintFront({ name, skin }, ref.current, !whole)), [name, skin, whole])
  return <canvas ref={ref} key={skin ?? name} className="pixels" width={w} height={h} style={{ width: size * w, height: size * h }} aria-hidden />
}

const BLOCKS: Record<Instance['loader']['kind'], { top: string; side: string; fleck: string }> = {
  vanilla: { top: '#7da05a', side: '#80604a', fleck: '#5f7f43' },
  forge: { top: '#8b8292', side: '#6b6374', fleck: '#f0a45c' },
  fabric: { top: '#dccbaa', side: '#bba688', fleck: '#8f7b62' },
  neoforge: { top: '#d9813f', side: '#a85a30', fleck: '#f6d08a' }
}
/** A block for an instance. Its loader decides the material, its name the pattern. */
export function Block({ of, size = 40 }: { of: Pick<Instance, 'name' | 'loader'>; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const kind = of.loader.kind
  useEffect(() => {
    const c = ref.current!
    const n = 96
    c.width = c.height = n
    const g = c.getContext('2d')!
    const r = rng(hash(of.name))
    const { top, side, fleck } = BLOCKS[kind]
    const paint = (color: string, light: number) => {
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          g.fillStyle = r() < 0.13 ? fleck : color
          g.fillRect(x, y, 1.04, 1.04)
          g.fillStyle = `rgba(20,10,30,${light + r() * 0.13})`
          g.fillRect(x, y, 1.04, 1.04)
        }
    }
    const a = n * 0.45
    const b = n * 0.24
    g.setTransform(a / 8, b / 8, -a / 8, b / 8, n / 2, n * 0.03)
    paint(top, 0)
    g.setTransform(a / 8, b / 8, 0, (n * 0.47) / 8, n / 2 - a, n * 0.03 + b)
    paint(side, 0.08)
    g.setTransform(a / 8, -b / 8, 0, (n * 0.47) / 8, n / 2, n * 0.03 + 2 * b)
    paint(side, 0.4)
  }, [of.name, kind])
  return <canvas ref={ref} style={{ width: size, height: size, flex: 'none' }} aria-hidden />
}

/** Icons on a grid of eight by eight, drawn at twice that, so every pixel is sharp. */
const ICONS = {
  minus: '........ ........ ........ ######## ######## ........ ........ ........',
  plus: '...##... ...##... ...##... ######## ######## ...##... ...##... ...##...',
  close: '##....## ###..### .######. ..####.. ..####.. .######. ###..### ##....##',
  stop: '........ .######. .######. .######. .######. .######. .######. ........',
  window: '######## ######## #......# #......# #......# #......# #......# ########',
  grid: '###..### ###..### ###..### ........ ........ ###..### ###..### ###..###',
  log: '######.. ........ ######## ........ ####.... ........ #######. ........',
  folder: '###..... #######. #######. #######. #######. #######. #######. ........',
  link: '........ .###.... #...#... #..####. .###...# ...#...# ....###. ........',
  trash: '..####.. ######## ........ .######. .#.##.#. .#.##.#. .#.##.#. .######.',
  copy: '######.. #....#.. #.###### #.#....# #.#....# ###....# ..#....# ..######',
  repair: '..##.... ...##..# #...#### ##.####. .#####.. ..###... .###.... ###.....',
  down: '........ ........ ##....## .##..##. ..####.. ...##... ........ ........',
  again: '..####.# .#....## #....### #....... #......# #......# .#....#. ..####..',
  save: '...##... ...##... ...##... .######. ..####.. ...##... ........ ########',
  back: '...##... ..##.... .##..... ######## ######## .##..... ..##.... ...##...'
} as const
export type IconName = keyof typeof ICONS

export function Icon({ name }: { name: IconName }) {
  const d = ICONS[name].split(' ').flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`)).join('')
  return (
    <svg className="icon" viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden>
      <path d={d} />
    </svg>
  )
}

export function IconButton(p: { icon: IconName; label: string; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className={`icon-button${p.danger ? ' danger' : ''}`} title={p.label} aria-label={p.label} onClick={p.onClick} disabled={p.disabled}>
      <Icon name={p.icon} />
    </button>
  )
}

export function Button(p: {
  children: ReactNode
  onClick?: () => void
  kind?: 'main' | 'plain' | 'danger'
  icon?: IconName
  disabled?: boolean
  submit?: boolean
  title?: string
}) {
  return (
    <button type={p.submit ? 'submit' : 'button'} className={`button ${p.kind ?? 'plain'}`} onClick={p.onClick} disabled={p.disabled} title={p.title}>
      {p.icon && <Icon name={p.icon} />}
      {p.children}
    </button>
  )
}

export function Switch({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId()
  return (
    <div className="switch-row">
      <button type="button" role="switch" aria-checked={on} aria-labelledby={id} className="switch" onClick={() => set(!on)}>
        <span />
      </button>
      <div>
        <span id={id} onClick={() => set(!on)}>{label}</span>
        {hint && <p className="hint">{hint}</p>}
      </div>
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function Select<T extends string>({ value, set, options, label, className = '' }: { value: T; set: (v: T) => void; options: { value: T; label: string }[]; label?: string; className?: string }) {
  return (
    <span className={`select ${className}`}>
      <select value={value} aria-label={label} onChange={(e) => set(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <Icon name="down" />
    </span>
  )
}

/** Keeps typing local and reports the value when the person is done with it. */
export function TextInput(p: { value: string; commit: (v: string) => void; placeholder?: string; label?: string; className?: string; mono?: boolean }) {
  const [text, setText] = useState(p.value)
  useEffect(() => setText(p.value), [p.value])
  const done = () => text !== p.value && p.commit(text)
  return (
    <input
      className={`${p.className ?? ''}${p.mono ? ' mono' : ''}`}
      value={text}
      placeholder={p.placeholder}
      aria-label={p.label}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setText(p.value)
      }}
    />
  )
}

export function NumberInput({ value, commit, unit, label }: { value: number; commit: (n: number) => void; unit?: string; label?: string }) {
  return (
    <span className="number">
      <TextInput value={String(value)} label={label} commit={(v) => Number.isFinite(Number(v)) && v.trim() && commit(Number(v))} />
      {unit && <span>{unit}</span>}
    </span>
  )
}

export function MemorySlider({ value, commit, totalMb }: { value: number; commit: (n: number) => void; totalMb: number }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const max = Math.max(2048, Math.floor((totalMb * 0.75) / 512) * 512)
  return (
    <div className="slider">
      <input
        type="range"
        min={512}
        max={max}
        step={256}
        value={v}
        aria-label="Memory"
        style={{ '--fill': `${((v - 512) / (max - 512)) * 100}%` } as React.CSSProperties}
        onChange={(e) => setV(Number(e.target.value))}
        onPointerUp={() => v !== value && commit(v)}
        onKeyUp={() => v !== value && commit(v)}
        onBlur={() => v !== value && commit(v)}
      />
      <output>{gb(v)}</output>
    </div>
  )
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    <dialog ref={ref} onClose={close} onMouseDown={(e) => e.target === ref.current && ref.current?.close()}>
      <header>
        <h2>{title}</h2>
        <IconButton icon="close" label="Close" onClick={() => ref.current?.close()} />
      </header>
      {children}
    </dialog>
  )
}

export const gb = (mb: number) => `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB`
export const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
export function duration(ms: number) {
  const m = Math.floor(ms / 60000)
  if (m < 1) return 'under a minute'
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

export const PHASES: Record<Session['phase'], string> = {
  queued: 'Waiting',
  preparing: 'Preparing',
  starting: 'Starting',
  loading: 'Loading',
  ready: 'Running',
  stopping: 'Closing',
  stopped: 'Stopped',
  crashed: 'Crashed',
  failed: 'Did not start'
}
export const tone = (s: Session) =>
  s.phase === 'ready' ? (s.responding ? 'alive' : 'warn') : s.phase === 'crashed' || s.phase === 'failed' ? 'bad' : s.phase === 'stopped' ? 'off' : 'busy'
