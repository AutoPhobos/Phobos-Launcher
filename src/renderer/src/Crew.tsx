import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DONE_PHASES, LIVE_PHASES, type Crew, type Seat, type ServerStatus, type Session } from '../../shared/types.ts'
import type { Mood } from './figure.ts'
import type { View } from './scene.ts'
import { api, attempt, toast, useApp } from './store.ts'
import { Button, duration, gb, Icon, IconButton, PHASES, Select, Switch, TextInput, tone } from './ui.tsx'

const uid = () => crypto.randomUUID().slice(0, 12)
const done = (s: Session) => DONE_PHASES.includes(s.phase)

/** One figure on the ground: a place in the crew, a client that runs without one, or an account that has none yet. */
export interface Member {
  id: string
  accountId: string
  name: string
  seat?: Seat
  session?: Session
  mood: Mood
  progress: number
}

function moodOf(seat: Seat | undefined, s: Session | undefined): Mood {
  if (s && s.phase !== 'stopped' && s.phase !== 'queued') {
    if (s.phase === 'ready') return 'awake'
    if (s.phase === 'crashed' || s.phase === 'failed') return 'fallen'
    return s.phase === 'stopping' ? 'stone' : 'waking'
  }
  return seat && !seat.enabled && !(s && !done(s)) ? 'sitting' : 'stone'
}

/** Accounts that would end up on the same server twice. The server drops the first one when the second joins. */
function clashes(seats: Seat[]): Set<string> {
  const seen = new Map<string, string>()
  const out = new Set<string>()
  for (const s of seats) {
    if (!s.enabled) continue
    const key = `${s.accountId}|${s.server.trim().toLowerCase()}`
    if (seen.has(key)) out.add(s.id).add(seen.get(key)!)
    else seen.set(key, s.id)
  }
  return out
}

export function useCrew() {
  const app = useApp()
  const [crews, setCrews] = useState(app.crews)
  const [activeId, setActiveId] = useState(app.activeCrewId)
  const saved = useRef(JSON.stringify(app.crews))
  // Take changes from outside (a deleted account), but never overwrite what is being edited here.
  useEffect(() => {
    const incoming = JSON.stringify(app.crews)
    if (incoming !== saved.current) {
      saved.current = incoming
      setCrews(app.crews)
      setActiveId(app.activeCrewId)
    }
  }, [app.crews, app.activeCrewId])
  const crew = crews.find((c) => c.id === activeId) ?? crews[0]!
  const store = (next: Crew[], active = activeId) => {
    saved.current = JSON.stringify(next)
    setCrews(next)
    setActiveId(active)
    void attempt(() => api.saveCrews(next, active))
  }
  const patch = (c: Partial<Crew>) => store(crews.map((x) => (x.id === crew.id ? { ...x, ...c } : x)))
  const ready = app.accounts.length > 0 && app.instances.length > 0

  const members = useMemo(() => {
    const newest = [...app.sessions].sort((a, b) => b.queuedAt - a.queuedAt)
    const taken = new Set<string>()
    const find = (seat: Seat, exact: boolean) =>
      newest.find((s) => !taken.has(s.id) && s.accountId === seat.accountId && s.instanceId === seat.instanceId && (exact ? s.server === seat.server : !done(s)))
    const own = new Map<string, Session>()
    // Exact matches first, so that one account on two servers keeps its two clients apart.
    for (const exact of [true, false])
      for (const seat of crew.seats) {
        const s = own.has(seat.id) ? undefined : find(seat, exact)
        if (s) {
          own.set(seat.id, s)
          taken.add(s.id)
        }
      }
    const nameOf = (id: string, fallback = 'No account') => app.accounts.find((a) => a.id === id)?.name ?? fallback
    const list: Member[] = crew.seats.map((seat) => {
      const session = own.get(seat.id)
      return { id: seat.id, accountId: seat.accountId, name: nameOf(seat.accountId), seat, session, mood: moodOf(seat, session), progress: session?.progress ?? 0 }
    })
    const seated = new Set(crew.seats.map((s) => `${s.accountId}|${s.instanceId}`))
    for (const s of [...newest].reverse()) {
      const key = `${s.accountId}|${s.instanceId}`
      if (taken.has(s.id) || s.phase === 'stopped' || (done(s) && seated.has(key))) continue
      list.push({ id: s.id, accountId: s.accountId, name: s.accountName, session: s, mood: moodOf(undefined, s), progress: s.progress })
    }
    // Before there is anything to launch, the accounts already stand there.
    if (!ready && !list.length) for (const a of app.accounts) list.push({ id: a.id, accountId: a.id, name: a.name, mood: 'stone', progress: 0 })
    return list
  }, [app.sessions, app.accounts, crew.seats, ready])

  const add = () => {
    const used = new Set(crew.seats.map((s) => s.accountId))
    const last = crew.seats.at(-1)
    const seat: Seat = {
      id: uid(),
      accountId: (app.accounts.find((a) => !used.has(a.id)) ?? app.accounts[0]!).id,
      instanceId: last?.instanceId ?? app.instances[0]!.id,
      server: last?.server ?? '',
      lite: crew.seats.length > 0,
      relaunch: false,
      enabled: true
    }
    patch({ seats: [...crew.seats, seat] })
    return seat.id
  }
  const edit = (id: string, p: Partial<Seat>) => patch({ seats: crew.seats.map((x) => (x.id === id ? { ...x, ...p } : x)) })
  const remove = (m: Member) => {
    if (m.seat) patch({ seats: crew.seats.filter((x) => x.id !== m.id) })
    if (m.session && done(m.session)) void attempt(() => api.dismiss(m.session!.id))
  }
  return { crews, crew, store, patch, ready, members, add, edit, remove }
}
export type CrewState = ReturnType<typeof useCrew>

