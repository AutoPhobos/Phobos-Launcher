# Phobos Launcher

A Minecraft launcher built for running several clients at once, designed for anarchy servers.

![Four accounts on Phobos: one is running, one is loading, one waits and one sits out](docs/crew.webp)

## Install

Windows 10 or 11, 64-bit. Download one of these from the [newest release](../../releases/latest):

- `Phobos-Launcher-Setup-…exe` installs for your user, no admin rights needed.
- `Phobos-Launcher-Portable-…exe` runs without installing.

To try changes that are not released yet, sign in to GitHub, open the newest green run under [Actions](../../actions/workflows/build.yml) and download `phobos-launcher-windows` at the bottom of the page.

The files are not signed, so Windows may show a SmartScreen warning the first time.

## Launching a crew

A crew is a list of clients: an account, an instance and, if you like, a server to join. Everyone in it stands on Phobos in their own skin. They are stone while they are off, get their colours back while the game loads, and fall over when it crashes. One button launches them all, and a click on someone shows their log, memory use and settings.

- **One client at a time.** The next one starts when the last one has finished loading. A fixed delay is available too.
- **No shared folders.** Every extra client gets its own game folder, natives and log, so two games never write to the same file.
- **Mods can be swapped while you play.** Running games use copies. A new jar is picked up at the next launch.
- **One failure stays one failure.** If a client crashes or can't log in, the rest carry on. A client can start itself again after a crash, up to three times in ten minutes.
- **Games outlive the launcher.** Close or restart it, and it finds the running clients again, logs included.
- **Lite clients** use fast graphics, a low frame limit, no sound and less memory. Use them for accounts you aren't looking at.
- **Windows** can be arranged in a grid and titled with the account name.

## The rest

- Vanilla, Forge, NeoForge and Fabric. The right Java is downloaded for each version.
- Imports instances from Prism, PolyMC and MultiMC. The originals stay as they are.
- One click sets up Minecraft 1.12.2 with Forge 14.23.5.2860 for the Phobos client.
- Linked builds: point an instance at a jar or a build folder, and it uses the newest one at every launch.
- Live log with search and filters, and a plain explanation of common crashes.
- Memory and CPU use per client, and server ping.

## Accounts

Sign in with Microsoft in a window that forgets everything when it closes. Login tokens are encrypted with your Windows account and stay on your computer.

By default, sign-in uses the client ID of Mojang's own launcher, as several other launchers do. You can enter your own Azure application ID in Settings instead. Microsoft has to approve new applications before they can use Minecraft accounts.

Offline names, for your own test servers, unlock once a Microsoft account has been added.

## Where things are

Everything is in `%APPDATA%\Phobos Launcher`:

| Folder | What it holds |
| --- | --- |
| `instances/<id>/mods` | The mods you manage in the launcher |
| `instances/<id>/minecraft` | Main game folder: settings, configs, screenshots |
| `instances/<id>/clients/<account>` | Game folders of extra clients |
| `sessions/<id>` | Log of one launch |

## Building

Needs Node 22 or newer. The tests also need a JDK.

```bash
npm ci
npm run dev        # run it
npm test           # core tests, with real processes
npm run dist:win   # Windows installer and portable exe
```

`src/core` does the launching and knows nothing about Electron, `src/main` is the desktop shell, and `src/renderer` is the interface. `test/real/run.ts` launches real Minecraft clients. CI runs it with three clients on Windows for every push.

`tools/mars.py` drew the picture of Mars from public domain data: Viking colours and Mars Global Surveyor heights, NASA/JPL/USGS.
