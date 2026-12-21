# Aynx features

English · [한국어](features.ko.md)

**Workspace and tiles**
- Binary split-tree tiling (spiral or focused placement), drag-and-drop rearranging, broadcast input to selected tiles of a tab.
- Multiple workspaces and tabs in a main window plus extra windows; tabs and tiles can be torn out into a new window.
- Launcher dock for hosts, projects, databases, launch buttons and notifications; favorites in a bottom dock; command palette (`Ctrl+Shift+P`).
- Session sheet (`Ctrl+Shift+M`) with a map of every tab and tile.
- Start screen widgets (clock, shells, hosts, projects) with an edit mode.
- Local resource monitor: CPU and memory rings in the status bar, a per-tile resource chip, and a resource view with charts.

![The command palette, listing commands with their keys](images/features/command-palette.png)

![The session sheet: every tab drawn as its tile layout](images/features/session-sheet.png)

**Sessions**
- Local shells (PowerShell, cmd, Git Bash, WSL) and SSH, with one default shell plus an on-demand shell menu.
- SSH: connection sharing, single-hop jump host, port forwarding (`-L` / `-R` / `-D`), per-host agent forwarding,
  optional tmux attach, commands after connect, reconnect on startup, connection history.
- Host form that edits `~/.ssh/config` in place, key generation, public-key install, forgetting host keys.

![The host form, which appends a Host block to ~/.ssh/config](images/features/host-form.png)

**Session server and tray**
- Sessions run in a separate `aynx session-server` process. Quitting the GUI, killing it, or a webview crash only detaches the
  window — shells keep running and reattach on the next launch.
- When the last window closes, the app stays in the tray (configurable). The tray menu can reopen a window,
  quit only the GUI, or end every session.
- Sessions that a restored layout did not pick up are kept as **detached sessions** — attach them in a new tab or close them.
- The server exits on its own after 10 minutes with no sessions, no clients and no task plans.

**Terminal**
- Find in this tile (`Ctrl+F`) or across all terminals (`Ctrl+Shift+F`), including command-block search.
- Shell integration (OSC 133 command blocks, OSC 7 current folder) for PowerShell, Git Bash, WSL and remote bash.
- Rich view for command output: JSON tree and table, CSV, aligned tables, Markdown.
- WebGL rendering, ligatures, inline images (sixel / iTerm2), OSC 52 clipboard, OSC 8 links, OSC 9 / 777 notifications.
- Snippets, regex triggers (highlight / link / tooltip), long-command notifications, per-session opt-in logging.

![Command output from a shell tile opened as a table in the block view](images/features/terminal-blocks.png)

**Files, documents and databases**
- File tiles (SFTP and local) with places panel, several views, preview, upload, drag and drop, and editing remote files in a
  local editor. Local file tiles refresh on their own when files change (remote ones refresh on demand).
- Document tiles: Markdown preview (mermaid, table of contents, GFM) with in-app editing (`Ctrl+S`, conflict detection), local and remote.
- Query tiles for PostgreSQL, MySQL / MariaDB and SQLite — direct or through a host's SSH connection. Auto or manual commit,
  and transactions you begin and end yourself. Results as a table or a chart (line / bar / scatter).
  Edit cells in a table's data tab and apply them together, one `UPDATE` per row by primary key.
  Database passwords live only in the vault.

![A file tile beside a document tile rendering Markdown and mermaid](images/features/files-docs.png)

![A query tile on SQLite with its result as a line chart](images/features/query-tile.png)

**Browser tiles**
- AI tiles on this PC can use MCP to list and inspect HTTP and HTTPS pages and local HTML files you opened. They can read screenshots, search page structure, and inspect console errors and failed requests. Long pages show nearby text and headings. AI tiles can click, type, scroll, select options, navigate and open pages in the background. Actions return changes by default, and a cursor labeled with the AI's name shows where it is working. Each CLI handles permission prompts. Aynx blocks its own screens on this PC. Aynx SSH forwards require Read to inspect and Ask or higher to interact.
- Open a web page as a tile beside your agents and shells, from the dock, the command palette or a link.
  Links open in a browser tile by default. Ctrl+Shift+click opens one in your external browser, and Settings › Browser › Open web links switches the default.