// ------------------------------------------------------------- name tags

function line(m: Member, instance: string | undefined): { text: string; tone: string } {
  const s = m.session
  if (s && s.phase !== 'stopped') {
    if (s.phase === 'ready') return s.responding ? { text: s.connectedTo ? `On ${s.connectedTo}` : 'Running', tone: 'alive' } : { text: 'Not responding', tone: 'warn' }
    if (s.phase === 'preparing' || s.phase === 'starting' || s.phase === 'loading') return { text: `${PHASES[s.phase]} ${Math.round(s.progress * 100)}%`, tone: 'alive' }
    return { text: PHASES[s.phase], tone: tone(s) === 'bad' ? 'bad' : '' }
  }
  if (!m.seat) return { text: 'Signed in', tone: '' }
  if (!m.seat.enabled) return { text: 'Sits out', tone: 'faint' }
  return { text: m.seat.server || instance || 'No instance', tone: '' }
}

export function Tag({ m, open, pick, hover, children }: { m: Member; open: boolean; pick: () => void; hover: (on: boolean) => void; children?: ReactNode }) {
  const app = useApp()
  const account = app.accounts.find((a) => a.id === m.accountId)
  const { text, tone: t } = account?.needsLogin && !(m.session && !done(m.session)) ? { text: 'Has to sign in again', tone: 'warn' } : line(m, app.instances.find((i) => i.id === m.seat?.instanceId)?.name)
  return (
    <button type="button" className={`tag${open ? ' open' : ''}`} aria-expanded={open} onClick={pick} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)} onFocus={() => hover(true)} onBlur={() => hover(false)}>
      {children}
      <strong className={t === 'faint' ? '' : t}>{m.name}</strong>
      <span className={t}>{text}</span>
    </button>
  )
}

// ------------------------------------------------------------- one client

