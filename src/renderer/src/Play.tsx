import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { DONE_PHASES, LIVE_PHASES, MAX_GAMES, type Lineup, type ServerStatus, type Session, type Slot } from '../../shared/types.ts'
import type { Mood } from './figure.ts'
import type { View } from './scene.ts'
import { api, attempt, useApp } from './store.ts'
import { Block, Button, duration, gb, Icon, IconButton, PHASES, Select, Switch, TextInput, tone } from './ui.tsx'

const done = (s: Session) => DONE_PHASES.includes(s.phase)

/** One figure on the ground: a game, whether it runs or not. */
export interface Game {
  id: string
  n: number
  name: string
  slot: Slot
  /** The latest time it was started. */
  session?: Session
  live: boolean
  mood: Mood
  progress: number
  /** Whose skin it wears. */
  player: { name: string; skin?: string }
}

function moodOf(s: Session | undefined): Mood {
  if (s?.phase === 'ready') return 'awake'
  if (s?.phase === 'crashed' || s?.phase === 'failed') return 'fallen'
  return s && ['preparing', 'starting', 'loading'].includes(s.phase) ? 'waking' : 'stone'
}

export function useGames() {
  const app = useApp()
  const [lineup, setLineup] = useState(app.lineup)
  const incoming = JSON.stringify(app.lineup)
  useEffect(() => setLineup(JSON.parse(incoming) as Lineup), [incoming])
  const save = (p: Partial<Lineup>) => {
    const next = { ...lineup, ...p }
    setLineup(next)
    void attempt(() => api.saveLineup(next))
  }
  const ready = app.accounts.length > 0 && app.instances.length > 0
  const account = app.accounts.find((a) => a.id === lineup.accountId)

  const games = useMemo(() => {
    if (!account) return []
    const latest = new Map<number, Session>()
    for (const s of app.sessions) if (s.queuedAt >= (latest.get(s.slot)?.queuedAt ?? 0)) latest.set(s.slot, s)
    // Games from an earlier launcher run can stand further along than the line-up reaches.
    const count = Math.max(lineup.slots.length, 1 + Math.max(-1, ...[...latest.values()].filter((s) => !done(s)).map((s) => s.slot)))
    return Array.from({ length: count }, (_, n): Game => {
      const session = latest.get(n)
      const slot = lineup.slots[n] ?? { name: '', lite: false, relaunch: false }
      const live = !!session && !done(session)
      return {
        id: `game${n}`,
        n,
        name: slot.name || `Game ${n + 1}`,
        slot,
        session,
        live,
        mood: moodOf(session),
        progress: session?.progress ?? 0,
        player: live ? { name: session.player, skin: session.playerSkin } : account
      }
    })
  }, [app.sessions, lineup.slots, account])

  return {
    lineup, save, ready, games,
    edit: (n: number, p: Partial<Slot>) => save({ slots: lineup.slots.map((s, i) => (i === n ? { ...s, ...p } : s)) }),
    // A new game is set up like the one before it. Only the name is its own.
    more: () => save({ slots: [...lineup.slots, { lite: false, relaunch: false, ...lineup.slots.at(-1), name: '' }] }),
    fewer() {
      const last = games.at(-1)
      if (last?.session && !last.live) void attempt(() => api.dismiss(last.session!.id))
      save({ slots: lineup.slots.slice(0, -1) })
    }
  }
}
export type GamesState = ReturnType<typeof useGames>

// ------------------------------------------------------------- name tags

function line({ session: s, slot, player }: Game): { text: string; tone: string } {
  if (s && s.phase !== 'stopped') {
    if (s.phase === 'ready') return s.responding ? { text: s.connectedTo ? `${player.name} on ${s.connectedTo}` : player.name, tone: 'alive' } : { text: 'Not responding', tone: 'warn' }
    if (s.phase === 'preparing' || s.phase === 'starting' || s.phase === 'loading') return { text: `${PHASES[s.phase]} ${Math.round(s.progress * 100)}%`, tone: 'alive' }
    return { text: PHASES[s.phase], tone: tone(s) === 'bad' ? 'bad' : '' }
  }
  return { text: slot.lite ? 'Off, starts in Lite' : 'Off', tone: '' }
}

