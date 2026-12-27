import * as path from 'node:path'

/** Where everything lives. Downloads are shared by all instances; everything a running game writes to is not. */
export class Paths {
  constructor(readonly root: string) {}
  get versions() { return path.join(this.root, 'versions') }
  get libraries() { return path.join(this.root, 'libraries') }
  get assets() { return path.join(this.root, 'assets') }
  get java() { return path.join(this.root, 'java') }
  get cache() { return path.join(this.root, 'cache') }
  get instances() { return path.join(this.root, 'instances') }
  get sessions() { return path.join(this.root, 'sessions') }
  get trash() { return path.join(this.root, 'trash') }
  instance(id: string) { return path.join(this.instances, id) }
  /** The mod library. Games never open these files, so jars can be replaced while clients run. */
  mods(id: string) { return path.join(this.instance(id), 'mods') }
  mainDir(id: string) { return path.join(this.instance(id), 'minecraft') }
  clients(id: string) { return path.join(this.instance(id), 'clients') }
  session(id: string) { return path.join(this.sessions, id) }
}
