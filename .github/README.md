<p align="center">
  <img src="../data/src/renderer/icon.svg" width="120" alt="EZ Host logo" />
</p>

<h1 align="center">EZ Host</h1>

<p align="center">
  <b>Host Minecraft, Project Zomboid and Rust servers on your own PC, so friends can join from anywhere.</b><br />
  Free. No commands and no monthly server bill.
</p>

<p align="center">
  <a href="https://github.com/Ish-2601/EZ-Host/releases/latest"><img src="https://img.shields.io/badge/Download%20for%20Windows-EZ%20Host%20installer-ff7a1a?style=for-the-badge&logo=windows&logoColor=white" alt="Download EZ Host for Windows" /></a>
</p>

<p align="center">
  <img src="../data/docs/screenshots/server.png" width="860" alt="EZ Host running a Minecraft server" />
</p>

---

## Download and install

1. Open the **[latest release](https://github.com/Ish-2601/EZ-Host/releases/latest)**.
2. Download **`EZ-Host-Setup-<version>.exe`**, the first file in the list.
3. Double-click it and follow the steps. EZ Host gets a desktop shortcut and a Start menu entry.

That's it. Java, mod loaders, the Zomboid and Rust dedicated servers and everything else download by themselves the first time you need them.

> **"Windows protected your PC"?** Windows shows this for any new app that doesn't have a paid code-signing certificate yet, and EZ Host is free and open source, so it doesn't. It doesn't mean something is wrong. Click **More info**, then **Run anyway**.
>
> Want to check the file first? The release lists a SHA-256 checksum for each download. In PowerShell, run `Get-FileHash EZ-Host-Setup-<version>.exe` and compare it with the release page. All of the code is in this repo, and you can build the installer yourself (see [Build from source](#build-from-source)).

The release also has an **`EZ-Host-portable-<version>.zip`**. Unzip it anywhere and run `EZ Host.exe` if you'd rather not install anything.

## Quick start

1. Pick a game in the sidebar: **Minecraft**, **Project Zomboid** or **Rust**.
2. Click **+ New server** and choose what to play:
   - **Minecraft:** a CurseForge, Modrinth App or Prism profile you already play (the server matches your game), any Modrinth modpack, a `.mrpack` file, or plain Minecraft.
   - **Project Zomboid:** a brand-new world with one of the game's presets, a copy of a server you host in-game, and your Steam Workshop collections.
   - **Rust:** a style of play (for example "Two friends": twice the scientists, a fuller island, faster gathering and short nights), a map size, and who is the admin. The first start builds the map, which takes a few minutes. Scientists arrive at the landmarks a few minutes after that.
3. Press **Start server**.
4. Bring your friends in. With [Tailscale](https://tailscale.com) on the server, EZ Host shows a private address that needs no open port. Otherwise:
   **Minecraft and Zomboid:** click **Connect playit.gg** once (free) to get an online address. Send it to your friends and they join from anywhere. **Rust:** click **Copy link** and send it. Your friends open the page, press **Join with Steam**, and they're in (see [Rust and your router](#rust-and-your-router)).

## Supported games

| Game | What you get |
|---|---|
| **Minecraft: Java Edition** | Fabric, Forge, NeoForge, Quilt, Paper and vanilla. Modrinth modpacks, `.mrpack` files and your launcher profiles, with client-only mods left out automatically. Whitelist, OP, player inventories, a live world map with chunk force-loading, world pregeneration, backups and schedules. |
| **Project Zomboid** (Build 42) | A dedicated server installed through Steam (no login needed). World presets, every server option and world rule (including the ones your mods add), Steam Workshop mods and collections, whitelist accounts, an in-game map with players, item and vehicle spawning, skill XP and admin powers. |
| **Rust** | The official dedicated server, installed through Steam (no login needed). A live map of the island with players, bases, vehicles and events. Plugins from [uMod](https://umod.org) with one click, custom maps, presets, gather and craft rates, events, weather and time, every server option. Player inventories, blueprints, healing, teleporting, vehicles and animals on demand, a friends-only list, admins, bans, backups and scheduled new maps. |

## Features

- **One app for every server.** Each game has its own section, with its own servers, settings and tools.
- **Friends join from anywhere.** Minecraft and Zomboid servers get their own online address through [playit.gg](https://playit.gg), without port forwarding. Rust friends get an invite link: a page with one Join button, which also puts them on your friends-only list. They connect straight to your PC, and EZ Host opens the port on your router when the router allows it.
- **One file for your Minecraft friends.** It holds the server's mods, the resource packs and shaders you chose, and the server itself. They open it once in the free [Modrinth App](https://modrinth.com/app) and get an icon that starts Minecraft straight into your server. You can also offer a resource pack to everybody who joins.
- **Everything about a Minecraft world on one tab.** Time, weather, difficulty, healing, messages and 20 rules such as "Keep your items when you die", in plain words and while people play.
- **A good start for every game.** Modpacks, plugins and mods that were started together on a real server, with a first set to install in one click. For Zomboid also Steam collections: pick one, or paste a link.
- **Mods without the headache.** Turn mods on and off and see conflicts and missing requirements. Bad mods are switched off automatically if a server crashes. For Rust, search all uMod plugins, change their settings and choose who may use them, without restarting the server.
- **Players at a glance.** See who's online, where they are on the map, and edit them: give items (type any part of a name), heal, teleport, ban and more.
- **It tells you what's wrong.** Startup progress, plain-language errors, and automatic retries for things like Steam hiccups.
- **Backups and schedules.** Restore points, scheduled restarts with in-game warnings, and an automatic restart when a Zomboid Workshop mod updates.
- **Runs on a home server too.** Put the servers on an old laptop or NAS with Linux and control them from this app (see [Run it on a Linux server](#run-it-on-a-linux-server)).
- **Make it yours.** Choose the HUD, Neon or Classic theme, then pick the accent colour, panel style, background, spacing and status strip.

<p align="center">
  <img src="../data/docs/screenshots/zomboid-map.png" width="49%" alt="Project Zomboid map with players" />
  <img src="../data/docs/screenshots/zomboid-players.png" width="49%" alt="Editing a Project Zomboid player" />
</p>
<p align="center">
  <img src="../data/docs/screenshots/minecraft-friends.png" width="49%" alt="One file for your Minecraft friends, with the steps they follow" />
  <img src="../data/docs/screenshots/minecraft-controls.png" width="49%" alt="Time, weather, difficulty and rules of a Minecraft world" />
</p>
<p align="center">
  <img src="../data/docs/screenshots/rust-map.png" width="49%" alt="Live Rust map with players, places and events" />
  <img src="../data/docs/screenshots/rust-players.png" width="49%" alt="A Rust player's inventory" />
</p>
<p align="center">
  <img src="../data/docs/screenshots/rust-invite.png" width="70%" alt="The page friends see when they open a Rust invite link" />
</p>
<p align="center">
  <img src="../data/docs/screenshots/settings.png" width="60%" alt="Look settings" />
</p>

## Rust and your router

Rust doesn't work through playit.gg. Steam checks that players connect to the same address the server has, so a relay in between gets everyone rejected. Friends therefore connect straight to your PC:

- Many home routers can open the port by themselves (UPnP). EZ Host does that when the server starts and closes it again when it stops.
- If yours can't, the server page shows what to enter in the router: one port number, for UDP (the game) and TCP (the invite page), and your PC's address.
- Some internet providers share one address between many homes (CGNAT). Then nobody can reach your PC from outside, and EZ Host tells you so. You can ask the provider for a public IP address, or play over a free private network such as [ZeroTier](https://www.zerotier.com/).
- Turn off your VPN while you host.

**The invite link** opens a small page that runs on your PC while the server is on. It can't change anything, and it only answers to the exact link. Whoever has the link can join, so send it to friends only. **Friends' setup** can make a new link, which stops the old one, or turn the page off.

**Plugins** need an add-on called [Carbon](https://carbonmod.gg), which EZ Host installs and updates by itself. It also powers the live map, inventories and most player tools. Plugins run on your PC, so only install ones you trust. You can turn it off per server and play plain Rust. Two things Rust doesn't allow: maps can't be uploaded from your PC (friends download a custom map from the same public link the server uses), and flying is only for admins, with the `noclip` command in the game.

**The Rust+ phone app** is off at first, because it needs one more port that is open to the internet (TCP 28082 for the first server). Turn it on under **Settings**, restart the server, and pair in the game. If the app can't get in, the server page says so and has a button to try again. Nothing else in the game depends on it.

**How busy the island is** can be changed on the **Rules** tab: the number of scientists, how full the island is with loot, ore and animals, how fast they come back, vehicles and events.

Plan for about 4.5 to 7 GB of memory for the server, depending on the map, on top of what the game uses. An SSD helps a lot. Rust's big monthly update usually starts a new map, and you and your friends need the same version of the game.

## Run it on a Linux server

The servers can run on another computer, such as an old laptop or a home server without a screen, while you control them from your own PC. Your PC can then be off while friends play.

You need a 64-bit Intel or AMD computer with SSH and Ubuntu, Debian, Fedora, AlmaLinux, Arch or a relative. 4 GB of memory is enough for a small Minecraft server. Rust, Zomboid and modded Minecraft need about 5 GB that is free. It doesn't run on a Raspberry Pi yet, or on systems without systemd, such as Alpine.

1. Copy `ez-host-linux-x64-<version>.tar.gz` to that computer and run there:

   ```bash
   tar -xzf ez-host-linux-x64-<version>.tar.gz
   cd ez-host-linux-x64-<version>
   sudo ./install.sh
   ```

2. In EZ Host on your PC, press **Another computer** and type the address you use for SSH, such as `anna@192.168.1.20`. It uses the SSH key your PC already has, so connecting with `ssh` has to work without a password first.

All three games work the same way as on Windows, and servers that were running start again after the computer restarts. What makes no sense without a screen is left out (opening folders, SFTP, the Windows firewall, the live status page). Rust runs slowly while nobody is online, which takes less than half the processor time, and a server isn't started when it doesn't fit in the memory that is free. If that happens after a restart, its page says so.

**What it opens.** Nothing to the internet, by itself. While a server runs, its game port answers inside your home network, and so does Minecraft's console port, which has a random password. Your router is left alone unless you tick "Open the port on my router automatically". The control page only listens on that computer, and the app reaches it through SSH. To use it from a browser or phone on a private network, set `EZHOST_LISTEN=tailscale` in `/etc/ez-host.conf`, choose a password with `sudo ez-host password`, and restart it with `sudo systemctl restart ez-host`. Don't forward the control page's port (27800) on your router.

**What it can touch.** It runs as its own user `ezhost`, without any administrator rights, and can only write to `/var/lib/ez-host`. Home folders and the drives under `/mnt`, `/media` and `/srv` are hidden from it, so a bad mod or plugin can't read your files. It may use at most 75 % of the memory, and other programs go first when the computer is busy. Like any program, a mod can still use the network.

**How friends join.** Minecraft and Zomboid work through playit.gg, without touching the router. For Rust, forward its UDP port (28015 for the first server) to that computer, or share that computer with your friend in [Tailscale](https://tailscale.com/kb/1084/sharing), which needs no open port. The server page shows the line to paste for both, and the Tailscale rule that lets a friend reach the game and nothing else on that computer. Set that rule before you share it. The invite page is off at first, because it needs the same port for TCP as well.

A friend can help run things: make a co-host account on the **Tools** tab and tick what they may do.

| Command | What it does |
|---|---|
| `ez-host status` | What is running, and how many are online |
| `ez-host start <server>`, `ez-host stop <server>` | Start a server, or save and stop it |
| `ez-host link` | A link that signs you in once, for two minutes |
| `sudo ez-host uninstall` | Remove EZ Host. Worlds and backups stay in `/var/lib/ez-host` |

To update, unpack a newer version and run `sudo ./install.sh` again. Running servers are saved, stopped and started again.

## FAQ

**Is it really free?**
Yes. EZ Host is free and open source. playit.gg's free plan gives Minecraft and Zomboid servers an address, and Rust needs no extra service. Your friends still need to own the game.

**Does my PC need to stay on?**
Yes, unless you put the servers on [another computer](#run-it-on-a-linux-server). Otherwise the server runs on your PC, so friends can play while EZ Host is open and the server is started.

**Where are my servers stored?**
In `%APPDATA%\self-host-mc\data`, or `/var/lib/ez-host` on a Linux server. Uninstalling keeps them. The folder kept the app's old name so nothing was lost when it was renamed to EZ Host.

**How much memory should I give a server?**
EZ Host suggests an amount based on how many mods and players you have. A few mods need about 4 GB; big modpacks or Zomboid with hundreds of mods need 8 to 12 GB.

**My friend can't connect.**
Open the server's **Friends' setup** tab. It shows the exact address and port, the game version and the mods they need. For Minecraft, it can also check their CurseForge or Prism profile against the server.

**Zomboid says playit.gg needs a verified email.**
playit.gg only gives UDP addresses (which Zomboid uses) to accounts with a verified email. Verify it on playit.gg, then press Try again.

## Build from source

You need Node.js 20+ on Windows. Everything lives in the `data` folder.

```bash
cd data
npm install
npm start
```

To build the installer (`data/dist/EZ-Host-Setup-<version>.exe`):

```bash
npm run dist
```

To build the Linux version (`data/dist/ez-host-linux-x64-<version>.tar.gz`), on Linux:

```bash
npm run dist:host
```

`npm run start:host` runs it straight from the source. Set `EZHOST_DATA` to a test folder and `EZHOST_SOCKET` to a file in it first.

The server engine has no Electron dependency, so you can smoke-test it from the command line:

```bash
npm run test:engine
```

`npm test` runs the quick checks. `npm run test:rust` downloads the real Rust server (about 5 GB) and goes through creating, starting, changing, backing up and stopping one. `npm run test:rust-plugins` does the same for plugins, the map and the player tools.

| Folder | What's in it |
|---|---|
| `src/engine/` | The server engine (plain Node): Minecraft installs, Java, mod loaders, processes, RCON, playit.gg, backups |
| `src/games/zomboid/` | Project Zomboid: SteamCMD, server runner, settings, Workshop, map |
| `src/games/rust/` | Rust: server runner, settings, console connection, router and firewall, invite page, map and plugins. `plugin/EZHost.cs` is the small plugin the app talks to inside the game |
| `src/api/` | Everything the screens can ask for, shared by the Windows app and the Linux host |
| `src/host/` | The Linux host: the private page, sign-in, and the `ez-host` command |
| `host/` | Its installer and systemd service |
| `src/main/` | Electron main process, the preload bridge, and the connection to another computer |
| `src/renderer/` | The UI (plain HTML, CSS and JS). The look is described in [DESIGN.md](../data/DESIGN.md) |
| `scripts/` | Smoke tests and the icon renderer |

See [ROADMAP.md](../data/ROADMAP.md) for what comes next.

## Code signing policy

Windows shows a warning for installers without a code-signing certificate. EZ Host is applying for free code signing for open-source projects from [SignPath.io](https://signpath.io), with the certificate provided by the [SignPath Foundation](https://signpath.org). Until that is approved, the installer is unsigned, and every release lists SHA-256 checksums so you can check your download.

- **How releases are built:** the installer is built by the [GitHub Actions workflow](workflows/build.yml) in this repository, straight from the source code here.
- **Who can approve a signing:** only the project owner, [@Ish-2601](https://github.com/Ish-2601).
- **Privacy:** see the [privacy policy](PRIVACY.md). EZ Host sends no data to the maintainer.

## Licence and credits

- EZ Host is released under the [MIT licence](../data/LICENSE).
- The logo and themes are original artwork for this app. The bundled fonts (Rajdhani, Barlow, Share Tech Mono) are under the SIL Open Font License; see `data/src/renderer/fonts/OFL-*.txt`.
- Minecraft servers require you to accept the [Minecraft EULA](https://aka.ms/MinecraftEULA). The app asks before a server's first start.
- EZ Host isn't affiliated with Mojang, Microsoft, The Indie Stone, Facepunch Studios, Valve or playit.gg. Minecraft, Project Zomboid and Rust are trademarks of their owners.
