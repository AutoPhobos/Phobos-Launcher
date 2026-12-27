import { useEffect, useMemo, useRef, useState } from 'react'
import { DONE_PHASES, LIVE_PHASES, type Crew, type Seat, type ServerStatus, type Session } from '../../shared/types.ts'
import type { View } from './scene.ts'
import { api, attempt, toast, useApp } from './store.ts'
import { Button, Face, gb, Icon, IconButton, PHASES, Select, Switch, TextInput, tone } from './ui.tsx'

const uid = () => crypto.randomUUID().slice(0, 12)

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
  if (!address.trim()) return <>Main menu</>
  if (!s) return <>{address}</>
  if (!s.ok) return <>{address}, {s.error?.toLowerCase()}</>
  return <>{address}, {s.online?.toLocaleString('en')} online{s.latencyMs !== undefined && `, ${s.latencyMs} ms`}</>
}

function SeatRow(p: { seat: Seat; open: boolean; clash: boolean; toggle: () => void; edit: (patch: Partial<Seat>) => void; remove: () => void }) {
  const app = useApp()
  const { seat } = p
  const account = app.accounts.find((a) => a.id === seat.accountId)
  const inst = app.instances.find((i) => i.id === seat.instanceId)
  return (
    <li className={`seat${seat.enabled ? '' : ' off'}${p.open ? ' open' : ''}`}>
      <div className="seat-head">
        <input type="checkbox" checked={seat.enabled} aria-label={`Launch ${account?.name}`} onChange={(e) => p.edit({ enabled: e.target.checked })} />
        <button type="button" className="seat-main" aria-expanded={p.open} onClick={p.toggle}>
          <Face account={account} size={36} />
          <span className="seat-text">
            <strong>{account?.name ?? 'No account'}</strong>
            <span>{inst?.name ?? 'No instance'}{seat.lite && <em>Lite</em>}</span>
            <span className="faint"><ServerLine address={seat.server} /></span>
          </span>
          <Icon name="down" />
        </button>
      </div>
      {p.clash && <p className="seat-warning">{account?.name} is in this crew twice on the same server. The server will drop the first one.</p>}
      {account?.needsLogin && <p className="seat-warning">{account.name} has to sign in again. Open Accounts.</p>}
      {p.open && (
        <div className="seat-edit">
          <div className="pair">
            <Select label="Account" value={seat.accountId} set={(accountId) => p.edit({ accountId })} options={app.accounts.map((a) => ({ value: a.id, label: a.kind === 'offline' ? `${a.name} (offline)` : a.name }))} />
            <Select label="Instance" value={seat.instanceId} set={(instanceId) => p.edit({ instanceId })} options={app.instances.map((i) => ({ value: i.id, label: i.name }))} />
          </div>
          <TextInput label="Server to join" placeholder="Server to join, or empty for the main menu" value={seat.server} commit={(server) => p.edit({ server: server.trim() })} />
          <Switch label="Lite" hint={`Fast graphics, ${app.settings.liteFps} FPS, no sound, ${gb(app.settings.liteMemoryMb)}. For clients you are not looking at.`} on={seat.lite} set={(lite) => p.edit({ lite })} />
          <Switch label="Start again after a crash" on={seat.relaunch} set={(relaunch) => p.edit({ relaunch })} />
          <Button icon="trash" onClick={p.remove}>Remove from crew</Button>
        </div>
      )}
    </li>
  )
}

function FirstSteps({ go }: { go: (v: View) => void }) {
  const app = useApp()
  const steps = [
    { done: app.accounts.length > 0, text: 'Sign in with your Minecraft accounts', act: () => go('accounts'), label: 'Add account' },
    { done: app.instances.length > 0, text: 'Set up an instance: Minecraft, Forge and your client jar', act: () => go('instances'), label: 'New instance' }
  ]
  const next = steps.findIndex((s) => !s.done)
  return (
    <ol className="steps">
      {steps.map((s, i) => (
        <li key={s.label} className={s.done ? 'done' : ''}>
          <span>{s.text}</span>
          {i === next && <Button kind="main" onClick={s.act}>{s.label}</Button>}
        </li>
      ))}
      <li><span>Add a client for every account you want in the air</span></li>
    </ol>
  )
}

