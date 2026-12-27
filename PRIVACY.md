# Privacy policy

For Phobos Launcher 1.4.0 and newer. Last changed on 27 December 2026.

Phobos Launcher is published by AutoPhobos. Questions about privacy go to simon.mayer@thmr.de.

**In short:** AutoPhobos receives nothing from the launcher. There is no launcher account, no statistics, no ads and no crash reports. Your data stays on your computer, apart from what the services below need to sign you in, download the game and show you skins and servers.

## What is stored on your computer

Everything is in `%APPDATA%\Phobos Launcher`, unless the table says otherwise.

| What | Why | How long |
| --- | --- | --- |
| Your Minecraft accounts: player name, player ID, skin and login tokens. The tokens are encrypted with your Windows account. Your Microsoft password is never stored. | To start games without signing in each time | Until you remove the account in the launcher |
| Offline names | To start games with them | Until you remove them in the launcher |
| Your instances: mods, settings, worlds, screenshots, the game's own logs, and the files your mods write, such as alt lists | To play | Until you delete the instance, which moves it to the recycle bin |
| Up to ten older versions of each alt list, in `alts-backup` | To get an overwritten list back | Until newer ones replace them or you delete the instance |
| The log of each launch. It can contain chat, player names and server addresses. Login tokens the launcher knows are blanked out in what it shows you. | To show you the log and explain crashes | Until the launcher starts again after the game has ended |
| Names and skins of up to 60 players you switched to in a game | To show them in the launcher | Until newer ones replace them |
| The launcher's settings | To remember them | Until you delete the folder |
| Downloaded updates, in `%LOCALAPPDATA%\phobos-launcher-updater` | To install them | Until newer ones replace them |

Uninstalling the launcher leaves these folders in place, so you do not lose worlds. Delete them to remove everything.

## Which servers it talks to

Like every program that goes online, the launcher shows each server your IP address, and usually the name and version of the program and of Windows. Apart from that, it sends only what the table says.

| Who | When | What is sent |
| --- | --- | --- |
| Microsoft and Xbox Live: `login.live.com`, `login.microsoftonline.com`, `user.auth.xboxlive.com`, `xsts.auth.xboxlive.com` | When you sign in, and when a login is renewed before a launch | What you type into Microsoft's sign-in page, and your login tokens |
| Mojang (Microsoft): `api.minecraftservices.com`, `sessionserver.mojang.com`, `textures.minecraft.net` | When you sign in, when a login is renewed, and when you switch to another player in a game | Your login token for your own account, and the name or ID of the player whose skin is looked up |
| Mojang (Microsoft): `piston-meta.mojang.com`, `piston-data.mojang.com`, `libraries.minecraft.net`, `resources.download.minecraft.net` | When you choose, install or repair a version of the game | Which files are needed |
| Forge, NeoForge and Fabric: `files.minecraftforge.net`, `maven.minecraftforge.net`, `maven.neoforged.net`, `maven.fabricmc.net` | When you choose or install a mod loader. Its installer can name further servers for its files. | Which files are needed |
| Eclipse Adoptium: `api.adoptium.net`, which passes the download on to GitHub | When a Java version is missing | Which Java version is needed |
| GitHub: `github.com` and `githubusercontent.com` | When you open the launcher and every three hours while it is open, unless you turn updates off in Settings, and when you click "Check now" | Which version is needed |
| The Minecraft server you are playing on | While you look at that game in the launcher, to show its player count | The server's address |

Sign-in uses the client ID of Mojang's own launcher, unless you enter your own Azure application ID in Settings. The sign-in window forgets its cookies when it closes.

These companies handle the data under their own privacy policies, such as [Microsoft's](https://privacy.microsoft.com/privacystatement) and [GitHub's](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

## Games and mods

The launcher hands the game your player name, player ID and a login token, because the game needs them to join servers. Minecraft and every mod you install run as programs of their own. They can read that token and connect to servers of their own choosing, and this policy does not cover them. Only install mods you trust.

## If you write to AutoPhobos

Your email address and message are used to answer you and for nothing else. Ask at any time to see them or have them deleted. Reports you post on GitHub are public.

## Changes

New versions of this page replace this one. Every earlier version stays visible in the [history](https://github.com/AutoPhobos/Phobos-Launcher/commits/main/PRIVACY.md).
