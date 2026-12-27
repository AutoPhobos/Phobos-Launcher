import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState } from '../../shared/types.ts'
import { Accounts } from './Accounts.tsx'
import { Console } from './Console.tsx'
import { headOf } from './face.ts'
import { Instances } from './Instances.tsx'
import { Board, CrewPanel } from './Orbit.tsx'
import { OrbitScene, type OrbitItem, type View } from './scene.ts'
import { SettingsView } from './SettingsView.tsx'
import { api, attempt, toasts, useApp, useCell } from './store.ts'
import { IconButton } from './ui.tsx'

const VIEWS: { id: View; label: string }[] = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'instances', label: 'Instances' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'settings', label: 'Settings' }
]

const toItems = (app: AppState): Promise<OrbitItem[]> =>
  Promise.all(
    app.sessions.map(async (s) => ({
      id: s.id,
      phase: s.phase,
      progress: s.progress,
      lite: s.lite,
      head: await headOf(app.accounts.find((a) => a.id === s.accountId) ?? { name: s.accountName })
    }))
  )

function Sky({ view, openLog }: { view: View; openLog: (id: string) => void }) {
  const app = useApp()
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<OrbitScene>(undefined)
  const labels = useRef<HTMLDivElement>(null)
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    try {
      const s = new OrbitScene(canvas.current!, view)
      s.onLabels = (spots) => {
        for (const spot of spots) {
          const el = labels.current?.querySelector<HTMLElement>(`[data-id="${spot.id}"]`)
          if (!el) continue
          el.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`
          el.classList.toggle('behind', spot.hidden)
        }
      }
      scene.current = s
      return () => s.dispose()
    } catch {
      // No WebGL, for example over remote desktop. Everything still works without the picture.
      setBroken(true)
      return undefined
    }
    // The scene lives as long as the window; view changes go through setView.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => scene.current?.setView(view), [view])
  const reduced = useReducedMotion()
  useEffect(() => scene.current?.setCalm(app.settings.calmMotion || reduced), [app.settings.calmMotion, reduced])
  useEffect(() => {
    let live = true
    void toItems(app).then((items) => live && scene.current?.setItems(items))
    return () => void (live = false)
  }, [app])
  return (
    <div className={`sky${broken ? ' broken' : ''}`}>
      <canvas ref={canvas} aria-hidden />
      <div ref={labels} className={`sky-labels${view === 'orbit' ? '' : ' away'}`}>
        {app.sessions.filter((s) => s.phase !== 'stopped').map((s) => (
          <button key={s.id} data-id={s.id} type="button" tabIndex={-1} className={s.phase} onClick={() => openLog(s.id)}>
            <span>{s.accountName}</span>
          </button>
        ))}
      </div>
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

export function App() {
  const app = useApp()
  const [view, setView] = useState<View>('orbit')
  const [log, setLog] = useState<string>()
  const messages = useCell(toasts)
  const closeLog = useCallback(() => setLog(undefined), [])
  const openLog = useCallback((id: string) => {
    setView('orbit')
    setLog(id)
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const v = e.ctrlKey && !e.shiftKey && !e.altKey ? VIEWS[Number(e.key) - 1] : undefined
      if (v) setView(v.id)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return (
    <div className={`app view-${view}`} data-platform={app.system.platform}>
      <Sky view={view} openLog={openLog} />
      <header className="top">
        <h1>
          <svg viewBox="0 0 24 24" aria-hidden><path d="M15.500 2.600A9.800 9.800 0 1 0 21.800 17 8.400 8.400 0 0 1 15.500 2.600z" /></svg>
          Phobos
        </h1>
        <nav aria-label="Main">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" aria-current={v.id === view ? 'page' : undefined} onClick={() => setView(v.id)}>{v.label}</button>
          ))}
        </nav>
      </header>
      {view === 'orbit' && (
        <>
          <CrewPanel go={setView} />
          {log ? <Console key={log} id={log} close={closeLog} /> : <Board openLog={setLog} selected={log} />}
        </>
      )}
      {view === 'instances' && <Instances />}
      {view === 'accounts' && <Accounts />}
      {view === 'settings' && <SettingsView />}
      <div className="notices">
        <Jobs />
        <div aria-live="polite">{messages.map((t) => <p key={t.id} className={`toast${t.bad ? ' bad' : ''}`}>{t.text}</p>)}</div>
      </div>
    </div>
  )
}
