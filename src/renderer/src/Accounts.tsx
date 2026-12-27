import { useState } from 'react'
import { api, attempt, device, toast, useApp, useCell } from './store.ts'
import { Button, Dialog, Icon, IconButton, Player } from './ui.tsx'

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
    <main className="sheet page accounts">
      <h2>Accounts</h2>
      <p className="lead">Every sign-in opens in a fresh window, so your accounts never get mixed up. Saved logins are encrypted by {app.system.platform === 'win32' ? 'Windows' : 'your system'} and only work on this PC.</p>
      {!app.system.encryptedStorage && <p className="warn">This system has no key store, so saved logins are only lightly protected. Install GNOME Keyring or KWallet to fix that.</p>}
      <ul className="people">
        {app.accounts.map((a) => {
          const up = app.sessions.some((s) => s.accountId === a.id && s.phase === 'ready')
          return (
            <li key={a.id}>
              <div className="portrait"><Player account={a} size={5} whole /></div>
              <strong title={a.name}>{a.name}</strong>
              <span className={a.needsLogin ? 'warn' : up ? 'alive' : ''}>{a.needsLogin ? 'Has to sign in again' : up ? 'Playing now' : a.kind === 'offline' ? 'Offline name' : 'Microsoft account'}</span>
              {a.needsLogin && <Button onClick={signIn} disabled={busy}>Sign in</Button>}
              <IconButton icon="trash" label={`Remove ${a.name}`} onClick={() => void attempt(async () => { await api.removeAccount(a.id); toast(`Removed ${a.name}`) })} />
            </li>
          )
        })}
        <li className="newcomer">
          <button type="button" onClick={signIn} disabled={busy}>
            <Icon name="plus" />
            <strong>{busy ? 'Waiting for Microsoft' : 'Add Microsoft account'}</strong>
          </button>
        </li>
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
