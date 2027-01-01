# MultiGap

A Roblox account manager and multi-instance launcher for Windows, built with Rust, TypeScript and [Tauri](https://tauri.app/).

MultiGap is a personal, modified version of **[MultiAlt](https://github.com/luanmacea/MultiAlt)** by Luan Silveira (luanmacea) and contributors. It was forked from version 3.3.1 on 31 December 2026. MultiAlt itself began as a fork of [Roblox Account Manager](https://github.com/ic3w0lf22/Roblox-Account-Manager) by ic3w0lf22. MultiGap is not affiliated with or endorsed by either project.

## Download

**[Download MultiGap for Windows](https://github.com/TomiFrankie/MultiGap/releases/latest/download/MultiGap-Setup.msi)**, open the file, and MultiGap installs. Nothing else is needed: no VS Code, no building.

Windows may warn about an unknown publisher, because the installer has no paid certificate. Click **More info**, then **Run anyway**.

To update later, click the arrow icon in MultiGap's title bar, or use **Settings › Updates › Update now**. Older versions are on the [releases page](https://github.com/TomiFrankie/MultiGap/releases).

## What is different from MultiAlt

- Its own name, app ID, installer code, data folder (`%LOCALAPPDATA%\MultiGap`) and startup entry, so it installs next to MultiAlt.
- Updates come from this repository only: it never checks for, downloads or installs MultiAlt's updates.
- The MultiAlt PRO pages, locked options, Discord links and news banner are removed.
- A Steal An Anime Pack tab: one button puts your accounts in the game in teams of up to 3, each team in one server. A second button also takes each team into a dungeon (needs Python 3.8 or newer).

## Build on Windows

You need [Bun](https://bun.sh/), [Rust](https://rustup.rs/) and the Visual Studio C++ build tools.

```
bun install
bun run tauri build
```

The installer lands in `src-tauri/target/release/bundle/msi/`. To run it while developing: `bun run tauri dev`.

## Release a new version

1. Raise the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and write `release-notes/v<version>.md`.
2. Commit and push to `main`.
3. Run `bun run release`. It builds and signs the installer and publishes it on GitHub, where the update button finds it.

It needs the [GitHub CLI](https://cli.github.com/), signed in, and the private signing key in `~/.tauri/multigap.key` with its password in `~/.tauri/multigap.key.password`.

## Getting MultiAlt's changes

```
git remote add upstream https://github.com/luanmacea/MultiAlt.git
git fetch upstream
git merge upstream/main
```

## License

[GPL-3.0](LICENSE), like MultiAlt. If you give the app to someone else, you must also offer them its source code under the same license. Third-party components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
