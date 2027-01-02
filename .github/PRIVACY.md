# Privacy policy

EZ Host does not collect, store or send any personal data to its maintainer. It has no accounts, no analytics and no crash reporting.

The app only contacts other services when you ask it to, and only for what that action needs:

- **Modrinth:** when you search for or install a modpack or plugin.
- **Mojang:** to download Minecraft versions and to look up a Minecraft username when you add a player to a whitelist.
- **mc-heads.net:** to show a player's head picture. This sends that player's name or ID to that service.
- **Mod loader and server downloads:** Fabric, Quilt, NeoForge, Forge and Paper download their server files from their own public servers.
- **Adoptium (Eclipse Temurin):** to download Java when a server needs it.
- **Steam (SteamCMD, the Steam Workshop and Steam's public web pages):** to download the Project Zomboid and Rust servers and Zomboid mods with an anonymous login. EZ Host reads your Steam account names from your own PC only to find your Workshop collections, and doesn't send them anywhere except to Steam's own public Workshop pages. For Rust, it uses them to offer you as the server's admin, and looks up the public Steam name and picture of people on your server or your friends list.
- **Rust servers:** while a Rust server runs, EZ Host asks your router, and then api.ipify.org or checkip.amazonaws.com, for your public IP address so it can make the link and the line your friends use to join. The Rust server itself also contacts Steam and Facepunch (for example to register the server and upload its map for the Rust companion pages). If you turn on the Rust+ phone app, the server also registers with Facepunch's Rust+ service, which then connects to it.
- **The Rust invite page:** your own PC serves it, on your server's port, while the server runs. People with the link see the server's name, map and who is playing. When someone presses Join, EZ Host remembers their IP address for 20 minutes to let that person in, and doesn't send it anywhere.
- **uMod and Carbon (GitHub):** to search for and download Rust plugins, and the add-on that runs them. Plugins are made by other people and can contact services of their own.
- **files.facepunch.com:** to show pictures of Rust items.
- **playit.gg:** if you choose to connect it, to give each server an online address. playit.gg's own privacy policy applies to that service.
- **Another computer of yours:** if you connect to EZ Host on a Linux server, the app talks to that computer only, through SSH or the address you gave. It saves the address and a name for it. Keys and passwords stay with SSH, and EZ Host never sees them.

Your servers, settings and files stay on your PC, in `%APPDATA%\self-host-mc`, or on your Linux server in `/var/lib/ez-host`. Uninstalling EZ Host keeps them. On a Linux server, passwords and sign-ins are stored as hashes.

Questions: open an issue at https://github.com/Ish-2601/EZ-Host/issues.
