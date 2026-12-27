import { request } from './download.ts'
import { readJson, writeAtomic } from './fsx.ts'

const FRESH = 12 * 3600_000

/** A skin as a data URL, from the address Mojang gives for it. */
export async function skinImage(url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined
  try {
    const res = await request(url.replace('http://', 'https://'), {}, 8000)
    return `data:image/png;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
  } catch {
    return undefined
  }
}

/** Looks up what any player looks like, for alts the launcher itself has never signed in. */
export class Players {
  private asked = new Map<string, Promise<string | undefined>>()
  constructor(private file: string) {}

  skin(name: string): Promise<string | undefined> {
    const key = name.toLowerCase()
    let p = this.asked.get(key)
    if (!p) {
      p = this.find(key).catch(() => {
        // Mojang did not answer. The next switch to this player may ask again.
        this.asked.delete(key)
        return undefined
      })
      this.asked.set(key, p)
    }
    return p
  }

  private async find(name: string): Promise<string | undefined> {
    const known = (await readJson<Record<string, { at: number; skin?: string }>>(this.file)) ?? {}
    if (known[name] && Date.now() - known[name].at < FRESH) return known[name].skin
    const json = async (url: string) => (await request(url, {}, 8000)).json()
    const { id } = (await json(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${encodeURIComponent(name)}`)) as { id: string }
    const profile = (await json(`https://sessionserver.mojang.com/session/minecraft/profile/${id}`)) as { properties?: { name: string; value: string }[] }
    const value = profile.properties?.find((x) => x.name === 'textures')?.value
    const url = value && (JSON.parse(Buffer.from(value, 'base64').toString()) as { textures?: { SKIN?: { url: string } } }).textures?.SKIN?.url
    const skin = await skinImage(url)
    const all = { ...(await readJson<typeof known>(this.file)), [name]: { at: Date.now(), skin } }
    await writeAtomic(this.file, JSON.stringify(Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 60))))
    return skin
  }
}
