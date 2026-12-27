import { useState } from 'react'
import { api, attempt, device, toast, useApp, useCell } from './store.ts'
import { Button, Dialog, Face, IconButton } from './ui.tsx'

export function Accounts() {
  const app = useApp()
  const code = useCell(device)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const owns = app.accounts.some((a) => a.kind === 'microsoft')
  const signIn = () => {
    setBusy(true)
    void attempt(async () => {
      const a = await api.loginMicrosoft()
      if (a) toast(`Signed in as ${a.name}`)
    }).finally(() => setBusy(false))
  }
  return (
    <main className="page accounts">
      <div className="page-head">
        <h2>Accounts</h2>
        <Button kind="main" icon="plus" onClick={signIn} disabled={busy}>{busy ? 'Waiting for Microsoft' : 'Add Microsoft account'}</Button>
      </div>
      <p className="lead">Every sign-in opens in a fresh window, so your accounts never get mixed up. Saved logins are encrypted by {app.system.platform === 'win32' ? 'Windows' : 'your system'} and only work on this PC.</p>
      {!app.system.encryptedStorage && <p className="warning">This system has no key store, so saved logins are only lightly protected. Install GNOME Keyring or KWallet to fix that.</p>}
      <ul className="people">
        {app.accounts.map((a) => {
          const up = app.sessions.filter((s) => s.accountId === a.id && s.phase === 'ready').length
          return (
            <li key={a.id}>
              <Face account={a} size={64} />
              <div>
                <strong>{a.name}</strong>
                <span className={a.needsLogin ? 'bad' : up ? 'alive' : ''}>
                  {a.needsLogin ? 'Has to sign in again' : up ? 'Playing now' : a.kind === 'offline' ? 'Offline name' : 'Microsoft account'}
                </span>
              </div>
              {a.needsLogin && <Button onClick={signIn} disabled={busy}>Sign in</Button>}
              <IconButton icon="trash" label={`Remove ${a.name}`} onClick={() => void attempt(async () => { await api.removeAccount(a.id); toast(`Removed ${a.name}`) })} />
            </li>
          )
        })}
        {!app.accounts.length && <li className="empty">No accounts yet. Add one for every client you want to run at the same time.</li>}
      </ul>
      <section className="offline">
        <h3>Offline names</h3>
        <p className="hint">{owns ? 'For servers that do not check accounts. Other servers will refuse these.' : 'Available once you have added a Microsoft account that owns Minecraft.'}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void attempt(async () => { await api.addOffline(name); setName('') })
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" aria-label="Player name" maxLength={16} disabled={!owns} spellCheck={false} />
          <Button submit disabled={!owns || !name.trim()}>Add name</Button>
        </form>
      </section>
      {code && (
        <Dialog title="Sign in with Microsoft" close={() => void api.cancelLogin()}>
          <p>Your browser has opened {code.url.replace('https://', '')}. Enter this code there:</p>
          <button type="button" className="code" title="Copy" onClick={() => void navigator.clipboard.writeText(code.userCode).then(() => toast('Code copied'))}>{code.userCode}</button>
          <footer><Button onClick={() => void api.cancelLogin()}>Cancel</Button></footer>
        </Dialog>
      )}
    </main>
  )
}
