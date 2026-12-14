# Getting started

[한국어](getting-started.ko.md)

This guide walks through a first session with Aynx: install it, open an AI agent, arrange tiles, add an SSH host and find your way around. Each step links to a detailed guide when you want more.

The screenshots use light mode with colors extracted from a wallpaper, and the terminal kept on the dark palette of the same colors. Your colors follow the wallpaper and theme you pick.

## 1. Install

1. Download the installer from the [latest release](https://github.com/lzyxion/aynx/releases/latest).
   - `Aynx_<version>_x64-setup.exe` installs for the current user and needs no admin rights.
   - `Aynx_<version>_x64_en-US.msi` installs for all users.
2. The installers are unsigned, so Windows SmartScreen may warn on first run. Choose **More info → Run anyway**.
3. To use AI tiles, install **Claude Code** or **Codex** natively on Windows (not inside WSL). Aynx finds them on its own. If neither is installed, the launcher dock shows an install entry that takes you to the setup links.

## 2. The first screen

![The start screen](../images/getting-started/start.png)

A new tab opens on the **start screen**:

- **Recent hosts** lists the SSH hosts you have connected to.
- **Projects** lists the folders you added as projects.
- **Shells** lists the shells found on this PC. Press `Enter` or click one to open it.

The thin bar on the left is the **status bar**. Its rings show this PC's CPU and memory use and your AI usage limits; hover one for details or click it to open the full view. The bell at the bottom holds alerts.

## 3. Find the hidden docks

At first the window looks almost empty. That's because Aynx keeps its menus in three **docks** that stay hidden until you call them. Move the mouse to an edge of the window and hold it there for a moment, or use the shortcut.

![Where the hidden docks open](../images/getting-started/hidden-docks.png)

| Dock | Mouse | Keys | What's in it |
|---|---|---|---|
| **Launcher dock** | Hover the **left edge** | `Ctrl+Shift+H` · `J` · `K` | Launch buttons, alerts, projects, hosts, databases |
| **Side chat** | Hover the **right edge** | `Ctrl+Shift+[` | A chat with an AI agent beside your work |
| **Bottom dock** | Hover the **bottom center** | none | Your favorites and launch buttons |

- Press `Esc` or click outside to close a dock.
- Pin the bottom dock with its pin button to keep it on screen.
- To put the launcher on the right and the chat on the left, go to Settings › Theme › Dock layout.
- If you forget a shortcut, `Ctrl+Shift+P` opens the command palette, which lists every command with its keys.

The **launcher dock** is where most things start:

![The launcher dock](../images/getting-started/launcher-dock.png)

The top rows are launch buttons: your default shell, Claude Code, Codex, the file browser and the side chat. Below them are the **Alerts**, **Projects**, **Hosts** and **DB** sections. `Ctrl+Shift+H`, `J` and `K` open the dock straight on Projects, Hosts and DB.

## 4. Open an AI agent

Press `Ctrl+Shift+A`, pick **Claude Code** or **Codex**, and press `Enter`. You can also use the agent buttons in the launcher dock.

![A Claude Code tile](../images/getting-started/ai-tile.png)

A terminal AI tile runs the agent's own terminal UI inside Aynx, so you use it exactly as you would in a terminal. The tile header shows:

- the **folder** the agent works in (set the default in Settings › AI agents),
- the **CPU and memory** the tile's processes use,
- the tile menu, zoom and close on the right.

On the main PC, the header of a local or SSH Claude Code or Codex tile also has a button to resume the same conversation in a chat tile. You can switch back when the agent is idle. A chat tile on an SSH host keeps its turn running on the host when the connection drops or you close the tile (see [Remote chat tiles](projects.md#remote-chat-tile)). Chat tiles show permission and question cards. In a terminal tile, you answer in the CLI.

The tab icon and the status bar show when an agent is working, waiting for your permission, or done, so you can leave it and come back.

## 5. Arrange tiles

Tiles split the screen like a tiling window manager (Hyprland's dwindle layout).

![Two AI tiles and a shell](../images/getting-started/tiles.png)

| Action | Keys |
|---|---|
| New shell tile | `Ctrl+Shift+N` |
| New browser tile | `Ctrl+Shift+S` |
| Split (duplicate the focused tile) | `Ctrl+Shift+D` |
| Move focus | `Alt+Arrow` |
| Move the tile | `Alt+Shift+Arrow` |
| Resize | `Ctrl+Alt+Arrow` |
| Zoom one tile to full size and back | `Ctrl+Shift+Z` |
| Close the tile | `Ctrl+Shift+Q` |
| New tab | `Ctrl+Shift+T` |

Press `Ctrl+Shift+/` (or `?` outside a terminal) for the full shortcut list. See also the [Shortcuts guide](shortcuts.md).

## 6. Add an SSH host

Open the launcher dock on its Hosts section (hover the left edge, or `Ctrl+Shift+J`) and press **+**.

![The host form](../images/getting-started/host-form.png)

Fill in an alias, the address and the user. Aynx appends a new `Host` block to the end of your `~/.ssh/config` and changes nothing else. Hosts already in that file show up in the list without any setup.

The **AI access** tab sets what AI agents may do on this host:

![AI access for a host](../images/getting-started/host-ai-access.png)

| Level | What the AI can do |
|---|---|
| **Off** | Nothing. The host's sessions are not even listed. |
| **Read** | Read commands and their output. |
| **Ask** | Propose commands as task plans. They run only after you approve them. |
| **Auto** | Also run commands that match your auto-approval rules without asking. |
| **YOLO** | Run whatever it proposes without a person. |

Start with **Read** or **Ask**. Connect by selecting the host and pressing `Enter`, or `Ctrl+Enter` to open it in a new tab. Details: [Hosts guide](hosts.md).

## 7. Side chat

Hover the right edge of the window or press `Ctrl+Shift+[` to open the side chat.

![The side chat](../images/getting-started/side-chat.png)

Ask a quick question without leaving your work. The chips under the message box choose the agent, the effort level and the **linked sessions**: link one or more terminals (up to 8) and the AI can read those sessions for context.

The **Manual** · **Auto** chip next to the model sets how the chat asks for permission. **Manual** asks with a card (**Allow once**, **Allow in this chat** or **Deny**); **Auto** lets the app answer file changes, commands and MCP tool calls for you. New chats start in the mode you picked last.

**Antigravity** can be picked as the side chat's agent too. The chip and cards work the same, but Antigravity has no tool limits set at launch, so **Auto** allows every shell command, file change and picked MCP tool in that chat without asking. Depending on its version, Antigravity itself may not ask about file changes in folders it trusts, even in **Manual**.

The side chat shares the chat tile's gauges: the ring next to **+** shows how full the context is (click it for the numbers, **Compact now**, and an **MCP** line that shows the state of each MCP server), a model you have not picked shows the CLI's real model name dimmed, and Codex chats pick a **Speed** in the model menu.

## 8. Session sheet

Press `Ctrl+Shift+M` to see every tab and tile at a glance.

![The session sheet](../images/getting-started/session-sheet.png)

Each card is a tab drawn as its tile layout, with each agent's state. Click a tile to jump to it, or drag it onto another tab to move it there. Details: [Sessions and task plans](dashboard.md).

## 9. Make it yours

Open Settings with `Ctrl+,`. The **Theme** page sets the wallpaper, light or dark mode and colors.

![Theme settings](../images/getting-started/settings-theme.png)

1. **Choose image…** sets a wallpaper.
2. **Extract from wallpaper** builds the whole color scheme from it: window colors, accents and the terminal palette.
3. To let the wallpaper show through your tiles, lower **Terminal opacity** further down the same page (the shot below uses about 70%).
4. Press **Save**.

![Tiles over a wallpaper](../images/getting-started/wallpaper-tiles.png)

**Save current look** stores the wallpaper, colors and terminal palette as a **profile**. Switch profiles from the Theme page or with `Ctrl+Shift+U`.

Every item on the settings screen is explained in the [Settings guide](settings.md).

## Where to go next

- [Projects and worktrees](projects.md)
- [Files and documents](files.md)
- [Query tile](query-tile.md) for databases
- [Orchestration](orchestration.md): split a larger job across several agents
- [Remote access](remote-web.md): open Aynx from your phone over Tailscale
- [Messenger](messenger.md): get notifications and talk to AI tiles from Discord, Slack or Telegram
- [All features](../features.md) · [Security notes](../security.md)