export function Tag({ g, open, pick, hover, children }: { g: Game; open: boolean; pick: () => void; hover: (on: boolean) => void; children?: ReactNode }) {
  const { text, tone: t } = line(g)
  return (
    <button type="button" className={`tag${open ? ' open' : ''}`} aria-expanded={open} onClick={pick} onPointerEnter={() => hover(true)} onPointerLeave={() => hover(false)} onFocus={() => hover(true)} onBlur={() => hover(false)}>
      {children}
      <strong className={t}>{g.name}</strong>
      <span className={t}>{text}</span>
    </button>
  )
}

// --------------------------------------------------------------- one game

function ServerLine({ address }: { address: string }) {
  const [s, set] = useState<ServerStatus>()
  useEffect(() => {
    set(undefined)
    let live = true
    const ask = () => document.hidden || void api.ping(address).then((r) => live && set(r), () => {})
    ask()
    const t = setInterval(ask, 45_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [address])
  if (!s?.ok) return null
  return <p className="hint">{s.online?.toLocaleString('en')} of {s.max?.toLocaleString('en')} players online, {s.latencyMs} ms away</p>
}

export function Inspector({ g, state, close, openLog, go }: { g: Game; state: GamesState; close: () => void; openLog: (id: string) => void; go: (v: View) => void }) {
  const app = useApp()
  const { session: s, live, slot } = g
  const up = s && LIVE_PHASES.includes(s.phase)
  const account = app.accounts.find((a) => a.id === state.lineup.accountId)
  const instance = app.instances.find((i) => i.id === (live ? s!.instanceId : state.lineup.instanceId))
  const shown = s && s.phase !== 'stopped'
  return (
    <aside className="sheet inspector" aria-label={g.name}>
      <header>
        <TextInput className="title-input" label="Name of this game" value={g.name} commit={(name) => state.edit(g.n, { name: name.trim() === `Game ${g.n + 1}` ? '' : name.trim() })} />
        <IconButton icon="close" label="Back to all games" onClick={close} />
      </header>
      <p className={`state ${shown && s.phase !== 'queued' ? tone(s) : ''}`}>
        {!shown ? 'Off'
          : s.phase !== 'ready' ? PHASES[s.phase]
          : !s.responding ? 'Not responding'
          : `Playing as ${s.player}${s.connectedTo ? ` on ${s.connectedTo}` : ''}`}
      </p>
      {s?.phase === 'ready' && s.connectedTo && <ServerLine address={s.connectedTo} />}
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
          <div><dt>Running for</dt><dd>{s.startedAt ? duration(Date.now() - s.startedAt) : ''}</dd></div>
        </dl>
      )}
      <div className="actions">
        {live ? (
          <>
            {up && app.system.canArrangeWindows && <Button kind="main" icon="window" onClick={() => void attempt(() => api.focus(s!.id))}>Show window</Button>}
            <Button icon="stop" onClick={() => void attempt(() => (s!.phase === 'stopping' ? api.kill(s!.id) : api.stop(s!.id)))}>{s!.phase === 'stopping' ? 'Force to close' : s!.phase === 'queued' ? 'Cancel' : 'Stop'}</Button>
          </>
        ) : account?.needsLogin
          ? <Button kind="main" onClick={() => go('accounts')}>Sign in again</Button>
          : <Button kind="main" onClick={() => void attempt(() => api.play([g.n]))}>{shown ? 'Launch again' : 'Launch only this one'}</Button>}
        {s && <Button icon="log" onClick={() => openLog(s.id)}>{live ? 'Log' : 'Last log'}</Button>}
        {shown && !live && <Button onClick={() => void attempt(() => api.dismiss(s.id))}>Clear</Button>}
      </div>
      <div className="seat">
        {live && instance && <p className="hint">{instance.name}, started as {s!.accountName}. Changes below count from its next launch.</p>}
        <Switch label="Lite" hint={`Fast graphics, ${app.settings.liteFps} FPS, no sound, ${gb(app.settings.liteMemoryMb)}. For games you are not looking at.`} on={slot.lite} set={(lite) => state.edit(g.n, { lite })} />
        <Switch label="Start again after a crash" hint="It comes back signed in with your launcher account, not the alt." on={slot.relaunch} set={(relaunch) => state.edit(g.n, { relaunch })} />
      </div>
    </aside>
  )
}

