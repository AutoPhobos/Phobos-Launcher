import { createHash } from 'node:crypto'
import type { Account, DevicePrompt } from '../shared/types.ts'
import { HttpError, request, withRetry } from './download.ts'
import { KeyedMutex, newId, readJson, sleep, writeAtomic } from './fsx.ts'

/**
 * The public client id of Mojang's own launcher, which open-source launcher libraries such as msmc use too.
 * It works without registering an app with Microsoft. People with an approved Azure app can enter its id in
 * Settings, and sign-in then uses the device code flow instead.
 */
const BUILT_IN_CLIENT = '00000000402b5328'
const REDIRECT = 'https://login.live.com/oauth20_desktop.srf'
const LIVE_TOKEN = 'https://login.live.com/oauth20_token.srf'
const AZURE = 'https://login.microsoftonline.com/consumers/oauth2/v2.0'
const SCOPE = 'XboxLive.signin offline_access'

export const LOGIN_REDIRECT = REDIRECT
export function loginUrl(): string {
  const q = new URLSearchParams({
    client_id: BUILT_IN_CLIENT,
    response_type: 'code',
    redirect_uri: REDIRECT,
    scope: SCOPE,
    prompt: 'select_account'
  })
  return `https://login.live.com/oauth20_authorize.srf?${q}`
}

interface Secret {
  /** Empty for the built-in client. */
  clientId: string
  refreshToken: string
  accessToken: string
  expiresAt: number
  xuid: string
}
interface Stored {
  account: Account
  secret?: string
}
interface Tokens {
  access_token: string
  refresh_token: string
  expires_in: number
}

/** Turns secrets into something safe to keep on disk. Electron supplies the system key store. */
export interface Vault {
  seal(text: string): string | Promise<string>
  open(sealed: string): string | Promise<string>
}

export interface Credentials {
  name: string
  uuid: string
  accessToken: string
  xuid: string
  clientId: string
  userType: string
}

export class LoginExpired extends Error {}

const XSTS: Record<string, string> = {
  '2148916227': 'Xbox Live has banned this account.',
  '2148916233': 'This Microsoft account has no Xbox profile yet. Sign in once at xbox.com, then try again.',
  '2148916235': 'Xbox Live is not available in this account’s country.',
  '2148916236': 'This account needs an age check at xbox.com first.',
  '2148916237': 'This account needs an age check at xbox.com first.',
  '2148916238': 'This is a child account. An adult has to add it to a Microsoft family first.'
}

const form = (body: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
  body: new URLSearchParams(body).toString()
})
const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify(body)
})
const call = <T>(url: string, init?: RequestInit): Promise<T> =>
  withRetry(async () => (await (await request(url, init)).json()) as T, 4)

export function offlineUuid(name: string): string {
  const h = createHash('md5').update(`OfflinePlayer:${name}`).digest()
  h[6] = (h[6]! & 0x0f) | 0x30
  h[8] = (h[8]! & 0x3f) | 0x80
  return h.toString('hex')
}

export class Accounts {
  private list: Stored[] = []
  private lock = new KeyedMutex()

  constructor(
    private file: string,
    private vault: Vault,
    private changed: () => void = () => {}
  ) {}

  async load() {
    this.list = (await readJson<Stored[]>(this.file)) ?? []
  }
  all(): Account[] {
    return this.list.map((s) => s.account)
  }
  get(id: string): Account | undefined {
    return this.list.find((s) => s.account.id === id)?.account
  }
  private async save() {
    await this.lock.run('save', () => writeAtomic(this.file, JSON.stringify(this.list, null, 2)))
    this.changed()
  }

