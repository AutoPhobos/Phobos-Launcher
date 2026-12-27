import { useSyncExternalStore } from 'react'
import type { Api, Bridge, Events } from '../../shared/api.ts'
import type { AppState, LogLine, UpdateState } from '../../shared/types.ts'

declare global {
  interface Window {
    phobos: Bridge
  }
}

type Remote = { [K in keyof Api]: Api[K] }

/** `api.stop(id)` runs `stop` in the main process. Failures throw with the launcher's own wording. */
export const api = new Proxy({} as Remote, {
  get:
    (_t, name: string) =>
    async (...args: unknown[]) => {
      const r = await window.phobos.call(name as keyof Api, args)
      if (r.ok) return r.value
      throw new Error(r.error)
    }
})

function cell<T>(value: T) {
  const subs = new Set<() => void>()
  return {
    get: () => value,
    set(v: T) {
      value = v
      subs.forEach((f) => f())
    },
    subscribe(f: () => void) {
      subs.add(f)
      return () => void subs.delete(f)
    }
  }
}
type Cell<T> = ReturnType<typeof cell<T>>
export const useCell = <T,>(c: Cell<T>) => useSyncExternalStore(c.subscribe, c.get)

export const appState = cell<AppState | undefined>(undefined)
export const device = cell<Events['device']>(null)
export const update = cell<UpdateState>({ phase: 'off' })
export const useApp = () => useCell(appState)!

export interface Toast {
  id: number
  text: string
  bad: boolean
}
export const toasts = cell<Toast[]>([])
let toastId = 0
export function toast(text: string, bad = false) {
  const t = { id: ++toastId, text, bad }
  toasts.set([...toasts.get().slice(-3), t])
  setTimeout(() => toasts.set(toasts.get().filter((x) => x !== t)), bad ? 9000 : 3500)
}

/** Runs an action and shows what went wrong if it fails. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work()
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true)
    return undefined
  }
}

const logSubs = new Map<string, Set<(l: LogLine[]) => void>>()
export function onLog(id: string, fn: (l: LogLine[]) => void) {
  const set = logSubs.get(id) ?? new Set()
  logSubs.set(id, set)
  set.add(fn)
  return () => void set.delete(fn)
}

export async function connect() {
  window.phobos.on('state', (s) => appState.set(s))
  window.phobos.on('log', ({ id, lines }) => logSubs.get(id)?.forEach((f) => f(lines)))
  window.phobos.on('device', (d) => device.set(d))
  window.phobos.on('update', (u) => update.set(u))
  update.set(await api.getUpdate())
  appState.set(await api.getState())
}
