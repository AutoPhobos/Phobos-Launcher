import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Instance, LoaderKind, LoaderVersionInfo, McVersionInfo, ModFile, PrismInstance } from '../../shared/types.ts'
import { DONE_PHASES } from '../../shared/types.ts'
import { api, attempt, toast, useApp } from './store.ts'
import { Block, Button, Dialog, duration, Field, gb, Icon, IconButton, MemorySlider, NumberInput, Select, size, Switch, TextInput } from './ui.tsx'

const LOADERS: Record<LoaderKind, string> = { vanilla: 'No mods', forge: 'Forge', fabric: 'Fabric', neoforge: 'NeoForge' }
/** What the Phobos client is built and tested against. */
const CLIENT = { mc: '1.12.2', loader: { kind: 'forge' as const, version: '14.23.5.2860' } }

export const describe = (i: Pick<Instance, 'mcVersion' | 'loader'>) =>
  `Minecraft ${i.mcVersion}${i.loader.kind === 'vanilla' ? '' : `, ${LOADERS[i.loader.kind]} ${i.loader.version}`}`

function useLoaderVersions(kind: LoaderKind, mc: string) {
  const [state, set] = useState<{ list: LoaderVersionInfo[]; busy: boolean; error?: string }>({ list: [], busy: false })
  useEffect(() => {
    if (kind === 'vanilla' || !mc) return set({ list: [], busy: false })
    let live = true
    set({ list: [], busy: true })
    api.loaderVersions(kind, mc).then(
      (list) => live && set({ list, busy: false }),
      (e: Error) => live && set({ list: [], busy: false, error: e.message })
    )
    return () => void (live = false)
  }, [kind, mc])
  return state
}

function NewInstance({ close, made }: { close: () => void; made: (id: string) => void }) {
  const [versions, setVersions] = useState<McVersionInfo[]>()
  const [snapshots, setSnapshots] = useState(false)
  const [mc, setMc] = useState(CLIENT.mc)
  const [kind, setKind] = useState<LoaderKind>('forge')
  const [picked, setPicked] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const loaders = useLoaderVersions(kind, mc)
  useEffect(() => void attempt(async () => setVersions(await api.mcVersions())), [])
  const list = useMemo(() => (versions ?? []).filter((v) => v.type === 'release' || (snapshots && v.type === 'snapshot') || v.id === mc), [versions, snapshots, mc])
  const version = loaders.list.some((l) => l.version === picked) ? picked : (loaders.list.find((l) => l.recommended)?.version ?? loaders.list[0]?.version ?? '')
  const ok = !!versions && (kind === 'vanilla' || !!version)
  return (
    <Dialog title="New instance" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ok || busy) return
          setBusy(true)
          void attempt(async () => {
            const loader = { kind, version: kind === 'vanilla' ? '' : version }
            const i = await api.createInstance(name || (kind === 'vanilla' ? mc : `${LOADERS[kind]} ${mc}`), mc, loader)
            made(i.id)
            close()
          }).finally(() => setBusy(false))
        }}
      >
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'vanilla' ? mc : `${LOADERS[kind]} ${mc}`} spellCheck={false} autoFocus />
        </Field>
        <Field label="Minecraft version">
          <Select value={mc} set={setMc} options={list.length ? list.map((v) => ({ value: v.id, label: v.id })) : [{ value: mc, label: mc }]} />
        </Field>
        <Switch label="Show snapshots" on={snapshots} set={setSnapshots} />
        <div className="field">
          <span>Mod loader</span>
          <div className="segments">
            {(Object.keys(LOADERS) as LoaderKind[]).map((k) => (
              <button type="button" key={k} className={k === kind ? 'on' : ''} onClick={() => setKind(k)}>{LOADERS[k]}</button>
            ))}
          </div>
        </div>
        {kind !== 'vanilla' && (
          <Field
            label={`${LOADERS[kind]} version`}
            hint={kind === 'forge' ? <>Forge is paid for by its download page, which launchers skip. <button type="button" className="text-link" onClick={() => void api.openUrl('https://www.patreon.com/LexManos/')}>Support its author</button></> : undefined}
          >
            {loaders.busy ? <span className="placeholder">Looking up versions</span>
              : loaders.list.length ? <Select value={version} set={setPicked} options={loaders.list.map((l) => ({ value: l.version, label: l.recommended ? `${l.version} (recommended)` : l.version }))} />
              : <span className="placeholder">{loaders.error ?? `${LOADERS[kind]} does not exist for ${mc}`}</span>}
          </Field>
        )}
        <footer>
          <Button onClick={close}>Cancel</Button>
          <Button kind="main" submit disabled={!ok || busy}>Create instance</Button>
        </footer>
      </form>
    </Dialog>
  )
}