- Open several pages in one tile as page tabs (Ctrl+T), reorder them by dragging, and move one out to a tile beside.
- Bookmark pages from the address bar. An empty browser tile lists them, and the address bar suggests them as you type.
- Pages use their own browser profile and cannot reach the app, AI or MCP. Sign-in popups work, and a remote window opens the page in that device's browser.

**Projects and git**
- Local and remote projects with git worktrees (one worktree per branch), change badges, and a branch / commit graph tile.
- Diff tile with line comments that can be handed to an AI tile.
- Project start screen with past agent conversations: resume, branch, or read the transcript.

![The branch graph tile beside a diff tile of uncommitted changes](images/features/git.png)

**AI agents**
- Claude Code and Codex tiles show hook-driven status on local and SSH sessions.
- Chat form is on by default. On the main PC, switch a local or SSH Claude Code or Codex tile (tmux included) between terminal and chat to continue the same conversation. New AI tiles open in terminal form by default.
- Chat tiles also run Claude Code and Codex on SSH hosts. The turn keeps running on the host when the connection drops or the app quits, and the tile picks it up when it reconnects or you open the chat again. Aynx MCP tools work there too.
- Antigravity (`agy`) as a third agent on this PC (experimental): terminal tiles, chat tiles, side chat, past conversations list, and usage/limits view. Not in orchestration or on remote hosts.
- Chat tiles show permission requests and questions as cards. In terminal tiles, answer in the CLI or use a configured messenger bridge for supported permission requests.
- Branch from any finished answer in a Claude Code or Codex chat tile: a new chat tile opens beside it with the conversation up to that answer. The original stays as it is.
- Side chat rooms with AI characters on desktop and in remote windows. Rooms can read open local tiles and linked SSH terminals with host read permission. Each room can inherit the default permission mode or use Ask or Auto. Terminal questions and shared text appear as drafts for you to send.
- Attach files from a file tile to an AI tile; per-agent extra arguments; per-project setup scripts that run before the agent starts.
- Claude Code or Codex typed in a local PowerShell or Git Bash tile gets the same integration as an AI tile (shell integration on).
- Edit global and project agent instruction files (`CLAUDE.md`, `AGENTS.md`) directly, and save reusable templates to apply to other global or project files.
- External MCP servers (stdio / HTTP) scoped app-wide or per project; their secret environment values and headers can stay in the vault.
- Usage view for Claude Code and Codex, from this PC or a connected host.

![Codex and Claude Code tiles side by side, with the side chat open on the right](images/features/ai-agents.png)

**Task plans and approval**
- AI permission is set per host: Off, Read, Ask (runs after your approval), Auto (allow-listed commands run on their own) or YOLO (anything runs on its own). Local tiles only offer Off or Read,
  per tile, and are never execution targets.
- An AI proposes a task plan (command + targets); you approve it in the app, and it runs as a sequential canary rollout with an audit log.
- Approval cards show the AI's summary and declared effect next to the app's own analysis of the raw command;
  if the declared effect is weaker, the card turns red to warn you.
- Auto-approval policy with allow patterns and argument-aware command bundles (pipes are opt-in).
- Database connections get their own AI permission (Off, Schema, Read, Ask, YOLO). The AI reads through
  a separate read-only connection; writes are only drafts that you approve.
- Notifications in the app, in the OS, and optionally to Discord or Slack webhooks or a Telegram, Discord or Slack bot (including "awaiting approval").
- With a Telegram, Discord or Slack bot (Discord and Slack: direct messages) you can also talk back: reply to a notification (on Slack, post in its thread) to send a message to that AI tile, get the full answer in the chat, and allow or deny the agent's permission prompts. Off by default. Set it up in **Settings › Notifications**.