  /** Offline names are for servers without account checks, and for people who own the game. */
  async addOffline(name: string): Promise<Account> {
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Names are 3 to 16 letters, digits or underscores.')
    if (!this.list.some((s) => s.account.kind === 'microsoft'))
      throw new Error('Add a Microsoft account that owns Minecraft first. After that you can add offline names.')
    if (this.list.some((s) => s.account.kind === 'offline' && s.account.name === name))
      throw new Error(`${name} is already in the list.`)
    const account: Account = { id: newId(), kind: 'offline', name, uuid: offlineUuid(name), needsLogin: false, addedAt: Date.now() }
    this.list.push({ account })
    await this.save()
    return account
  }

  async remove(id: string) {
    this.list = this.list.filter((s) => s.account.id !== id)
    await this.save()
  }

  /** Finishes the sign-in window: trades its code for tokens. */
  async redeem(code: string): Promise<Account> {
    const t = await call<Tokens>(
      LIVE_TOKEN,
      form({ client_id: BUILT_IN_CLIENT, code, grant_type: 'authorization_code', redirect_uri: REDIRECT, scope: SCOPE })
    )
    return this.adopt(t, '')
  }

  /** Device code sign-in for people with their own Azure app. */
  async deviceLogin(clientId: string, prompt: (p: DevicePrompt) => void, cancelled: () => boolean): Promise<Account> {
    const d = await call<{ device_code: string; user_code: string; verification_uri: string; interval: number; expires_in: number }>(
      `${AZURE}/devicecode`,
      form({ client_id: clientId, scope: SCOPE })
    )
    prompt({ userCode: d.user_code, url: d.verification_uri })
    let wait = d.interval || 5
    const end = Date.now() + d.expires_in * 1000
    while (Date.now() < end) {
      await sleep(wait * 1000)
      if (cancelled()) throw new Error('Sign-in cancelled.')
      try {
        const res = await request(
          `${AZURE}/token`,
          form({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: d.device_code })
        )
        return await this.adopt((await res.json()) as Tokens, clientId)
      } catch (e) {
        if (!(e instanceof HttpError)) throw e
        if (e.body.includes('authorization_pending')) continue
        if (e.body.includes('slow_down')) wait += 5
        else if (e.body.includes('authorization_declined')) throw new Error('Sign-in was declined.')
        else if (e.body.includes('expired_token')) break
        else throw e
      }
    }
    throw new Error('The code ran out before anyone signed in.')
  }

  private async adopt(t: Tokens, clientId: string): Promise<Account> {
    const { secret, profile } = await this.minecraft(t, clientId)
    const old = this.list.find((s) => s.account.kind === 'microsoft' && s.account.uuid === profile.id)
    const account: Account = {
      id: old?.account.id ?? newId(),
      kind: 'microsoft',
      name: profile.name,
      uuid: profile.id,
      needsLogin: false,
      skin: await fetchSkin(profile),
      addedAt: old?.account.addedAt ?? Date.now()
    }
    const stored: Stored = { account, secret: await this.vault.seal(JSON.stringify(secret)) }
    if (old) this.list[this.list.indexOf(old)] = stored
    else this.list.push(stored)
    await this.save()
    return account
  }