function PrismDialog({ close, made }: { close: () => void; made: (id: string) => void }) {
  const [list, setList] = useState<PrismInstance[]>()
  const [busy, setBusy] = useState('')
  useEffect(() => void attempt(async () => setList(await api.findPrism(false))), [])
  return (
    <Dialog title="Bring instances over from Prism" close={close}>
      <p className="hint">Mods, settings, worlds and configs are copied. Prism keeps its own files, and you sign in to your accounts here once.</p>
      <ul className="rows">
        {list?.map((p) => (
          <li key={p.path}>
            <div><strong>{p.name}</strong><span>{p.problem ?? describe(p)}</span></div>
            <Button
              disabled={!!p.problem || !!busy}
              onClick={() => {
                setBusy(p.path)
                void attempt(async () => {
                  made((await api.importPrism(p)).id)
                  toast(`Copied ${p.name}`)
                }).finally(() => setBusy(''))
              }}
            >
              {busy === p.path ? 'Copying' : 'Copy here'}
            </Button>
          </li>
        ))}
        {list && !list.length && <li className="empty">No Prism instances in the usual place.</li>}
      </ul>
      <footer>
        <Button icon="folder" onClick={() => void attempt(async () => { const l = await api.findPrism(true); if (l.length) setList(l); else toast('No instances in that folder', true) })}>Choose a folder</Button>
        <Button kind="main" onClick={close}>Done</Button>
      </footer>
    </Dialog>
  )
}