export function CrewPanel({ go }: { go: (v: View) => void }) {
  const app = useApp()
  const [crews, setCrews] = useState(app.crews)
  const [activeId, setActiveId] = useState(app.activeCrewId)
  const [open, setOpen] = useState<string>()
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
    setOpen(seat.id)
  }

  const playing = new Set(app.sessions.filter((s) => !DONE_PHASES.includes(s.phase)).map((s) => `${s.accountId}|${s.instanceId}|${s.server}`))
  const chosen = crew.seats.filter((s) => s.enabled && app.accounts.some((a) => a.id === s.accountId) && app.instances.some((i) => i.id === s.instanceId))
  const fresh = chosen.filter((s) => !playing.has(`${s.accountId}|${s.instanceId}|${s.server}`))
  const need = fresh.reduce((sum, s) => {
    const m = app.instances.find((i) => i.id === s.instanceId)!.memoryMb
    // Java needs room next to the heap: code, textures on their way to the card, thread stacks.
    return sum + (s.lite ? Math.min(app.settings.liteMemoryMb, m) : m) + 500
  }, 0)
  const tight = need > app.system.freeMemMb
  const bad = useMemo(() => clashes(crew.seats), [crew.seats])

  const launch = () => {
    if (!fresh.length) return
    setOpen(undefined)
    void attempt(() => api.launch(fresh.map(({ id: _i, enabled: _e, ...spec }) => spec)))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'Enter') launch()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  return (
    <aside className="crew" aria-label="Crew">
      <div className="crew-title">
        <TextInput className="title-input" label="Crew name" value={crew.name} commit={(name) => patch({ name: name.trim() || 'Crew' })} />
        <div className="crew-tabs">
          {crews.length > 1 && crews.map((c) => (
            <button type="button" key={c.id} className={c.id === crew.id ? 'on' : ''} onClick={() => { store(crews, c.id); setOpen(undefined) }}>{c.name}</button>
          ))}
          <button type="button" onClick={() => { const c = { id: uid(), name: `Crew ${crews.length + 1}`, seats: [] }; store([...crews, c], c.id) }}>
            <Icon name="plus" /> New crew
          </button>
          {crews.length > 1 && (
            <button type="button" onClick={() => { const rest = crews.filter((c) => c.id !== crew.id); store(rest, rest[0]!.id); toast(`Deleted ${crew.name}`) }}>
              <Icon name="trash" /> Delete
            </button>
          )}
        </div>
      </div>

      {ready ? (
        <ul className="seats">
          {crew.seats.map((s) => (
            <SeatRow
              key={s.id}
              seat={s}
              open={open === s.id}
              clash={bad.has(s.id)}
              toggle={() => setOpen(open === s.id ? undefined : s.id)}
              edit={(p) => patch({ seats: crew.seats.map((x) => (x.id === s.id ? { ...x, ...p } : x)) })}
              remove={() => patch({ seats: crew.seats.filter((x) => x.id !== s.id) })}
            />
          ))}
          <li>
            <button type="button" className="add-seat" onClick={add}><Icon name="plus" /> Add client</button>
          </li>
        </ul>
      ) : (
        <FirstSteps go={go} />
      )}

      {ready && (
        <div className="launch">
          {fresh.length > 0 && (
            <p className={tight ? 'tight' : ''}>
              {tight
                ? `This can take ${gb(need)} of memory and only ${gb(app.system.freeMemMb)} is free. Turn on Lite for some clients.`
                : `Up to ${gb(need)} of memory. ${gb(app.system.freeMemMb)} is free.`}
            </p>
          )}
          <button type="button" className="launch-button" disabled={!fresh.length} onClick={launch} title="Ctrl+Enter">
            {fresh.length ? `Launch ${fresh.length === 1 ? 'client' : `${fresh.length} clients`}` : chosen.length ? 'Everyone is in the air' : 'Nobody to launch'}
          </button>
        </div>
      )}
    </aside>
  )
}