// -------------------------------------------------------------- all games

export function Dock({ state, go, launched }: { state: GamesState; go: (v: View) => void; launched: () => void }) {
  const app = useApp()
  const { lineup, games, ready, save } = state
  const instance = app.instances.find((i) => i.id === lineup.instanceId)
  const account = app.accounts.find((a) => a.id === lineup.accountId)
  const off = games.filter((g) => !g.live)
  // Java needs room next to the heap: code, textures on their way to the card, thread stacks.
  const need = off.reduce((sum, g) => sum + (g.slot.lite ? Math.min(app.settings.liteMemoryMb, instance?.memoryMb ?? 0) : (instance?.memoryMb ?? 0)) + 500, 0)
  const tight = need > app.system.freeMemMb
  const live = app.sessions.filter((s) => LIVE_PHASES.includes(s.phase))
  const used = live.reduce((n, s) => n + (s.rss ?? 0), 0) / 1048576
  const starting = games.some((g) => g.mood === 'waking' || g.session?.phase === 'queued')

  const launch = () => {
    if (!off.length || !ready || account?.needsLogin) return
    launched()
    void attempt(() => api.play(off.map((g) => g.n)))
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === 'Enter') launch()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  if (!ready || !instance || !account) {
    const none = !app.accounts.length
    return (
      <div className={`dock first${none ? ' alone' : ''}`}>
        <div>
          <h2>{none ? 'Nobody is standing here yet' : `${app.accounts[0]!.name} needs a game`}</h2>
          <p>{none ? 'Sign in with your main account, and your player appears on this rock.' : 'Set up Minecraft with your client, or bring an instance over from Prism.'}</p>
        </div>
        <button type="button" className="launch" onClick={() => go(none ? 'accounts' : 'instances')}>{none ? 'Add an account' : 'Set up an instance'}</button>
      </div>
    )
  }
  return (
    <div className="dock">
      <div className="dock-what">
        <Block of={instance} size={62} />
        <div>
          <Select className="big" label="What to play" value={instance.id} set={(instanceId) => save({ instanceId })} options={app.instances.map((i) => ({ value: i.id, label: i.name }))} />
          <Select className="small" label="Account to start with" value={account.id} set={(accountId) => save({ accountId })} options={app.accounts.map((a) => ({ value: a.id, label: `as ${a.name}` }))} />
        </div>
      </div>
      <div className="dock-launch">
        <div>
          <button type="button" className="step" aria-label="One game less" title="One game less" disabled={games.length < 2 || !!games.at(-1)?.live} onClick={state.fewer}><Icon name="minus" /></button>
          {account.needsLogin ? <button type="button" className="launch" onClick={() => go('accounts')}>Sign in again</button> : (
            <button type="button" className="launch" disabled={!off.length} onClick={launch} title="Ctrl+Enter">
              {!off.length ? (starting ? 'Launching' : games.length === 1 ? 'It is up' : `All ${games.length} are up`)
                : off.length < games.length ? `Launch ${off.length} more`
                : games.length === 1 ? 'Launch' : `Launch ${games.length} games`}
            </button>
          )}
          <button type="button" className="step" aria-label="One game more" title="One game more" disabled={games.length >= MAX_GAMES} onClick={state.more}><Icon name="plus" /></button>
        </div>
        <p className={tight && off.length ? 'warn' : ''}>
          {account.needsLogin ? `Microsoft signed ${account.name} out` : !off.length ? '' : tight
            ? `Needs up to ${gb(need)} of memory, ${gb(app.system.freeMemMb)} is free. Click a game to turn on Lite.`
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