function useStatus(address: string): ServerStatus | undefined {
  const [status, set] = useState<ServerStatus>()
  useEffect(() => {
    set(undefined)
    if (!address.trim()) return
    let live = true
    const ask = () => document.hidden || void api.ping(address).then((s) => live && set(s), () => {})
    ask()
    const t = setInterval(ask, 45_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [address])
  return status
}

function ServerLine({ address }: { address: string }) {
  const s = useStatus(address)
  if (!address.trim()) return <>Empty starts in the main menu.</>
  if (!s) return <>Asking the server</>
  if (!s.ok) return <span className="warn">No answer: {s.error?.toLowerCase()}</span>
  return <>{s.online?.toLocaleString('en')} of {s.max?.toLocaleString('en')} players online{s.latencyMs !== undefined && `, ${s.latencyMs} ms away`}</>
}

export function Inspector({ m, state, close, openLog, go }: { m: Member; state: CrewState; close: () => void; openLog: (id: string) => void; go: (v: View) => void }) {
  const app = useApp()
  const { seat, session: s } = m
  const live = s && !done(s)
  const up = s && LIVE_PHASES.includes(s.phase)
  const clash = seat && clashes(state.crew.seats).has(seat.id)
  const account = app.accounts.find((a) => a.id === m.accountId)
  const instance = app.instances.find((i) => i.id === (seat ?? s)?.instanceId)
  const spec = seat ?? s
  const start = () => void attempt(async () => {
    if (!spec) return
    if (s) await api.dismiss(s.id)
    await api.launch([{ accountId: spec.accountId, instanceId: spec.instanceId, server: spec.server, lite: spec.lite, relaunch: spec.relaunch }])
  })
  return (
    <aside className="sheet inspector" aria-label={m.name}>
      <header>
        <h2>{m.name}</h2>
        <IconButton icon="close" label="Back to the crew" onClick={close} />
      </header>
      <p className={`state ${s && s.phase !== 'queued' ? tone(s) : ''}`}>
        {s && s.phase !== 'stopped'
          ? <>{s.phase === 'ready' && !s.responding ? 'Not responding' : PHASES[s.phase]}{s.phase === 'ready' && s.connectedTo && ` on ${s.connectedTo}`}</>
          : <>{instance?.name ?? 'No instance'}{seat?.lite && ', lite'}</>}
      </p>
      {s && s.phase !== 'queued' && tone(s) === 'busy' && (
        <div className="loading">
          <span className="progress"><span style={{ transform: `scaleX(${s.progress})` }} /></span>
          <p className="hint">{s.note.split('\n')[0]}</p>
        </div>
      )}
      {s && (s.phase === 'crashed' || s.phase === 'failed') && (
        <div className="diagnosis" role="status">
          <strong>{s.diagnosis?.title ?? (s.phase === 'failed' ? 'It could not be started' : s.note)}</strong>
          <p>{s.diagnosis?.detail ?? (s.phase === 'failed' ? s.note : 'Nothing known in the log. Its last lines may say more.')}</p>
        </div>
      )}
      {up && s.phase !== 'starting' && (
        <dl className="stats">
          <div><dt>Memory</dt><dd>{s.rss ? gb(Math.round(s.rss / 1048576 / 10) * 10) : '0 GB'}</dd></div>
          <div><dt>Processor</dt><dd>{Math.round((s.cpu ?? 0) / app.system.cores)}%</dd></div>
          <div><dt>Playing for</dt><dd>{s.startedAt ? duration(Date.now() - s.startedAt) : ''}</dd></div>
        </dl>
      )}
      <div className="actions">
        {live ? (
          <>
            {up && app.system.canArrangeWindows && <Button kind="main" icon="window" onClick={() => void attempt(() => api.focus(s.id))}>Show window</Button>}
            <Button icon="stop" onClick={() => void attempt(() => (s.phase === 'stopping' ? api.kill(s.id) : api.stop(s.id)))}>{s.phase === 'stopping' ? 'Force to close' : s.phase === 'queued' ? 'Cancel' : 'Stop'}</Button>
          </>
        ) : spec && instance && account && (account.needsLogin
          ? <Button kind="main" onClick={() => go('accounts')}>Sign in again</Button>
          : <Button kind="main" onClick={start}>{s && s.phase !== 'stopped' ? 'Launch again' : `Launch ${m.name}`}</Button>
        )}
        {s && <Button icon="log" onClick={() => openLog(s.id)}>{live ? 'Log' : 'Last log'}</Button>}
        {s && !live && s.phase !== 'stopped' && <Button onClick={() => void attempt(() => api.dismiss(s.id))}>Clear</Button>}
      </div>
      {seat && (
        <div className="seat">
          {up && <p className="hint">Changes count from the next launch.</p>}
          {clash && <p className="warn">{m.name} is in this crew twice on the same server. The server will drop the first one.</p>}
          <label className="field">
            <span>Server</span>
            <TextInput label="Server to join" placeholder="play.example.org" value={seat.server} commit={(server) => state.edit(seat.id, { server: server.trim() })} />
            <span className="hint"><ServerLine address={seat.server} /></span>
          </label>
          <div className="pair">
            <label className="field"><span>Account</span><Select value={seat.accountId} set={(accountId) => state.edit(seat.id, { accountId })} options={app.accounts.map((a) => ({ value: a.id, label: a.name }))} /></label>
            <label className="field"><span>Instance</span><Select value={seat.instanceId} set={(instanceId) => state.edit(seat.id, { instanceId })} options={app.instances.map((i) => ({ value: i.id, label: i.name }))} /></label>
          </div>
          <Switch label="Launches with the crew" on={seat.enabled} set={(enabled) => state.edit(seat.id, { enabled })} />
          <Switch label="Lite" hint={`Fast graphics, ${app.settings.liteFps} FPS, no sound, ${gb(app.settings.liteMemoryMb)}. For clients you are not looking at.`} on={seat.lite} set={(lite) => state.edit(seat.id, { lite })} />
          <Switch label="Start again after a crash" on={seat.relaunch} set={(relaunch) => state.edit(seat.id, { relaunch })} />
          <button type="button" className="text-link leave" onClick={() => { state.remove(m); close() }}>Remove from crew</button>
        </div>
      )}
    </aside>
  )
}

// ------------------------------------------------------------ everyone

export function Dock({ state, go, picked, add }: { state: CrewState; go: (v: View) => void; picked: (id?: string) => void; add?: () => void }) {
  const app = useApp()
  const { crews, crew, store, patch, members, ready } = state
  const chosen = crew.seats.filter((s) => s.enabled && app.accounts.some((a) => a.id === s.accountId) && app.instances.some((i) => i.id === s.instanceId))
  const busy = new Set(members.filter((m) => m.session && !done(m.session)).map((m) => m.id))
  const fresh = chosen.filter((s) => !busy.has(s.id))
  const need = fresh.reduce((sum, s) => {
    const m = app.instances.find((i) => i.id === s.instanceId)!.memoryMb
    // Java needs room next to the heap: code, textures on their way to the card, thread stacks.
    return sum + (s.lite ? Math.min(app.settings.liteMemoryMb, m) : m) + 500
  }, 0)
  const tight = need > app.system.freeMemMb
  const live = app.sessions.filter((s) => LIVE_PHASES.includes(s.phase))
  const used = live.reduce((n, s) => n + (s.rss ?? 0), 0) / 1048576

  const launch = () => {
    if (!fresh.length) return
    picked(undefined)
    void attempt(async () => {
      for (const m of members) if (m.session && done(m.session) && fresh.some((s) => s.id === m.id)) await api.dismiss(m.session.id)
      await api.launch(fresh.map(({ id: _i, enabled: _e, ...spec }) => spec))
    })
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'Enter') launch()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  if (!ready) {
    const none = !app.accounts.length
    return (
      <div className={`dock first${none ? ' alone' : ''}`}>
        <div>
          <h2>{none ? 'Nobody is standing here yet' : app.accounts.length === 1 ? `${app.accounts[0]!.name} needs a game` : 'Your crew needs a game'}</h2>
          <p>{none ? 'Sign in, and your player appears on this rock. Add every account you want to run at the same time.' : 'Set up Minecraft with your client, or bring an instance over from Prism.'}</p>
        </div>
        <button type="button" className="launch" onClick={() => go(none ? 'accounts' : 'instances')}>{none ? 'Add an account' : 'Set up an instance'}</button>
      </div>
    )
  }
  return (
    <div className="dock">
      <div className="dock-crew">
        <TextInput className="title-input" label="Crew name" value={crew.name} commit={(name) => patch({ name: name.trim() || 'Crew' })} />
        <div className="crews">
          {add && <button type="button" onClick={add}>Add client</button>}
          {crews.filter((c) => c.id !== crew.id).map((c) => (
            <button type="button" key={c.id} onClick={() => { store(crews, c.id); picked(undefined) }}>{c.name}</button>
          ))}
          <button type="button" onClick={() => { const c = { id: uid(), name: `Crew ${crews.length + 1}`, seats: [] }; store([...crews, c], c.id); picked(undefined) }}>New crew</button>
          {crews.length > 1 && <button type="button" onClick={() => { const rest = crews.filter((c) => c.id !== crew.id); store(rest, rest[0]!.id); picked(undefined); toast(`Deleted ${crew.name}`) }}>Delete this one</button>}
        </div>
      </div>
      <div className="dock-launch">
        <button type="button" className="launch" disabled={!fresh.length} onClick={launch} title="Ctrl+Enter">
          {fresh.length ? `Launch ${fresh.length === 1 ? (chosen.length === 1 ? 'client' : '1 client') : `${fresh.length} clients`}` : chosen.length ? (live.length === app.sessions.filter((s) => s.phase === 'ready').length && !members.some((m) => m.mood === 'waking' || m.session?.phase === 'queued') ? 'Everyone is up' : 'Launching') : crew.seats.length ? 'Everyone sits out' : 'Nobody to launch'}
        </button>
        <p className={tight ? 'warn' : ''}>
          {!fresh.length ? '' : tight
            ? `Needs up to ${gb(need)} of memory, ${gb(app.system.freeMemMb)} is free. Turn on Lite for some.`
            : `Needs up to ${gb(need)} of memory, ${gb(app.system.freeMemMb)} is free`}
        </p>
      </div>
      <div className="dock-live">
        {live.length > 0 && (
          <>
            <p><strong>{live.length} up</strong>{used > 0 && ` ${gb(Math.round(used / 10) * 10)} of ${gb(app.system.totalMemMb)}`}</p>
            <div>
              {app.system.canArrangeWindows && live.length > 1 && <Button icon="grid" onClick={() => void attempt(() => api.tile())}>Arrange windows</Button>}
              <Button icon="stop" onClick={() => void attempt(() => api.stopAll())}>{live.length > 1 ? 'Stop all' : 'Stop'}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export function AddTag({ add }: { add: () => void }) {
  return <button type="button" className="tag add" onClick={add}><Icon name="plus" /><strong>Add client</strong></button>
}