function BoardRow({ s, openLog, selected }: { s: Session; openLog: (id: string) => void; selected: boolean }) {
  const app = useApp()
  const account = app.accounts.find((a) => a.id === s.accountId) ?? { name: s.accountName }
  const done = DONE_PHASES.includes(s.phase)
  const live = LIVE_PHASES.includes(s.phase)
  const state = s.phase === 'ready' && !s.responding ? 'Not responding' : PHASES[s.phase]
  const busy = tone(s) === 'busy'
  return (
    <tr className={`${tone(s)}${selected ? ' selected' : ''}`}>
      <td>
        <button type="button" className="who" onClick={() => openLog(s.id)}>
          <Face account={account} size={28} />
          <span>
            <strong>{s.accountName}</strong>
            <span>{s.instanceName}{s.lite && ', lite'}</span>
          </span>
        </button>
      </td>
      <td className="state">
        <span>{state}{s.phase === 'ready' && s.connectedTo && ` on ${s.connectedTo}`}</span>
        {busy ? (
          <span className="progress"><span style={{ transform: `scaleX(${s.progress})` }} /></span>
        ) : null}
        {(busy || done) && s.note !== 'Stopped' && <span className="note" title={s.note}>{s.diagnosis?.title ?? s.note.split('\n')[0]}</span>}
      </td>
      <td className="num">{live && s.rss ? `${gb(Math.round(s.rss / 1048576 / 10) * 10)}` : ''}</td>
      <td className="num">{live && s.cpu !== undefined ? `${Math.round(s.cpu / app.system.cores)}%` : ''}</td>
      <td className="actions">
        <IconButton icon="log" label={`Log of ${s.accountName}`} onClick={() => openLog(s.id)} />
        {live && app.system.canArrangeWindows && <IconButton icon="window" label={`Show ${s.accountName}`} onClick={() => void attempt(() => api.focus(s.id))} />}
        {done ? (
          <>
            <IconButton icon="again" label={`Launch ${s.accountName} again`} onClick={() => void attempt(async () => {
              await api.launch([{ accountId: s.accountId, instanceId: s.instanceId, server: s.server, lite: s.lite, relaunch: s.relaunch }])
              await api.dismiss(s.id)
            })} />
            <IconButton icon="close" label="Clear from list" onClick={() => void attempt(() => api.dismiss(s.id))} />
          </>
        ) : (
          <IconButton icon="stop" danger label={s.phase === 'stopping' ? `Force ${s.accountName} to close` : `Stop ${s.accountName}`} onClick={() => void attempt(() => (s.phase === 'stopping' ? api.kill(s.id) : api.stop(s.id)))} />
        )}
      </td>
    </tr>
  )
}

export function Board({ openLog, selected }: { openLog: (id: string) => void; selected?: string }) {
  const app = useApp()
  if (!app.sessions.length) return null
  const live = app.sessions.filter((s) => LIVE_PHASES.includes(s.phase))
  const list = [...app.sessions].sort((a, b) => Number(DONE_PHASES.includes(a.phase)) - Number(DONE_PHASES.includes(b.phase)) || a.queuedAt - b.queuedAt)
  const used = live.reduce((n, s) => n + (s.rss ?? 0), 0) / 1048576
  return (
    <section className="board" aria-label="Clients">
      <header>
        <h2>{live.length ? `${live.length} ${live.length === 1 ? 'client' : 'clients'} up` : 'No clients up'}</h2>
        {used > 0 && <span>{gb(Math.round(used / 10) * 10)} of {gb(app.system.totalMemMb)} memory</span>}
        <div>
          {app.system.canArrangeWindows && live.length > 1 && <Button icon="grid" onClick={() => void attempt(() => api.tile())}>Arrange windows</Button>}
          {live.length > 1 && <Button icon="stop" onClick={() => void attempt(() => api.stopAll())}>Stop all</Button>}
          {!live.length && <Button onClick={() => void attempt(async () => { for (const s of app.sessions) await api.dismiss(s.id) })}>Clear list</Button>}
        </div>
      </header>
      <div className="board-scroll">
        <table>
          <colgroup><col className="c-who" /><col /><col className="c-num" /><col className="c-num" /><col className="c-act" /></colgroup>
          <thead className="sr-only"><tr><th>Client</th><th>State</th><th>Memory</th><th>Processor</th><th>Actions</th></tr></thead>
          <tbody>{list.map((s) => <BoardRow key={s.id} s={s} openLog={openLog} selected={selected === s.id} />)}</tbody>
        </table>
      </div>
    </section>
  )
}
