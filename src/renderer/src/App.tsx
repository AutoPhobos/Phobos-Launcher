import { useCallback, useEffect, useRef, useState } from 'react'
import { Accounts } from './Accounts.tsx'
import marsUrl from './assets/mars.webp?inline'
import { Console } from './Console.tsx'
import { Instances } from './Instances.tsx'
import { Dock, Inspector, Tag, useGames, type Game } from './Play.tsx'
import { MoonScene, type View } from './scene.ts'
import { SettingsView } from './SettingsView.tsx'
import { skinOf } from './skin.ts'
import { DISCLAIMER } from '../../shared/about.ts'
import type { UpdateState } from '../../shared/types.ts'
import { api, attempt, toasts, update, useApp, useCell } from './store.ts'
import { Button, IconButton, Player } from './ui.tsx'

const VIEWS: { id: View; label: string }[] = [
  { id: 'play', label: 'Play' },
  { id: 'instances', label: 'Instances' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'settings', label: 'Settings' }
]

/** The moon, everyone on it, and the name tags over their heads. */
function Stage(p: { view: View; games: Game[]; picked?: string; pick: (id?: string) => void; panel: number }) {
  const app = useApp()
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<MoonScene>(undefined)
  const tags = useRef<HTMLUListElement>(null)
  const pick = useRef(p.pick)
  pick.current = p.pick
  const [flat, setFlat] = useState(false)
  useEffect(() => {
    try {
      const s = new MoonScene(canvas.current!, p.view)
      s.onSpots = (spots) => {
        for (const { id, x, y } of spots) {
          const el = tags.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)
          if (el) el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
        }
        tags.current?.classList.add('placed')
      }
      s.onPick = (id) => pick.current(id)
      scene.current = s
      return () => s.dispose()
    } catch {
      // No WebGL, for example over remote desktop. The players then stand there as flat drawings.
      setFlat(true)
      return undefined
    }
  }, [])
  useEffect(() => scene.current?.setView(p.view), [p.view])
  useEffect(() => scene.current?.select(p.picked, p.panel), [p.picked, p.panel])
  const reduced = useReducedMotion()
  useEffect(() => scene.current?.setCalm(app.settings.calmMotion || reduced), [app.settings.calmMotion, reduced])
  useEffect(() => {
    let live = true
    void Promise.all(
      p.games.map(async (g) => ({ id: g.id, mood: g.mood, progress: g.progress, skin: await skinOf(g.player) }))
    ).then((list) => live && scene.current?.setPeople(list))
    return () => void (live = false)
  }, [p.games])
  return (
    <div className={`stage${flat ? ' flat' : ''}`} style={flat ? { backgroundImage: `linear-gradient(transparent 55%, #4a3d4c 55% 76%, #2c2232 76%), url(${marsUrl})` } : undefined}>
      <canvas ref={canvas} aria-hidden />
      <ul ref={tags} className={`tags${p.view === 'play' ? '' : ' away'}${p.picked ? ' focused' : ''}${p.games.length > 7 ? ' many' : ''}`}>
        {p.games.map((m) => (
          <li key={m.id} data-id={m.id}>
            <Tag g={m} open={m.id === p.picked} pick={() => p.pick(m.id === p.picked ? undefined : m.id)} hover={(on) => scene.current?.setHover(on ? m.id : undefined)}>
              {flat && <span className={`flat-player ${m.mood}`}><Player account={m.player} size={6} whole /></span>}
            </Tag>
          </li>
        ))}
      </ul>
    </div>
  )
}

function useReducedMotion() {
  const [on, set] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)')
    const f = () => set(q.matches)
    q.addEventListener('change', f)
    return () => q.removeEventListener('change', f)
  }, [])
  return on
}

function useWidth() {
  const [w, set] = useState(innerWidth)
  useEffect(() => {
    const f = () => set(innerWidth)
    addEventListener('resize', f)
    return () => removeEventListener('resize', f)
  }, [])
  return w
}

function Jobs() {
  const app = useApp()
  if (!app.jobs.length) return null
  return (
    <ul className="jobs" aria-live="polite">
      {app.jobs.map((j) => (
        <li key={j.id} className={j.error ? 'bad' : ''}>
          <span>{j.label}</span>
          {j.error ? <><p>{j.error}</p><IconButton icon="close" label="Dismiss" onClick={() => void attempt(() => api.dismissJob(j.id))} /></>
            : <span className="progress"><span style={{ transform: `scaleX(${j.progress})` }} /></span>}
        </li>
      ))}
    </ul>
  )
}

