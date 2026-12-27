import { BrowserWindow } from 'electron'
import { LOGIN_REDIRECT, loginUrl } from '../core/auth.ts'
import { newId } from '../core/fsx.ts'

let open: BrowserWindow | undefined

export function cancelLogin() {
  open?.close()
}

/**
 * Shows Microsoft's own sign-in page and returns its one-time code. Every sign-in gets a browser session of
 * its own that is thrown away afterwards, so adding a second account never lands in the first one.
 */
export function askForCode(parent: BrowserWindow | undefined): Promise<string | undefined> {
  open?.close()
  const win = new BrowserWindow({
    width: 480,
    height: 680,
    parent,
    title: 'Sign in with Microsoft',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: { partition: `login-${newId()}`, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
  })
  open = win
  return new Promise((resolve, reject) => {
    let settled = false
    const check = (url: string) => {
      if (settled || !url.startsWith(LOGIN_REDIRECT)) return
      settled = true
      const q = new URL(url).searchParams
      const code = q.get('code')
      if (code) resolve(code)
      else if (q.get('error') === 'access_denied') resolve(undefined)
      else reject(new Error(q.get('error_description') ?? 'Microsoft ended the sign-in without a code.'))
      setImmediate(() => win.close())
    }
    win.webContents.on('will-redirect', (e) => check(e.url))
    win.webContents.on('will-navigate', (e) => check(e.url))
    win.webContents.on('did-navigate', (_e, url) => check(url))
    win.webContents.on('did-fail-load', (_e, code, text, _url, isMain) => {
      // -3 is a navigation that another one replaced.
      if (settled || !isMain || code === -3) return
      settled = true
      reject(new Error(`Microsoft’s sign-in page did not load (${text}).`))
      win.close()
    })
    win.on('closed', () => {
      if (open === win) open = undefined
      if (!settled) resolve(undefined)
    })
    void win.loadURL(loginUrl()).catch(() => {})
  })
}
