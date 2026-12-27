import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Account, Session } from '../../shared/types.ts'
import { frontOf } from './face.ts'

export function Face({ account, size = 32 }: { account?: Pick<Account, 'name' | 'skin'>; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { name = '?', skin } = account ?? {}
  useEffect(() => {
    let live = true
    void frontOf({ name, skin }).then((c) => live && ref.current?.getContext('2d')?.drawImage(c, 0, 0))
    return () => void (live = false)
  }, [name, skin])
  return <canvas ref={ref} key={skin ?? name} className="face" width={8} height={8} style={{ width: size, height: size }} aria-hidden />
}

/** Icons are drawn on a 16-pixel grid with one stroke weight. */
const PATHS = {
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  stop: 'M4.5 4.5h7v7h-7z',
  window: 'M2.5 3.5h11v9h-11zM2.5 6h11',
  grid: 'M2.5 3h5v4.5h-5zM8.5 3h5v4.5h-5zM2.5 8.5h5V13h-5zM8.5 8.5h5V13h-5z',
  log: 'M3 4h10M3 7h7M3 10h10M3 13h5',
  folder: 'M2 12.5v-9h4l1.5 2H14v7z',
  link: 'M6.5 9.5l3-3M7 4.5l1.2-1.2a3 3 0 0 1 4.3 4.3L11.3 9M9 11.5l-1.2 1.2a3 3 0 0 1-4.3-4.3L4.700 7',
  trash: 'M3 4.500h10M6 4.500V3h4v1.500M4.500 4.500l.5 9h6l.5-9',
  copy: 'M5.500 5.500h7v8h-7zM10.500 5.500v-3h-7v8h2',
  repair: 'M13 5a4 4 0 0 1-5.500 4L4 12.500 2.500 11 6 7.500A4 4 0 0 1 10 2.500L8.500 5 10 6.500z',
  down: 'M4 6l4 4 4-4',
  again: 'M12.500 8a4.500 4.500 0 1 1-1.500-3.400M12.500 2.500v3h-3',
  save: 'M8 2.500v7M5 7l3 3 3-3M3 13h10'
} as const
export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden>
      <path d={PATHS[name]} />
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

export function Select<T extends string>({ value, set, options, label }: { value: T; set: (v: T) => void; options: { value: T; label: string }[]; label?: string }) {
  return (
    <span className="select">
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
