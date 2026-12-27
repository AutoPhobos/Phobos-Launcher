import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LogLine } from '../../shared/types.ts'
import { api, attempt, onLog, toast, useApp } from './store.ts'
import { Button, duration, Face, gb, IconButton, PHASES, tone } from './ui.tsx'

const MAX = 6000
const ROW = 19

function useLog(id: string) {
  const [lines, set] = useState<LogLine[]>([])
  useEffect(() => {
    let live = true
    set([])
    const off = onLog(id, (more) =>
      set((old) => {
        const last = old.at(-1)?.n ?? 0
        return [...old, ...more.filter((l) => l.n > last)].slice(-MAX)
      })
    )
    void api.log(id).then((all) => live && set((old) => [...all, ...old.filter((l) => l.n > (all.at(-1)?.n ?? 0))].slice(-MAX)))
    return () => {
      live = false
      off()
    }
  }, [id])
  return lines
}

export function Console({ id, close }: { id: string; close: () => void }) {
  const app = useApp()
  const s = app.sessions.find((x) => x.id === id)
  const lines = useLog(id)
  const [level, setLevel] = useState<'all' | 'problems'>('all')
  const [query, setQuery] = useState('')
  const needle = useDeferredValue(query.trim().toLowerCase())
  const shown = useMemo(
    () =>
      lines.filter(
        (l) => (level === 'all' || l.level === 'warn' || l.level === 'error' || l.level === 'launcher') && (!needle || l.text.toLowerCase().includes(needle))
      ),
    [lines, level, needle]
  )
  const box = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, height: 600 })
  const [follow, setFollow] = useState(true)
  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [shown, follow, scroll.height])
  useEffect(() => {
    const el = box.current!
    const o = new ResizeObserver(() => setScroll({ top: el.scrollTop, height: el.clientHeight }))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('dialog[open]') && close()
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [close])
  useEffect(() => {
    if (!s) close()
  }, [s, close])
  if (!s) return null

  const from = Math.max(0, Math.floor(scroll.top / ROW) - 20)
  const to = Math.min(shown.length, Math.ceil((scroll.top + scroll.height) / ROW) + 20)
  const account = app.accounts.find((a) => a.id === s.accountId) ?? { name: s.accountName }
  return (
    <section className="console" aria-label={`Log of ${s.accountName}`}>
      <header>
        <Face account={account} size={40} />
        <div>
          <h2>{s.accountName}</h2>
          <p className={tone(s)}>
            {PHASES[s.phase]}
            {s.connectedTo && s.phase === 'ready' && ` on ${s.connectedTo}`}
            {s.startedAt && `, ${duration((s.endedAt ?? Date.now()) - s.startedAt)}`}
            {s.rss ? `, ${gb(Math.round(s.rss / 1048576 / 10) * 10)}` : ''}
          </p>
        </div>
        <IconButton icon="close" label="Close log" onClick={close} />
      </header>
      {s.diagnosis && (
        <div className="diagnosis" role="status">
          <strong>{s.diagnosis.title}</strong>
          <p>{s.diagnosis.detail}</p>
        </div>
      )}
      <div className="console-tools">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the log" aria-label="Search the log" spellCheck={false} />
        <div className="segments">
          <button type="button" className={level === 'all' ? 'on' : ''} onClick={() => setLevel('all')}>Everything</button>
          <button type="button" className={level === 'problems' ? 'on' : ''} onClick={() => setLevel('problems')}>Problems</button>
        </div>
        <IconButton icon="copy" label="Copy log" onClick={() => void navigator.clipboard.writeText(shown.map((l) => `${l.time ? `[${l.time}] ` : ''}${l.text}`).join('\n')).then(() => toast('Log copied'))} />
        <IconButton icon="save" label="Save log" onClick={() => void attempt(async () => (await api.saveLog(id)) && toast('Log saved'))} />
        {s.gameDir && <IconButton icon="folder" label="Open its game folder" onClick={() => void attempt(() => api.openFolder('client', id))} />}
      </div>
      <div
        ref={box}
        className="lines"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          setScroll({ top: el.scrollTop, height: el.clientHeight })
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 30)
        }}
      >
        <div style={{ height: shown.length * ROW, position: 'relative' }}>
          <div style={{ transform: `translateY(${from * ROW}px)` }}>
            {shown.slice(from, to).map((l) => (
              <div key={l.n} className={`line ${l.level}`}><time>{l.time}</time>{l.text}</div>
            ))}
          </div>
        </div>
        {!shown.length && <p className="empty">{lines.length ? 'Nothing in the log matches.' : 'The log starts when the game does.'}</p>}
      </div>
      {!follow && <div className="jump"><Button icon="down" onClick={() => setFollow(true)}>Newest lines</Button></div>}
    </section>
  )
}
