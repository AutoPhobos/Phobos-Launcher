import { CONTACT, DISCLAIMER, PUBLISHER, REPOSITORY } from '../../shared/about.ts'
import type { Settings, UpdateState } from '../../shared/types.ts'
import { api, attempt, update, useApp, useCell } from './store.ts'
import { Button, Field, MemorySlider, NumberInput, Switch, TextInput } from './ui.tsx'

function updateText(u: UpdateState): string {
  switch (u.phase) {
    case 'checking': return 'Looking for a new version'
    case 'current': return 'This is the newest version.'
    case 'downloading': return `Downloading ${u.version}, ${Math.round((u.progress ?? 0) * 100)}%`
    case 'ready': return `${u.version} is ready. It goes in the next time you close or open the launcher. Games keep running.`
    case 'installing': return `Installing ${u.version}`
    case 'manual': return `${u.version} is out. The portable launcher cannot replace itself. The installed one does.`
    case 'failed': return 'Could not reach GitHub, or the new release is still being built. Try again in a few minutes.'
    default: return ''
  }
}

export function SettingsView() {
  const u = useCell(update)
  const app = useApp()
  const s = app.settings
  const set = (p: Partial<Settings>) => void attempt(() => api.updateSettings(p))
  return (
    <main className="sheet page settings">
      <h2>Settings</h2>
      <section>
        <h3>Launching several games</h3>
        <div className="choices">
          <button type="button" className={s.stagger === 'ready' ? 'on' : ''} aria-pressed={s.stagger === 'ready'} onClick={() => set({ stagger: 'ready' })}>
            <strong>One after another</strong>
            <span>The next game starts when the one before has finished loading. The most reliable way.</span>
          </button>
          <button type="button" className={s.stagger === 'delay' ? 'on' : ''} aria-pressed={s.stagger === 'delay'} onClick={() => set({ stagger: 'delay' })}>
            <strong>By the clock</strong>
            <span>The next game starts after a fixed time. Faster if your processor can load several at once.</span>
          </button>
        </div>
        {s.stagger === 'delay' && <Field label="Time between games"><NumberInput value={s.staggerSeconds} commit={(staggerSeconds) => set({ staggerSeconds })} unit="seconds" /></Field>}
        {app.system.canArrangeWindows && <>
          <Switch label="Arrange the windows in a grid when everyone is up" on={s.tileAfterLaunch} set={(tileAfterLaunch) => set({ tileAfterLaunch })} />
          <Switch label="Put the game’s name and its player in the window title" on={s.labelWindows} set={(labelWindows) => set({ labelWindows })} />
        </>}
        <Switch label="Keep games running when you switch windows" hint="Turns off “pause on lost focus”, so a game does not drop into its menu when you click another one." on={s.runUnfocused} set={(runUnfocused) => set({ runUnfocused })} />
      </section>
      <section>
        <h3>Lite games</h3>
        <div className="grid">
          <Field label="Memory"><MemorySlider value={s.liteMemoryMb} totalMb={Math.min(app.system.totalMemMb, 5461)} commit={(liteMemoryMb) => set({ liteMemoryMb })} /></Field>
          <Field label="Frame rate"><NumberInput value={s.liteFps} commit={(liteFps) => set({ liteFps })} unit="FPS" /></Field>
        </div>
      </section>
      <section>
        <h3>This launcher</h3>
        <Switch label="Stay in the tray while games run" hint="Games keep running when the launcher closes either way. In the tray it can still restart crashed ones." on={s.keepInTray} set={(keepInTray) => set({ keepInTray })} />
        <Switch label="Calm motion" hint="Holds the camera and everyone on the moon still." on={s.calmMotion} set={(calmMotion) => set({ calmMotion })} />
        {u.phase !== 'off' && (
          <>
            <Switch label="Keep the launcher up to date" hint="When you open the launcher, it looks for a new version on GitHub and installs it first." on={s.autoUpdate} set={(autoUpdate) => set({ autoUpdate })} />
            <div className="update">
              {u.phase === 'ready' || u.phase === 'manual'
                ? <Button kind="main" onClick={() => void attempt(() => api.installUpdate())}>{u.phase === 'ready' ? 'Restart now' : 'Open download page'}</Button>
                : <Button disabled={u.phase === 'checking' || u.phase === 'downloading'} onClick={() => void attempt(() => api.checkUpdate())}>Check now</Button>}
              <p className="hint" role="status">{updateText(u)}</p>
            </div>
          </>
        )}
        <Field label="Downloads at the same time"><NumberInput value={s.downloadConcurrency} commit={(downloadConcurrency) => set({ downloadConcurrency })} unit="files" /></Field>
      </section>
      <section>
        <h3>Your own Azure app</h3>
        <Field label="Application (client) ID" hint="Optional. Sign-in then uses your app and a code in your browser. Microsoft has to approve the app for Minecraft first.">
          <TextInput mono value={s.azureClientId} placeholder="00000000-0000-0000-0000-000000000000" commit={(v) => set({ azureClientId: v.trim() })} />
        </Field>
      </section>
      <section className="about">
        <h3>About</h3>
        <p className="disclaimer">{DISCLAIMER}</p>
        <p>Phobos Launcher {app.system.appVersion}. {PUBLISHER} makes and publishes it and is responsible for it, not Mojang or Microsoft. Write to <button type="button" className="link" onClick={() => void attempt(() => api.openUrl(`mailto:${CONTACT}`))}>{CONTACT}</button> with questions or problems.</p>
        <p className="hint">Copyright © 2026 {PUBLISHER}. Free software under the GNU General Public License, version 3, without any warranty. Mars is made from Viking and Mars Global Surveyor data, NASA/JPL/USGS.</p>
        <div className="buttons">
          <Button onClick={() => void attempt(() => api.openUrl(`${REPOSITORY}/blob/main/PRIVACY.md`))}>Privacy policy</Button>
          <Button onClick={() => void attempt(() => api.openUrl(REPOSITORY))}>Source code</Button>
          <Button icon="folder" onClick={() => void attempt(() => api.openFolder('licenses'))}>Licenses</Button>
          <Button icon="folder" onClick={() => void attempt(() => api.openFolder('data'))}>Data folder</Button>
        </div>
      </section>
    </main>
  )
}