  /** Microsoft token, then Xbox Live, then XSTS, then Minecraft. */
  private async minecraft(t: Tokens, clientId: string) {
    interface Xbox {
      Token: string
      DisplayClaims: { xui: { uhs: string; xid?: string }[] }
    }
    const user = await call<Xbox>(
      'https://user.auth.xboxlive.com/user/authenticate',
      json({
        Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${t.access_token}` },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT'
      })
    )
    let xsts: Xbox
    try {
      xsts = await call<Xbox>(
        'https://xsts.auth.xboxlive.com/xsts/authorize',
        json({
          Properties: { SandboxId: 'RETAIL', UserTokens: [user.Token] },
          RelyingParty: 'rp://api.minecraftservices.com/',
          TokenType: 'JWT'
        })
      )
    } catch (e) {
      const code = e instanceof HttpError ? /"XErr":\s*(\d+)/.exec(e.body)?.[1] : undefined
      throw code && XSTS[code] ? new Error(XSTS[code]) : e
    }
    const claims = xsts.DisplayClaims.xui[0]!
    const mc = await call<{ access_token: string; expires_in: number }>(
      'https://api.minecraftservices.com/authentication/login_with_xbox',
      json({ identityToken: `XBL3.0 x=${claims.uhs};${xsts.Token}` })
    )
    let profile: Profile
    try {
      profile = await call<Profile>('https://api.minecraftservices.com/minecraft/profile', {
        headers: { Authorization: `Bearer ${mc.access_token}` }
      })
    } catch (e) {
      if (e instanceof HttpError && e.status === 404)
        throw new Error('This account has no Minecraft: Java Edition profile. Buy the game or pick a player name first.')
      throw e
    }
    const secret: Secret = {
      clientId,
      refreshToken: t.refresh_token,
      accessToken: mc.access_token,
      expiresAt: Date.now() + mc.expires_in * 1000,
      xuid: claims.xid ?? ''
    }
    return { secret, profile }
  }

  /** Credentials for a launch. Refreshes when less than an hour is left; one refresh at a time per account. */
  credentials(id: string): Promise<Credentials> {
    return this.lock.run(id, async () => {
      const s = this.list.find((x) => x.account.id === id)
      if (!s) throw new Error('That account is no longer in the launcher.')
      const { account } = s
      if (account.kind === 'offline')
        return { name: account.name, uuid: account.uuid, accessToken: '0', xuid: '', clientId: '', userType: 'legacy' }
      let secret: Secret
      try {
        secret = JSON.parse(await this.vault.open(s.secret ?? '')) as Secret
      } catch {
        await this.expire(s)
        throw new LoginExpired(`Sign in to ${account.name} again. The saved login cannot be read on this PC.`)
      }
      if (secret.expiresAt - Date.now() < 60 * 60_000) secret = await this.refresh(s, secret)
      return {
        name: s.account.name,
        uuid: s.account.uuid,
        accessToken: secret.accessToken,
        xuid: secret.xuid,
        clientId: secret.clientId,
        userType: 'msa'
      }
    })
  }

  private async refresh(s: Stored, old: Secret): Promise<Secret> {
    try {
      const t = old.clientId
        ? await call<Tokens>(
            `${AZURE}/token`,
            form({ client_id: old.clientId, refresh_token: old.refreshToken, grant_type: 'refresh_token', scope: SCOPE })
          )
        : await call<Tokens>(
            LIVE_TOKEN,
            form({ client_id: BUILT_IN_CLIENT, refresh_token: old.refreshToken, grant_type: 'refresh_token', redirect_uri: REDIRECT, scope: SCOPE })
          )
      const { secret, profile } = await this.minecraft({ ...t, refresh_token: t.refresh_token || old.refreshToken }, old.clientId)
      s.account = { ...s.account, name: profile.name, needsLogin: false, skin: (await fetchSkin(profile)) ?? s.account.skin }
      s.secret = await this.vault.seal(JSON.stringify(secret))
      await this.save()
      return secret
    } catch (e) {
      if (e instanceof HttpError && /invalid_grant|interaction_required/.test(e.body)) {
        await this.expire(s)
        throw new LoginExpired(`Sign in to ${s.account.name} again. Microsoft ended the saved login.`)
      }
      // Microsoft is unreachable but the token still has time on it.
      if (old.expiresAt - Date.now() > 60_000) return old
      throw e
    }
  }

  private async expire(s: Stored) {
    s.account = { ...s.account, needsLogin: true }
    await this.save()
  }
}

interface Profile {
  id: string
  name: string
  skins?: { state: string; url: string }[]
}

async function fetchSkin(profile: Profile): Promise<string | undefined> {
  const url = profile.skins?.find((s) => s.state === 'ACTIVE')?.url.replace('http://', 'https://')
  if (!url) return undefined
  try {
    const res = await request(url, {}, 8000)
    return `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
  } catch {
    return undefined
  }
}