/** Stands in for the whole interface while the launcher opens and a new version goes first. */
function Opening({ u }: { u: UpdateState }) {
  const percent = Math.round((u.progress ?? 0) * 100)
  return (
    <main className="opening">
      <h2 role="status">{u.phase === 'checking' ? 'Checking for updates' : u.phase === 'installing' ? `Installing ${u.version}` : `Getting ${u.version}`}</h2>
      {u.phase !== 'checking' && <>
        <span className="progress" role="progressbar" aria-label="Download" aria-valuenow={u.phase === 'installing' ? 100 : percent}>
          <span style={{ transform: `scaleX(${u.phase === 'installing' ? 1 : (u.progress ?? 0)})` }} />
        </span>
        <div>
          <p>{u.phase === 'installing' ? 'Phobos closes and opens again by itself in a few seconds.' : `${percent}% downloaded. It installs by itself.`}</p>
          {u.phase === 'downloading' && <Button onClick={() => void attempt(() => api.skipUpdate())}>Open without waiting</Button>}
        </div>
      </>}
    </main>
  )
}

/** Only there when a new version is. It goes in by itself the next time the launcher closes or opens. */
function NewVersion() {
  const u = useCell(update)
  if (u.phase !== 'ready' && u.phase !== 'manual') return null
  return (
    <Button onClick={() => void attempt(() => api.installUpdate())} title={u.phase === 'ready' ? 'Takes a few seconds. Your games keep running.' : undefined}>
      {u.phase === 'ready' ? `Restart to get ${u.version}` : `Download ${u.version}`}
    </Button>
  )
}

export function App() {
  const state = useGames()
  const [view, setView] = useState<View>('play')
  const [picked, pick] = useState<string>()
  const [log, setLog] = useState<string>()
  const messages = useCell(toasts)
  const width = useWidth()
  const closeLog = useCallback(() => setLog(undefined), [])
  const m = view === 'play' ? state.games.find((x) => x.id === picked) : undefined
  // The log belongs to whoever is picked.
  const shownLog = m && log && m.session?.id === log ? log : undefined
  const choose = useCallback((id?: string) => {
    pick(id)
    setLog(undefined)
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const v = e.ctrlKey && !e.shiftKey && !e.altKey ? VIEWS[Number(e.key) - 1] : undefined
      if (v) setView(v.id)
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement
      if (typing || document.querySelector('dialog[open]') || view !== 'play' || shownLog) return
      if (e.key === 'Escape') choose()
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (step && state.games.length) {
        const i = state.games.findIndex((x) => x.id === picked)
        choose(state.games[(i < 0 ? (step > 0 ? 0 : -1) : i + step + state.games.length) % state.games.length]?.id ?? state.games.at(-1)!.id)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [view, shownLog, state.games, picked, choose])
  const u = useCell(update)
  const panel = shownLog ? Math.round(Math.max(620, width * 0.62)) : m ? 392 : 0
  if (u.opening) {
    return (
      <div className="app view-play is-opening">
        <Stage view="play" games={state.games} pick={choose} panel={0} />
        <Opening u={u} />
        <p className="legal">{DISCLAIMER}</p>
      </div>
    )
  }
  return (
    <div className={`app view-${view}${m ? ' has-panel' : ''}`} style={{ '--panel': `${panel}px` } as React.CSSProperties}>
      <Stage view={view} games={state.games} picked={m?.id} pick={choose} panel={panel} />
      <header className="top">
        <h1>
          <svg viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden>
            <path fill="#cbbfc4" d="M3 0h4v1h2v2h1v4h-1v2h-2v1h-4v-1h-2v-2h-1v-4h1v-2h2z" />
            <path fill="#7d6f80" d="M7 1h2v2h1v4h-1v2h-2v1h-4v-1h3v-1h1v-1h1v-3h-1zM2 3h3v1h1v2h-1v1h-3v-1h-1v-2h1z" />
            <path fill="#4b3f52" d="M2 4h2v1h1v1h-3z" />
          </svg>
          Phobos
        </h1>
        <nav aria-label="Main">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" aria-current={v.id === view ? 'page' : undefined} onClick={() => setView(v.id)}>{v.label}</button>
          ))}
        </nav>
        <NewVersion />
      </header>
      {view === 'play' && (
        <>
          {!m && <Dock state={state} go={setView} launched={choose} />}
          {!m && <p className="legal">{DISCLAIMER}</p>}
          {m && !shownLog && <Inspector key={m.id} g={m} state={state} close={() => choose()} openLog={setLog} go={setView} />}
          {shownLog && <Console key={shownLog} id={shownLog} close={closeLog} />}
        </>
      )}
      {view === 'instances' && <Instances play={() => setView('play')} />}
      {view === 'accounts' && <Accounts />}
      {view === 'settings' && <SettingsView />}
      <div className="notices">
        <Jobs />
        <div aria-live="polite">{messages.map((t) => <p key={t.id} className={`toast${t.bad ? ' bad' : ''}`}>{t.text}</p>)}</div>
      </div>
    </div>
  )
}
