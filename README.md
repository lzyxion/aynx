<p align="center">
  <img src="static/logo.png" alt="Aynx" width="160">
</p>

<h1 align="center">Aynx</h1>

<p align="center">
  <b>A Hyprland-style workspace for AI coding agents.</b><br>
  Tile agents, shells, SSH, files, databases and web pages side by side.
</p>

<p align="center">
  English · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <sub>Design inspired by <a href="https://github.com/end-4/dots-hyprland">end-4/dots-hyprland</a>.</sub>
</p>

## Features

- **Hyprland-style tiling** — Binary split tiles with gaps and rounded corners, controlled by keyboard or mouse.
- **Wallpaper-driven theming** — Material 3 colors extracted from your wallpaper, glass or flat panels, and swappable theme profiles.
- **Side chat** — Ask AI beside your work with a linked terminal session for context.
- **Session sheet** — View every tab and tile at a glance; click to jump or drag to rearrange.
- **AI proposes, you approve** — Run Claude Code and Codex in tiles. Set per-host SSH and DB scopes for auto-approval; everything else waits for you.
- **Orchestration** — A producer AI splits an *album* into *tracks*, artists work in separate git worktrees, a reviewer checks the output, and you merge into `main`.
- **Remote access** — Connect from a phone or another PC over Tailscale to message your PC's tiles and receive notifications.

[See all features](docs/features.md)

## Getting started

Menus live in three hidden docks along the window edges (hover to open):

- **Left edge**: launcher dock — shells, Claude Code, Codex, hosts, projects, databases (`Ctrl+Shift+H`)
- **Right edge**: side chat (`Ctrl+Shift+[`)
- **Bottom center**: favorites
- **Shortcuts**: `Ctrl+Shift+A` opens an AI agent; `Ctrl+Shift+P` lists all commands.

<p align="center">
  <img src="docs/images/hidden-docks.png" width="640" alt="Where the hidden docks open">
</p>

## Status

- Personal project under active development; expect breaking changes.
- **Windows 11** only (WebView2), with **unsigned** installers. Linux and macOS are undecided.
- Supports **Claude Code**, **Codex**, and **Antigravity** (`agy`, experimental, local PC only).
- Local agents require native Windows installs; WSL is supported only as a plain shell tile.

## AI agents and your account

- Runs your installed official `claude`, `codex`, and `agy` CLIs unmodified, configured only via documented flags, hooks, and MCP settings.
- Never reads, stores, or forwards CLI credentials, and sends no model requests of its own.
- Terminal and AI tiles run agents interactively; side chat and orchestration run them non-interactively (`claude -p`, `codex exec` / `app-server`), billed to your own plan or API key. Antigravity tiles and side chat use `agy acp` (not used in orchestration).
- Usage is subject to each provider's terms: [Anthropic](https://code.claude.com/docs/en/legal-and-compliance), [OpenAI](https://openai.com/policies/terms-of-use/), and [Google](https://antigravity.google/terms). Aynx is not affiliated with or endorsed by them.

## Download

Download from the [latest release](https://github.com/lzyxion/aynx/releases/latest):

- `Aynx_<version>_x64-setup.exe` — current user installer
- `Aynx_<version>_x64_en-US.msi` — all users installer
- `Aynx_<version>_android.apk` — Android remote app (Android 10+, sideload)

Installers are unsigned; if Windows SmartScreen warns, choose **More info → Run anyway**.

## Build from source

Requires Node.js, npm, stable Rust ([Tauri prerequisites](https://tauri.app/start/prerequisites/)), and WebView2 Runtime (preinstalled on Windows 11).

```sh
npm ci
npm run tauri dev     # debug build (isolated from installed copy)
npm run tauri build   # installers in src-tauri/target/release/bundle/{nsis,msi}/
```

## Documentation

[All features](docs/features.md) · [Security](docs/security.md) · [Vulnerability reporting](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE)
