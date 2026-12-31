# MultiGap

A Roblox account manager and multi-instance launcher for Windows, built with Rust, TypeScript and [Tauri](https://tauri.app/).

MultiGap is a personal, modified version of **[MultiAlt](https://github.com/luanmacea/MultiAlt)** by Luan Silveira (luanmacea) and contributors. It was forked from version 3.3.1 on 31 December 2026. MultiAlt itself began as a fork of [Roblox Account Manager](https://github.com/ic3w0lf22/Roblox-Account-Manager) by ic3w0lf22. MultiGap is not affiliated with or endorsed by either project.

## What is different from MultiAlt

- Its own name, app ID, installer code, data folder (`%LOCALAPPDATA%\MultiGap`) and startup entry, so it installs next to MultiAlt.
- Automatic updates are off: it never checks for, downloads or installs MultiAlt's updates (`UPDATES_ENABLED` in `src-tauri/src/commands/updater.rs`).

Texts about MultiAlt PRO, its keys and store, and the MultiAlt Discord still name MultiAlt, because those belong to the original project.

## Build on Windows

You need [Bun](https://bun.sh/), [Rust](https://rustup.rs/) and the Visual Studio C++ build tools.

```
bun install
bun run tauri build
```

The installer lands in `src-tauri/target/release/bundle/msi/`. To run it while developing: `bun run tauri dev`.

## Getting MultiAlt's changes

```
git remote add upstream https://github.com/luanmacea/MultiAlt.git
git fetch upstream
git merge upstream/main
```

## License

[GPL-3.0](LICENSE), like MultiAlt. If you give the app to someone else, you must also offer them its source code under the same license. Third-party components are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