![An approval card: the AI's summary, the app's own analysis of each statement, and the row limit](images/features/approval.png)

**Orchestration**
- A **swarm** splits a job into **tasks** in one repository. Save worker profiles in **Settings › Agents**. Each profile specifies a name, CLI, model and instructions.
- There is no swarm list. The coordinator's row in past conversations carries a mark (running, awaiting approval, paused, ready to merge) until the swarm is merged or cleaned up, and opening it brings the swarm back with its progress pane.
- Start a swarm from a chat tile: type `/swarm <goal>`, optionally with `@worker` mentions. That chat turns into the swarm's coordinator in the same spot, and a swarm progress pane opens beside it.
  The repository is the conversation's folder, and the lineup, verification command and limits carry over from the last swarm in that repository. A terminal AI tile can do the same through **Hand off to a swarm**.
- The **coordinator** assigns workers their own worktrees or a shared worktree. Reviewers read the reported commit and give a verdict. A swarm that uses a shared worktree requires a manual merge.
- The progress pane opens on **Shared board**. Use the header to control the swarm. Select a worker to see its task or use `@` to mention it. Review approvals above the composer or by task in **Tasks · Merge**.
- Workers follow the coordinator chat's permission mode and your own CLI permission rules. Anything outside that waits for your approval card in the progress pane: **Allow once**, **Allow for this swarm** or **Deny**.
- Accepted tasks are squashed onto an integration ref. The verification command runs before acceptance, either after you
  confirm it or inside an auto-run scope you turned on.
- After a swarm ends, **Clean up** opens a window where you pick which work folders to delete, beside a read-only branch graph.
- Only a person can start a swarm, widen its permissions or answer a worker's approval card — no AI or MCP path exists. **Merging into main happens only through a person's Merge button or auto-merge a person turned on for that swarm — no AI or MCP path exists, and nothing is pushed.**
  If the swarm changed AI config files (`.claude/`, `.codex/`, `.mcp.json`, `AGENTS.md` and the like), the Merge dialog warns you and auto-merge stops.

**Remote web client**
- Open the app from another PC or a phone browser inside your Tailscale tailnet. The app listens on `127.0.0.1` only;
  `tailscale serve` exposes it (you start it yourself, or **Connect** in Settings on the main PC does), and the app refuses to open if the port is exposed through Funnel.
- New devices are paired by a person at the main PC, comparing a 6-digit code.
- A phone layout with side chat, and approving task plans remotely (the master password is asked again when one is set).
- The main PC always shows an OS notification and a "remote access" indicator while a remote window is open.

![Settings › Remote access with the one-step Tailscale Connect](images/features/remote-access.png)

**Vault and security**
- Opt-in encrypted vault (one file) for passwords, key passphrases, database passwords and MCP secrets, with an optional master password.
- The lock screen is the vault: locking the screen locks the vault, and the vault also locks when no window is open.
  Idle auto-lock is optional.
- Settings › Security asks you to unlock (or confirm the master password) each time you enter it.

![The lock screen, which is also the vault](images/features/lock-screen.png)

**Appearance**
- Material 3 tonal color roles generated from a color theme or extracted from your wallpaper; light / dark / system mode.
- Glass or flat material for the app chrome; the opacity slider controls how much the wallpaper shows through panels and tiles.
- Wallpapers with dim / blur / tinting, status bar styles (flush, panel, hug), tab styles, configurable tile header chips.
- Theme profiles with quick switching (`Ctrl+Shift+U`).
- Move settings to another PC as one `.zip` (hosts, AI permission, DB connections, projects, theme, shortcuts …) with a preview before import — no vault secrets, tokens or webhook URLs.
- App icon picked from built-in characters (GPT by default, Claude, Gemini, Grok) or your own pictures, cropped to the same rounded shape.
- English and Korean UI.

![Theme settings in light mode, with two saved profiles](images/features/theme-light.png)

![The profile switcher (Ctrl+Shift+U)](images/features/theme-profiles.png)

[Back to README](../README.md)