function Mods({ inst }: { inst: Instance }) {
  const [mods, setMods] = useState<ModFile[]>()
  const [over, setOver] = useState(false)
  const load = useCallback(() => void attempt(async () => setMods(await api.mods(inst.id))), [inst.id])
  const links = JSON.stringify(inst.links)
  useEffect(() => {
    load()
    addEventListener('focus', load)
    return () => removeEventListener('focus', load)
  }, [load, links])
  const act = (work: () => Promise<unknown>) => void attempt(work).then(load)
  return (
    <section
      className={`mods${over ? ' over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const paths = [...e.dataTransfer.files].map((f) => window.phobos.pathOf(f)).filter(Boolean)
        if (paths.length) act(async () => { await api.addMods(inst.id, paths); toast(paths.length === 1 ? 'Mod added' : `${paths.length} mods added`) })
      }}
    >
      <header>
        <h3>Mods</h3>
        <Button icon="plus" onClick={() => act(() => api.pickMods(inst.id))}>Add mods</Button>
        <IconButton icon="folder" label="Open mods folder" onClick={() => void attempt(() => api.openFolder('mods', inst.id))} />
      </header>
      {inst.loader.kind === 'vanilla' && <p className="hint">This instance has no mod loader, so Minecraft will ignore these.</p>}
      <ul className="rows">
        {mods?.map((m) => (
          <li key={m.file} className={m.enabled ? '' : 'off'}>
            <button type="button" role="switch" aria-checked={m.enabled} aria-label={`Use ${m.name}`} className="switch" onClick={() => act(() => api.toggleMod(inst.id, m.file, !m.enabled))}><span /></button>
            <div>
              <strong>{m.name}{m.version && <em>{m.version}</em>}</strong>
              <span>{m.linkId ? `Linked to ${inst.links.find((l) => l.id === m.linkId)?.path}` : `${m.file.replace(/\.disabled$/, '')}, ${size(m.size)}`}</span>
            </div>
            <IconButton icon="trash" label={`Delete ${m.name}`} onClick={() => act(async () => {
              if (m.linkId) await api.unlinkBuild(inst.id, m.linkId)
              await api.removeMod(inst.id, m.file)
              toast(`Deleted ${m.name}`)
            })} />
          </li>
        ))}
        {mods && !mods.length && <li className="empty">Drop .jar files here, or link your client’s build below.</li>}
      </ul>
      <div className="link-build">
        <Icon name="link" />
        <div>
          <strong>Link a build</strong>
          <p className="hint">Point at your client’s jar or its <code>build/libs</code> folder. Every launch then uses the newest build, even while other clients are running.</p>
        </div>
        <Button onClick={() => act(() => api.linkBuild(inst.id, 'folder'))}>Link folder</Button>
        <Button onClick={() => act(() => api.linkBuild(inst.id, 'file'))}>Link jar</Button>
      </div>
    </section>
  )
}

function Detail({ inst, picked }: { inst: Instance; picked: (id?: string) => void }) {
  const app = useApp()
  const edit = (p: Parameters<typeof api.updateInstance>[1]) => void attempt(() => api.updateInstance(inst.id, p))
  const [who, setWho] = useState('')
  const [server, setServer] = useState('')
  const account = app.accounts.find((a) => a.id === who) ?? app.accounts[0]
  const live = app.sessions.filter((s) => s.instanceId === inst.id && !DONE_PHASES.includes(s.phase))
  const loaders = useLoaderVersions(inst.loader.kind, inst.mcVersion)
  return (
    <div className="detail">
      <div className="detail-head">
        <Block of={inst} size={76} />
        <TextInput className="title-input" label="Instance name" value={inst.name} commit={(name) => edit({ name })} />
        <p>
          {describe(inst)}
          {inst.playedMs > 60000 && `, played ${duration(inst.playedMs)}`}
          {live.length > 0 && <span className="alive">, {live.length} up now</span>}
        </p>
        <div className="play">
          {account ? (
            <>
              <Select label="Account" value={account.id} set={setWho} options={app.accounts.map((a) => ({ value: a.id, label: a.name }))} />
              <input value={server} onChange={(e) => setServer(e.target.value)} placeholder="Server, or empty for the main menu" aria-label="Server to join" spellCheck={false} />
              <Button kind="main" onClick={() => void attempt(async () => {
                await api.launch([{ accountId: account.id, instanceId: inst.id, server: server.trim(), lite: false, relaunch: false }])
                toast(`Launching ${account.name}`)
              })}>Launch</Button>
            </>
          ) : <p className="hint">Add an account to launch this instance.</p>}
        </div>
      </div>

      <Mods inst={inst} />

      <section>
        <h3>How it runs</h3>
        <div className="grid">
          <Field label="Memory per client"><MemorySlider value={inst.memoryMb} totalMb={app.system.totalMemMb} commit={(memoryMb) => edit({ memoryMb })} /></Field>
          <div className="field">
            <span>Window size</span>
            <div className="pair tight-pair">
              <NumberInput label="Width" value={inst.width} commit={(width) => edit({ width })} unit="wide" />
              <NumberInput label="Height" value={inst.height} commit={(height) => edit({ height })} unit="high" />
            </div>
          </div>
          <Field label="Extra Java arguments"><TextInput mono value={inst.jvmArgs} placeholder="-Dexample=true" commit={(jvmArgs) => edit({ jvmArgs })} /></Field>
          <div className="field">
            <span>Java</span>
            <div className="java">
              <span className={inst.javaPath ? 'mono' : 'placeholder'} title={inst.javaPath}>{inst.javaPath || 'The right version, downloaded for you'}</span>
              {inst.javaPath ? <Button onClick={() => edit({ javaPath: '' })}>Clear</Button> : <Button onClick={() => void attempt(() => api.pickJava(inst.id))}>Choose</Button>}
            </div>
          </div>
          {inst.loader.kind !== 'vanilla' && loaders.list.length > 0 && (
            <Field label={`${LOADERS[inst.loader.kind]} version`}>
              <Select value={inst.loader.version} set={(version) => edit({ loader: { ...inst.loader, version } })} options={[
                ...(loaders.list.some((l) => l.version === inst.loader.version) ? [] : [{ value: inst.loader.version, label: inst.loader.version }]),
                ...loaders.list.map((l) => ({ value: l.version, label: l.recommended ? `${l.version} (recommended)` : l.version }))
              ]} />
            </Field>
          )}
        </div>
      </section>

      <section>
        <h3>When several clients run at once</h3>
        <div className="choices">
          <button type="button" className={inst.settingsMode === 'mirror' ? 'on' : ''} aria-pressed={inst.settingsMode === 'mirror'} onClick={() => edit({ settingsMode: 'mirror' })}>
            <strong>Copy my settings</strong>
            <span>Extra clients start with the options, keybinds and client config of the first one, every time.</span>
          </button>
          <button type="button" className={inst.settingsMode === 'own' ? 'on' : ''} aria-pressed={inst.settingsMode === 'own'} onClick={() => edit({ settingsMode: 'own' })}>
            <strong>Separate settings</strong>
            <span>Every account keeps its own, starting from a copy of yours. Good for bots with another config.</span>
          </button>
        </div>
        {inst.settingsMode === 'own' && app.accounts.length > 0 && (
          <Field label="Account that uses the main game folder">
            <Select value={inst.homeAccountId ?? ''} set={(id) => edit({ homeAccountId: id || undefined })} options={[{ value: '', label: 'Whoever launches first' }, ...app.accounts.map((a) => ({ value: a.id, label: a.name }))]} />
          </Field>
        )}
      </section>

      <div className="detail-actions">
        <Button icon="folder" onClick={() => void attempt(() => api.openFolder('game', inst.id))}>Open game folder</Button>
        <Button icon="copy" onClick={() => void attempt(async () => picked((await api.duplicateInstance(inst.id)).id))}>Duplicate</Button>
        <Button icon="repair" onClick={() => void attempt(() => api.installInstance(inst.id, true))} title="Checks every file against its checksum and installs the loader again">Repair</Button>
        <Button icon="trash" kind="danger" onClick={() => void attempt(async () => (await api.deleteInstance(inst.id)) && picked(undefined))}>Delete</Button>
      </div>
    </div>
  )
}

export function Instances() {
  const app = useApp()
  const [pick, setPick] = useState<string>()
  const [dialog, setDialog] = useState<'new' | 'prism'>()
  const inst = app.instances.find((i) => i.id === pick) ?? app.instances[0]
  const phobos = () => void attempt(async () => {
    const i = await api.createInstance('Phobos', CLIENT.mc, CLIENT.loader)
    setPick(i.id)
    toast('Created. Now link or add your client’s jar.')
  })
  return (
    <main className="sheet page instances">
      <nav aria-label="Instances">
        <ul>
          {app.instances.map((i) => {
            const n = app.sessions.filter((s) => s.instanceId === i.id && !DONE_PHASES.includes(s.phase)).length
            return (
              <li key={i.id}>
                <button type="button" className={i === inst ? 'on' : ''} onClick={() => setPick(i.id)}>
                  <Block of={i} size={36} />
                  <strong>{i.name}</strong>
                  <span>{i.mcVersion}{i.loader.kind !== 'vanilla' && ` ${LOADERS[i.loader.kind]}`}{n > 0 && <em>{n} up</em>}</span>
                </button>
              </li>
            )
          })}
        </ul>
        <Button icon="plus" onClick={() => setDialog('new')}>New instance</Button>
        <Button icon="save" onClick={() => setDialog('prism')}>Import from Prism</Button>
      </nav>
      {inst ? <Detail key={inst.id} inst={inst} picked={setPick} /> : (
        <div className="detail welcome">
          <h2>Nothing installed yet</h2>
          <p>An instance is one Minecraft version with its loader, mods and settings. You can run any number of clients from one.</p>
          <div>
            <Button kind="main" onClick={phobos}>Set up for the Phobos client</Button>
            <Button onClick={() => setDialog('prism')}>Import from Prism</Button>
          </div>
          <p className="hint">Sets up Minecraft {CLIENT.mc} with Forge {CLIENT.loader.version} and its own Java 8, {gb(app.system.totalMemMb >= 24000 ? 3072 : 2048)} per client.</p>
        </div>
      )}
      {dialog === 'new' && <NewInstance close={() => setDialog(undefined)} made={setPick} />}
      {dialog === 'prism' && <PrismDialog close={() => setDialog(undefined)} made={setPick} />}
    </main>
  )
}
