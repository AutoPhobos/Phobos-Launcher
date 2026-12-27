# Phobos Launcher

> **NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.**

An unofficial Minecraft launcher built for opening the same game several times, designed for anarchy servers.

![Four games on Phobos: two are running with different alts, one is loading and one waits](docs/play.webp)

## Install

Windows 10 or 11, 64-bit. Download one of these from the [newest release](../../releases/latest):

- `Phobos-Launcher-Setup-…exe` installs for your user, no admin rights needed.
- `Phobos-Launcher-Portable-…exe` runs without installing.

The installed launcher keeps itself up to date: when you open it and there is a new release, it installs that first and opens again by itself. Without a connection it just opens. A release that comes out while it is open goes in the next time you close or open it. Your games keep running. You can turn this off in Settings. The portable one only tells you when there is a new version.

To try changes that are not released yet, sign in to GitHub, open the newest green run under [Actions](../../actions/workflows/build.yml) and download `phobos-launcher-windows` at the bottom of the page.

The files are not signed, so Windows may show a SmartScreen warning the first time.

## Opening several games

Pick an instance and your account, choose how many games you want with − and +, and launch them all with one button. Then switch to your alts inside the games, with your client's alt manager.

Every game is a player standing on Phobos. They are stone while they are off, get their colours back while the game loads, and fall over when it crashes. When you switch to an alt, the figure changes into that player's skin. A click on one shows its log, memory use and settings, and lets you rename it.

- **One at a time.** The next game starts when the last one has finished loading. A fixed delay is available too.
- **No shared folders.** Every game has its own game folder, natives and log, so two games never write to the same file.
- **Alts stay with you.** An alt you add in one game is there in the others from their next launch. If two open games both change their list, the later change wins, and the other version is kept in `alts-backup`.
- **Mods can be swapped while you play.** Running games use copies. A new jar is picked up at the next launch.
- **One failure stays one failure.** If a game crashes, the rest carry on. It can start itself again, up to three times in ten minutes.
- **Games outlive the launcher.** Close or restart it, and it finds the running games again, logs included.
- **Lite games** use fast graphics, a low frame limit, no sound and less memory. Use them for alts you aren't looking at.
- **Windows** can be arranged in a grid, and their titles show the game and who is playing.

The launcher learns about an alt switch from the game's log. It understands lines that end in `Setting user: Name`, `account is now Name` or `logged in as Name`.

## The rest

- Vanilla, Forge, NeoForge and Fabric. The right Java is downloaded for each version.
- Imports instances from Prism, PolyMC and MultiMC. The originals stay as they are.
- One click sets up Minecraft 1.12.2 with Forge 14.23.5.2860 for the Phobos client.
- Linked builds: point an instance at a jar or a build folder, and it uses the newest one at every launch.
- Live log with search and filters, and a plain explanation of common crashes.
- Memory and CPU use per game, and server ping.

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
| `instances/<id>/clients/Game 2`, … | Folders of the extra games |
| `instances/<id>/alts-backup` | Older versions of your alt lists |
| `sessions/<id>` | Log of one launch |

## Releasing

1. Raise `version` in `package.json` and push it to `main`.
2. [Make a release](../../releases/new) with a new tag of the same number, such as `v1.2.0`.

The build adds the files a few minutes later. As soon as `latest.yml` is there, installed launchers pick the version up.

## Building

Needs Node 22 or newer. The tests also need a JDK.

```bash
npm ci
npm run dev        # run it
npm test           # core tests, with real processes
npm run dist:win   # Windows installer and portable exe
```

`src/core` does the launching and knows nothing about Electron, `src/main` is the desktop shell, and `src/renderer` is the interface. `test/real/run.ts` launches real Minecraft clients. CI runs it with three games on Windows for every push.

`tools/mars.py` drew the picture of Mars from public domain data: Viking colours and Mars Global Surveyor heights, NASA/JPL/USGS.

## Publisher and contact

Phobos Launcher is made and published by AutoPhobos, who is responsible for it. Mojang and Microsoft are not. Questions, problems and privacy requests: [simon.mayer@thmr.de](mailto:simon.mayer@thmr.de). You can also report a bug in the [issues](../../issues), which are public.

You need your own copy of Minecraft: Java Edition. The launcher downloads the game from Mojang's servers and does not contain any of it. Minecraft is a trademark of Microsoft.

## Privacy

AutoPhobos receives nothing from the launcher. The [privacy policy](PRIVACY.md) lists what it stores on your computer and which servers it talks to.

## License

Copyright © 2026 AutoPhobos. Phobos Launcher is free software under the [GNU General Public License, version 3](LICENSE). You may use, change and share it. If you share it or your own version of it, the source code has to be available under the same license. It comes without any warranty.

The packages, fonts and images of others in it keep their own licenses. They come with the launcher, under Settings, "Licenses".
