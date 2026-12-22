# Changelog

All notable changes to Aynx are listed here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Each version's section is used as-is when that version is released:

- Text **before** `### What's new` appears only on the GitHub release page (for example, "uninstall the old version first").
- The `### What's new` list appears on the release page **and** in the in-app update card.

Write the next version's section before tagging it — the release workflow stops if the tagged version has no section here.

## [Unreleased]

## [0.1.28] - 2026-12-22

If you install this version by hand, save your work and choose **End all sessions** from the tray once after installation to restart the session server.

### What's new

- **Swarm limits** — Raise worker, review and time limits in **Swarm permissions** while a swarm is running or after it stops at a limit, then resume it. Coordination time can go up to 480 minutes.
- **Swarms from remote windows** — Send `/swarm` from a remote window in a chat tile that runs on your main PC. Your main PC keeps its current tab and focus.
- **Next swarm** — A Codex chat that finished one swarm can start another. It no longer fails with a missing folder error.
- **Antigravity reviewers** — Swarm reviewers now support Antigravity 1.6.2 and later 1.6 versions. Workers, coordinators and chat tiles still need 1.5.21 or a later 1.5 version.
- **Deleting worktrees, branches and swarms** — The dialog closes right away and deletion continues in the background, so you can keep working.
- **Browser tiles on your phone** — Swipe sideways to move to the next tile. Pinch to zoom in when you want to pan the page sideways.
- **Fixes** — The area around a page no longer turns transparent while AI controls a browser tile.

## [0.1.27] - 2026-12-22

If you install this version by hand, save your work and choose **End all sessions** from the tray once after installation to restart the session server.

### What's new

- **Starting a swarm** — The chat stays on screen while a chat tile becomes a swarm and when it changes back, instead of going blank and reloading.
- **Remote projects** — Choose **Connect and read** on a project's start screen to connect to its host and load past conversations.
- **Worktrees on your phone** — Browse shows which worktrees are open and what AI is doing in each. The tile picker and top bar show the branch.
- **Execution plans** — Loops, variables and command substitutions are now read for what they do instead of always needing review. Commands Aynx cannot determine are still marked for review.
- **Talk rooms** — Images on this PC that an AI links by full path now appear in the conversation.
- **Tab names** — Tabs outside a project are named after their first tile and update when you move or close tiles. Names you set yourself stay.
- **Database tables** — Sorting and refreshing keep your horizontal scroll position.
- **Codex workers** — Swarms now support Codex 0.179 as well as 0.177.
- **Fixes** — The master password card in Settings is back to its full width.

## [0.1.26] - 2026-12-21

If you install this version by hand, save your work and choose **End all sessions** from the tray once after installation to restart the session server.

### What's new

- **Start screen** — Search for commands and projects or launch an AI agent, a terminal or a folder from the new Launcher widget. Choose which actions to show and in what order. The Launcher replaces the Projects, Recent hosts and Shells widgets.
- **Dock indicators** — Thin markers show where to find the left, right and favorites docks. Hide each marker independently in Settings. Moving the pointer to the edge still opens the dock.
- **Notifications** — The close button stays in the same place for single and grouped alerts. Select the count beside it to expand the group.
- **Browser tiles** — AI works in a fixed 1280 × 800 view. Watch the page in the tile and take control when you need to. An animated border shows when AI is in control.
- **Remote browsing** — Tabs follow the order on your main PC. Use its bookmarks, start with a blank tab or open a link in your device’s own browser.
- **Usage charts** — Select one provider to compare daily usage by model. Select a model in the legend to focus on it.
- **Swarm cleanup** — Merging or discarding a swarm clears its Git recovery records. Deleting a conversation also removes its finished swarms and their worker conversations.

## [0.1.25] - 2026-12-20

If you install this version by hand, save your work and choose **End all sessions** from the tray once after installation to restart the session server. Open a new AI tile to use the updated browser tools.

### What's new

- **Remote browser tiles** let you see the browser running on your main PC from a paired device over Tailscale. Turn on **Share browser screens** in **Settings › Remote access**. Sharing includes signed-in pages. Control and sharing hidden pages are separate options, all off by default.
- **Take over an AI task** to complete a step yourself, then choose **Return control to AI**. The same active task can continue on the tab you hand back, even if you closed the original tab. Aynx discards pending clicks and keystrokes and asks the AI to check the current page first.
- **Smoother streaming** with optional WebRTC video, adaptive quality and automatic fallback to JPEG frames. Your viewing preferences and sharing settings survive restarts.
- **Remote controls** support switching tabs, navigating, dragging, typing and pasting. The keyboard opens over the page so the view stays the same size. For local development, **Local server view** still opens the site in your device's own browser.

## [0.1.24] - 2026-12-19

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed for browser tiles, talk rooms and automatic compaction.

### What's new

- **AI can use browser tiles**: AI tiles on this PC can read a browser tile's page, click, type, scroll and open addresses, and a labeled cursor shows where they act. Approval follows each CLI's own MCP permissions. Password values are never sent, and Aynx's own pages stay off limits.
- **Talk rooms**: **Start new conversation** in the room's **⋯** menu begins fresh while keeping the room and its earlier messages. Characters keep their conversation across restarts and setting changes, and `@all` gets answers from everyone at the same time.
- **Automatic compaction point**: drag the flag on the gauge above a chat tile's input to choose when Claude Code or Codex compacts the conversation.
- **Past conversations follow your choice**: opening or branching a past conversation now uses the form set in **Settings › AI** (terminal or chat), and **Alt+Enter** opens the other one. Branches of SSH conversations still open in a terminal.
- **tmux window**: tmux sessions now open in one window where you can switch, open in a new tile, end or create them.
- **Dock alerts**: each alert shows where it came from, the time and a count on one line, and groups expand in place.
- **Simpler start screen**: new setups start with only the clock. Add the other widgets from **Edit layout**; a saved layout stays as it is.
- **Fixes**: chat tiles reopen normally after an app update, finished swarm folders are cleaned up reliably, and tile header buttons no longer push the title aside.

## [0.1.23] - 2026-12-19

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed for branching and turn usage in chat tiles.

### What's new

- **Branch from any answer**: **Branch from here** under an answer opens a new chat tile that continues from that point and keeps the original. Reopened conversations keep their own model and effort, and **Show older conversations** reaches further back.
- **One port forwarding window**: clicking the **forward** chip opens a single window where you can open, stop and add forwards. It stays open after you add one.
- **Pinned bottom dock**: tiles and side docks now end above a pinned dock instead of sitting under it. Favorites have no count limit, and **Edit favorites** (right-click or long-press) removes them with an undo.
- **MCP connections**: choose which agents and side chats use each external MCP server with icons, and turn the Aynx session server on or off for AI tiles. Chat tiles also send less MCP text to the model.
- **Turn details**: chat tiles show the last turn's input, cache and output tokens, and the total time of a turn when you hover over its answer.
- **Side chat**: `@mentions` appear as chips, suggestions show avatars, and times appear only where there is a gap or a new day.
- **Polish**: launcher dock rows group their setting marks into one pill and name the AI permission (**Read**, **Ask**, **Auto**, **YOLO**), and the terminal and chat switch moved to the tile's **⋯** menu.

## [0.1.22] - 2026-12-17

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed for file and image attachments in talk rooms and swarm coordinators.

### What's new

- **Faster phone connections**: the remote gateway now compresses the app bundle (about 6.7 MB to 1.7 MB) and prepares it as soon as remote access starts, so the Android app can cache it and reopens in about half the time. Startup reads run in parallel, and a dead connection is noticed in 2.5 seconds instead of 6 after you return to the app.
- **AI CLI calls as sub-agents**: `codex exec` and `claude -p` run from a shell now appear as sub-agents with their CLI logo, description and model, and count as working in tab marks, phone counts and messenger notices.
- **Clearer chat progress**: the line at the end of a running turn now says what the AI is doing (thinking, writing, searching, running a sub-agent, waiting for approval, compacting, retrying), and web search rows show the query and the result sites.
- **Talk rooms**: room settings moved to a ⚙ button at the top, tapping the room title folds the header away, and talk rooms and swarm coordinators accept file and image attachments. Automatic tile summaries no longer send duplicate completion notices.
- **Swarm usage and MCP**: swarms show new input, cache, output and tool usage per role and worker, and you can choose which external MCP servers swarm workers may use.
- **Phone**: swiping past the last tile moves to the next tab, the keyboard opens only when you tap a text field, and new AI tiles from the open sheet follow your **Settings › AI** choice of chat or terminal.
- **Polish**: tooltips use the opposite brightness of the app and glide between neighboring buttons, chats have a centered **Jump to bottom** button, file tiles have an **Up** button, and **Ctrl+Shift+L** opens files from the focused tile's folder.

## [0.1.21] - 2026-12-16

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed for automatic local tile access and room-level execution permissions.

### What's new

- **Automatic local tile access**: local terminals are now always readable by AI without a per-tile toggle, and side chat rooms can read open local chat and terminal tiles automatically without manually linking each one. Direct dispatch still requires per-tile delegation, and SSH terminals remain opt-in.
- **Unified AI execution permissions**: permission labels are unified as **Read Only · Ask · Edits · Auto · Full Access** across chat tiles, side chat, and swarms (`Plan` stays a separate work mode). Set the default side chat permission (`Ask` or `Auto`) in **Settings › AI**, and customize per-room permissions or review persistent room allow lists from the room's **Link** popover.
- **Talk-only side chat**: removed the legacy 1:1 standard chat view from side chat so everything lives in talk rooms. Terminal **Ask the side chat**, **Ask AI**, and shared text now open and fill the active or latest talk room instead.
- **Compact chat tile popovers**: slimmed down the permission/mode menu (`240px`), MCP server popover (`260px`, right-aligned with single-line rows and a minimal spinning refresh icon), and context / `tok/s` popover (`260px`, hover tooltip card removed).

## [0.1.20] - 2026-12-15

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and swarm shared boards and side chat talk rooms need the new one.

### What's new

- **Side chat talk rooms and characters**: side chat is now a messenger-style room list with 1:1 and group rooms, a top-center character stage, `@mention` autocomplete, and bounded multi-character discussions with a **Stop** button (on desktop and phone). Define character names, avatars, models and personas in **Settings › Characters**.
- **Tile dispatch and completion summaries**: link local chat tiles or terminal tiles to a side chat room to receive automatic summaries when turns finish. Characters can propose follow-up tile instructions as editable approval cards, or send directly to local AI tiles where you explicitly turn on delegation.
- **Swarms and shared board**: start a swarm with `/swarm` (from a chat tile or the command palette) with a shared board for `@mention` wakeups between the coordinator, workers and reviewers, ad-hoc worker roles, automatic isolated or shared worktrees, and a swarm badge that opens the board.
- **Phone gestures and layout**: swipe across tiles in a tab, pinch to zoom images, documents and terminal text, pull down to close bottom sheets, and use the top strip's tile dots and side chat button.
- **Chat polish**: animated progress indicators while an AI is working, a unified AI pill in the launcher dock, usage card logos, startup skeletons, bounded chat image previews, and a divider line for context compaction.

## [0.1.19] - 2026-12-15

### What's new

- **Tool calls in one sentence**: finished tool calls in a conversation fold into one line, such as "Edited ko/pane.ts, en/pane.ts and 1 more · ran npm run check". Expand it to see each call in order.
- **Sent images**: images you send appear as square thumbnails above your message, in chat tiles and side chat.
- **Smaller model and mode menus**: the model menu lists the main models first and folds the rest into an "N more" row. CLI names are no longer cut off.
- **Lighter borders**: menus, dialogs, tooltips and popovers no longer have an outline, and highlighted cards use a softer one.
- **MCP status in the context popover**: the MCP line shows how many servers are connected and names the ones that failed. Servers that only need a sign-in no longer show as a warning.
- **Jump to bottom**: the button turns the accent color when something new arrived below, and no longer lights up just because a turn ended.

## [0.1.18] - 2026-12-15

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and albums started from chat tiles need the new one.

### What's new

- **Albums start from a chat tile**: type `/album <goal>` in a chat tile, optionally with `@artist` mentions. That chat becomes the album's producer in place, and a progress pane opens beside it. When the album ends, the tile goes back to a normal chat.
- **Progress pane**: one compact screen with the track table, a transport bar that stays through running, paused, stopped and done, and a track view with the producer's instructions and the artist's report. **▶|** merges into main, including the accepted tracks of a stopped album. The orchestration tab, the library and the large album view are gone.
- **Artists and permissions**: artists live in Settings › Artists. They follow the producer chat's permission mode and your own CLI allow and deny rules and MCP servers. The producer accepts reported tracks itself, and **Accept** and **Reject** stay available to you. Antigravity can be an artist or the producer.
- **Cleanup**: merging removes the album's work folders by default, **Discard album…** stops and cleans up an album you no longer want, and the palette's **Clean up leftover album work folders…** handles the rest.
- **Browser page tabs**: a browser tile holds up to 24 pages (`Ctrl+T`, `Ctrl+W`). Drag a page tab to reorder it or move it out, and links open as a page tab in the browser tile you used last.
- **MCP server requests**: an agent can ask to register an external MCP server, and a card lets you add it with one click. Sign in through `/mcp`. MCP servers have a field for an OAuth client.
- **Background tasks in chat tiles**: running tasks stack into one chip, a shell task shows the end of its output, and the context gauge sits on the top edge of the input box with a jump-to-bottom button.
- **Usage and resources**: daily trend lines, a token breakdown, the top four models with the rest folded, and memory and CPU charts.
- **Phone**: tapping an alert opens its tile, the top strip has a settings gear, and **Fit to this device** sits at the left end of the status strip.

## [0.1.17] - 2026-12-12

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and chat tiles on remote hosts need the new one.

### What's new

- **Chat tiles on remote hosts**: a chat tile can run Claude Code or Codex on an SSH host. The turn keeps running there when the connection drops, the tile closes or the app quits. Opening the tile again reattaches to it, including permission requests that came in while you were away, and the past conversation list shows such a conversation as **Running remotely**.
- **Terminal and chat on remote hosts**: a remote AI terminal tile switches to a chat tile and back, keeping the conversation. A tmux session Aynx started for that tile ends without asking. Any other session asks first.
- **Aynx session tools on remote hosts**: remote chat tiles and remote AI terminal tiles get the Aynx session tools through a port forwarded on 127.0.0.1. The token sits only in a file that only your account on the host can read, and is revoked when the connection drops. After a reconnect, restart the CLI to get the tools back. On hosts without **Enable agents**, a notice tells you so.
- **Voice input on the phone**: an empty chat box shows a microphone in place of the send button. The Android app uses the system speech screen and does not ask for microphone permission.
- **Touch selection**: the selection bar is the same in the terminal, documents, chats, history and every input box on the phone. The ⋯ menu on it is gone.
- **Copy on select**: Settings › Terminal has two switches, **Paste on right-click** and **Copy on select**. Both are off by default, and stay on if you had copy and paste on in 0.1.16. Tapping an AI alert banner now opens its tile.
- **Usage limits**: **Refresh** asks Claude Code, Codex and Antigravity directly, without an AI turn. The Claude card shows the weekly Fable limit on its own line.
- **Smoother**: the AI spinner costs much less, animations stop while the window is minimized, and switching tabs is quicker.
- **Android app**: **Update** now opens the new APK in your browser. When the download finishes, tap its notification to install it. The app no longer asks for permission to install apps, which made Google Play Protect block it.

## [0.1.16] - 2026-12-11

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and reopening running tmux sessions needs the new one.

### What's new

- **Running sessions on a remote project**: the start screen of a remote project with tmux lists the sessions Aynx started in that folder, with how long each has been running. **Open** attaches to one again, and a tile that already shows it is brought to the front.
- **The project start screen is always shown**: the setting that skipped it is gone, and so is the agent field in the project form. The AI you start from the start screen is remembered for that project.
- **Enable agents asks once per host**: the first time you start an AI on a host where Enable agents was never set, a dialog asks **Enable and start** or **Just start**. Your answer is saved to that host. Tab templates and splitting a remote AI tile ask too. The project menu's hook install item is gone.
- **After leaving tmux**: the tile tells apart a session that ended (**Start screen** or **New session**) from one you detached (**Reattach**). Ended sessions leave the start screen list. When you end a session, the dialog counts this app's own tiles separately from other clients.
- **Plan approval inside the tile**: a plan from an AI shows up in the tile that asked for it, at the end of a chat tile or as a button at the bottom right of a terminal AI tile, without resizing the terminal. The card in the middle of the window is gone. Risky plans also need only one **Approve**, and `Ctrl+1` / `Ctrl+2` approve and reject.
- **Quit dialog**: Lock, Settings, Hide to tray and End all. The option that closed only the window process is gone, because alerts stop with it. The tray menu still has it.
- **Local HTML from a remote window**: with Local server view on, `.html` files open through the relay with their folder, and up to four devices or servers can use it at once (ports 8443–8446). Turn the switch off and on once at the main PC after updating.
- **Android app**: it tells you when the main PC runs a newer Aynx and installs the update from GitHub when you tap **Update**. A local server from the main PC now opens inside the app. On a phone, **Open all settings** shows phone-sized settings instead of the desktop window.
- **Chat tiles**: finished MCP tool calls are grouped per server, sub-agent lines in the background list show the model, and the command tool icon is `>_`. Nested lists in documents and chats are drawn properly, and context compaction leaves one line.
- **Fixed**: the phone's ongoing notification counts tiles while the main window is in the tray. Scrolling a finished tile with the mouse wheel now clears its done mark. Moving or duplicating a host no longer clears its other settings when they could not be read.

## [0.1.15] - 2026-12-10

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and conversation titles in chat tile alerts need the new one.

### What's new

- **Android app**: `Aynx_0.1.15_android.apk` opens the remote window on a phone with Android 10 or later and Tailscale. It adds phone notifications, optional biometric unlock, saving downloads and receiving text or files shared from other apps into a tile's input box. See [Android app](https://github.com/lzyxion/aynx/blob/v0.1.15/docs/user/remote-web.md#android-app).
- **Phone alerts in the background**: with **Stay connected in the background** on, the Android app keeps getting turn finished, failed, permission and plan approval alerts after Android pauses it and after the remote window locks. Its ongoing notification counts running, waiting and finished AI tiles.
- **Settings › Notifications**: app and OS notifications moved to their own screen. Messengers and the **Aynx phone app** are listed together as remote alerts and follow one set of rules. A bot channel's switch now also turns talking to the bot on and off.
- **Messenger alerts from AI tiles**: turn finished, failed and permission alerts now also arrive while the window is closed to the tray, and only once when several remote windows are open. The summary line shows only how long the turn took. Orchestration alerts arrive from the tray too.
- **Fewer password prompts in a remote window**: after you confirm the master password once, approvals and AI permission changes do not ask again for 5 minutes.
- **Tool calls in chat tiles**: finished tool calls are grouped into one line per kind, and sub-agent lines show their kind and model. Turn it off with **Group tool calls** in Settings.
- **Local HTML links**: a link to an `.html` file on this PC opens in a browser tile. Right-click a path link in a chat for **Open with the default app**.
- **Look**: folder icons follow the accent color. The right-click menu of a tile with a header no longer repeats **Split · Detach**.
- **Fixed**: the desktop no longer shows through for a moment when the first browser tile opens. Neighbors now move aside while you drag a bookmark.

## [0.1.14] - 2026-12-08

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and sub-agent token counts in chat tiles need the new one.

### What's new

- **Local server view**: a remote device can open a `localhost` server that runs on the main PC, such as a dev server, in a new tab or inside a browser tile. Turn it on at the main PC in **Settings › Remote access**. It is off by default and works only for paired, unlocked devices.
- **Open a local server from a remote window**: on a PC, open a browser tile from the dock and type a port such as `5173`. On a phone, tap **+** and then **Open local server**. A `localhost` link in a terminal or document opens the same way.
- **Bookmarks in browser tiles**: save a page with the bookmark button in the address bar or `Ctrl+D`. An empty tile lists your bookmarks, the address bar suggests them as you type, and `Alt+Shift+B` shows a bookmarks bar.
- **Sound and zoom in browser tiles**: a tile that plays audio shows a button to mute it, and the tab strip lists every tile that is playing. Zoom is shown next to the address and remembered for each site.
- **Browser tile look and shortcuts**: pick light or dark pages in **Settings › General › Page theme**. The tile header and the tab show the site's icon. `Ctrl+Shift+S` opens a browser tile, and `Alt+[` and `Alt+]` go back and forward.
- **Sub-agents in chat tiles**: the tool row and the background list show each sub-agent's token count for Claude and Codex, and **Stop** is now an icon button.
- **Past conversations**: **Bring here** opens a Claude or Codex conversation as a chat tile when chat is your default form.
- **Local file links**: documents and chats now show `file:///C:/…` links and images.
- **Tab names**: a tile you drag out into its own tab or window now takes the tile's name instead of the name of the tab it came from.
- **Favorites in a remote window**: the bottom dock of a remote window now shows the favorites you set on the main PC.
- **Fixed**: a browser tile page that sets no background of its own is now white, as in other browsers. Menus opened right after a browser tile first opens no longer hide the page. **Open branch tile** in a tile's ⋯ menu now works on a phone, where it used to say the tile's project could not be found.

## [0.1.13] - 2026-12-07

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and taking over a query tile from a remote window needs the new one.

### What's new

- **Browser tiles**: open a web page as a tile from the dock, the command palette or a link. `Ctrl+L` edits the address and `F12` opens developer tools. Text that is not an address is searched with Google, or with the engine picked in **Settings › General › Search engine**. Pages have their own profile and cannot reach the app, AI or MCP. Sign-ins stay until you clear **Site data** in Settings › General. Remote windows open these pages in the device's own browser.
- **Links now open in a browser tile by default**: links from terminals, documents, conversations and port forwards. Change it in **Settings › General › Open web links**, or Ctrl+Shift+click a link to open it the other way.
- **Take over a query tile from a remote window**: the remote window shows **Take over**, which moves the main PC's connection, open transaction and script tabs to it, so it can run queries and edit cells there. One side uses the tile at a time. The main PC gets it back with **Take back**, or on its own when the remote window closes.
- **Usage and speed gauges**: the last turn's speed stays until the new turn reports its own, the gauges are plain text, and clicking them opens a short view of context, speed, instructions and **Compact now**.
- **Fixed**: a chat turn that ended before a remote window or phone connected is now marked as seen when you look at it there, so the main PC's notification clears.

## [0.1.12] - 2026-12-05

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and editing cells in the data tab needs the new one.

### What's new

- **Edit cells in the data tab**: double-click a cell or press `F2`, then **Apply** to save the changes as one transaction. Changed cells are highlighted, and **Show SQL** shows the statements first. Only tables with a primary key can be edited, and only on the main PC.
- **Auto and manual commit for database tiles**: the read-only and write modes are gone. Like other database clients, statements commit on their own, or in manual mode wait for **Commit** or **Roll back**. **Apply** in the data tab always commits.
- **Data tab row order**: tables with a primary key are listed in key order, so an edited row no longer jumps to the end on PostgreSQL.
- **Generation speed in chat tiles and the side chat**: a live tok/s sparkline, with time to first token and output tokens in its hover card.
- **Remote web and phone**: replace a chat tile in place, switch AI tiles between terminal and chat, arrange tiles in other workspaces, and download a terminal's scrollback.
- **New hosts start with shell integration off**: existing hosts keep their setting.
- **Fixed**: closing a database or SSH tile also closes its pending password, passphrase and host key prompts.

## [0.1.11] - 2026-12-03

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and switching Antigravity tiles between terminal and chat needs the new one.

### What's new

- **Direct editing for agent instruction files**: **Settings › Instructions** now edits your real instruction files (`CLAUDE.md`, `AGENTS.md`, etc.) directly instead of syncing marker blocks. Saved templates apply once to chosen files, and project instruction files have their own subview.
- **Antigravity tile switching & background tasks**: local Antigravity (`agy`) tiles can now switch both ways between terminal and chat (`Ctrl+Shift+\`), and Antigravity chat tiles show running background shell commands and subagent tasks.
- **Keep last chat settings on resume**: opening a past conversation as a chat tile preserves its last model, effort level and permission mode.
- **Launcher dock order**: **Projects** and **Hosts** swapped positions in the launcher dock along with their default shortcuts (`Ctrl+Shift+H` for Projects, `Ctrl+Shift+J` for Hosts), placing **Hosts** next to **Databases**.
- **Fixed: Windows OS notification banners**: NSIS per-user installs now register Aynx's notification AppUserModelID alongside the custom taskbar icon shortcut, restoring OS toast banners when unfocused.
- **Fixed: closing a dead tile & `Ctrl+D`**: `Ctrl+D` now applies only to terminals, and closing an exited tile no longer cascades into closing sibling tiles.

## [0.1.10] - 2026-12-02

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and switching a tile between terminal and chat needs the new one.

### What's new

- **Chat tiles are on by default**: the chat form for AI tiles is no longer experimental. Right-click an agent in the new tile menu and pick **Chat**; a normal click still opens a terminal. You can turn it off in **Settings › AI agents**.
- **Switch a tile between terminal and chat**: on the main PC, the header button of a local Claude Code or Codex tile (`Ctrl+Shift+\`) continues the same conversation in the other form. It works while the agent is idle and once the conversation has started.
- **The chat view of terminal AI tiles is removed**: the view that sat next to the terminal on local and SSH tiles is gone, along with its permission and question cards and the phone's **AI tile opens to** setting. In a terminal tile you answer in the CLI, or through the messenger bridge.
- **Antigravity usage and limits**: the usage view and its hover card show Antigravity's plan limits for Gemini models.
- **Antigravity chat tiles**: question cards, `/` commands, and **Compact now** on the context ring.
- **Antigravity past conversations**: listed with the other agents' conversations, to resume in a terminal, open as a chat, or delete.
- **Antigravity side chat**: reading or searching files outside the chat's folder now asks with a permission card. **Auto** allows it without asking.
- **Chat tile message box**: while a turn runs there is one button, **Send** when you have typed something and **Stop** when the box is empty. When the agent is idle, `Esc` clears the text and keeps attachments.
- **Empty lists**: the launcher dock and the task plan panel show an icon and one line when a list is empty, with **New host** and **New project** buttons. Quick connect is now in the command palette only.

## [0.1.9] - 2026-12-02

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and Antigravity tiles and side chats need the new one.

### What's new

- **Antigravity as a third agent (experimental)**: install the Antigravity CLI (`agy`) and sign in, and Antigravity shows up next to Claude Code and Codex on this PC: in the launcher dock, the new tile menu, the project start screen, tab templates and **Settings › AI agents**. It is not in orchestration, on SSH hosts or in the usage view.
- **Antigravity chat tiles**: permission cards, Antigravity's four modes (Default · Accept edits · Auto · Plan), model and effort, the context ring, and past conversations you can resume. Aynx's session tools and the external MCP servers you pick with the new **Antigravity** chip in **Settings › MCP** load into the chat.
- **Antigravity terminal tiles**: `agy` runs in a terminal tile, with status glyphs once you install its hooks from **Settings › AI agents**. This form has no permission cards and gets no MCP servers.
- **Antigravity in the side chat**: the same **Manual · Auto** chip and cards as the other agents. Antigravity has no tool limits set at launch, so **Auto** allows every shell command and file change in that chat without asking.
- **Model menu before the first message**: chat tiles and the side chat list the models and effort levels the CLI reported last time, instead of a built-in list.
- **Launcher dock**: with three AI agents, they sit in one row of equal buttons, showing only the logo when the dock is narrow.
- **Antigravity logo and avatar**: the logo is in the icon picker for projects and hosts, and Antigravity has its own avatar setting.

## [0.1.8] - 2026-12-01

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and chat tiles and the side chat's new gauges need the new one.

### What's new

- **Chat form for AI tiles (experimental)**: turn on **Settings › AI agents › Chat form for AI tiles**, then right-click an agent in the new tile menu and pick **Chat**. The tile runs the same Claude Code or Codex CLI with your settings, instructions and MCP servers, as a chat instead of a terminal. Local folders only.
- **What a chat tile does**: permission, question and plan cards you can answer with `Ctrl+1`…`9`, the CLI's own permission modes, model · effort · Codex speed, a context ring with **Compact now** and MCP server status, `/` commands, rewind, a background task list with **Stop**, and file attachments by drop or **+**. Press Enter while it is answering and the agent reads your message in the same turn.
- **Chat tiles everywhere terminal AI tiles are**: past conversations open as **Terminal** or **Chat**, and chat tiles show in tab templates, the session sheet, agent dots, alerts, **Ask AI**, the phone layout and the messenger bridge (notifications, replies, allow · deny).
- **The side chat matches chat tiles**: the same permission card with `Ctrl+1` · `2` · `3` (buttons are now **Allow once · Deny · Allow in this chat**), the same model menu, a context ring with **Compact now** and MCP server status, and the real model name while the model is **Default**. `Esc` stops a running turn before it closes the dock.
- **Terminal AI tiles show the conversation title**: the tile header shows the title of the Claude Code or Codex conversation, and an SSH tile shows `title · host`.
- **Pick terminal or chat on the project start screen**: clicking an agent under **Start new** opens it in the form set in Settings, and a right-click offers **Terminal** and **Chat**. A template's first AI tile opens in the form you pick.
- **Closing a tile asks only while it is working**: a running AI turn or command asks once before the tile closes, and an idle tile closes right away. The same rule applies to tabs, windows, workspaces and remote windows.
- **Messages sent to Claude Code mid-turn show in conversation views**: they were missing from the conversation history and the AI tile's chat view.

## [0.1.7] - 2026-11-24

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and the messenger changes need the new one.

### What's new

- **Select text with your finger in a remote window**: long-press a word in a terminal and drag to extend it. Two handles and a small bar (**Copy · Paste · Select all · ⋯**) appear. The AI tile chat view, the side chat and document tiles show the same bar, and links, file rows and documents have long-press menus.
- **Messenger answers arrive formatted**: Markdown in an AI answer or a notification excerpt (bold, italic, code, code blocks, lists, quotes) shows as formatting on Telegram, Discord and Slack instead of `**raw marks**`. Tables arrive as code blocks, and links stay plain text.
- **Messenger messages say which conversation they are from**: answers, permission prompts and the tile picker add the conversation title to the tile name, so two AI tiles in one folder can be told apart.
- **Shorter tile menus**: **Split · Detach**, **Conversations** and **This block** are submenus, in the same place in every tile. **Allow AI to read** and **Join broadcast input** have icons, with the check mark at the end of the row.
- **Object list tab in query tiles**: double-click a schema or a kind folder in the schema tree to list its tables, views, functions and more, with estimated rows and comments. A table's Structure view shows the table and column comments.
- **Images in the file tile's Icons view** show the image itself instead of a file picture.
- **Settings › Instructions** is split into **My instructions** and **Instruction files**: each instruction shows the file it is written to, and each file shows whether it is up to date.
- The AI tile chat view follows **Terminal opacity** and, like the side chat, has a right-click menu (links, copy, select all). Finding in a document starts with the text you selected.
- Fixed: the side chat warned about the CLI version on every new Claude Code or Codex release. It now warns only for older or unknown versions.
- Fixed: pressing **Stop** in an AI tile's chat view showed a notice asking to reinstall the hooks.

## [0.1.6] - 2026-11-22

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and side chat permission modes need the new one.

### What's new

- **Side chat permission modes**: a chip next to the model switches each chat between **Manual** (asks with a card) and **Auto** (the app answers file changes, commands and MCP tool calls for you). Cards gain **Allow in this chat**, and the chip menu lists what you allowed. **Don't ask in side chat** in Settings › MCP is gone — MCP tools follow the chat's mode.
- **The chat box gives your message the full width**: in the side chat and the AI tile chat view, **+**, the model and **Send** sit on a row below the text, and the box grows up to 6 lines.
- **Clicking or scrolling in a remote window no longer resizes the terminal**: only typing, pasting or the size card's buttons take the size. When there is no room beside the terminal, the size card sits over its bottom-right corner and can be closed.
- **On a phone, ⤢ fits the terminal to the screen right away**, without typing, and turns itself off when the main PC takes the size back.
- Remote windows animate layout changes (split, close, move, new tab, maximize) the way the main PC does.
- **Settings › Messenger** highlights the bot's name in the account connection steps.
- Fixed: after a reload or moving a tile to another window, a terminal's folder and branch chips were wrong or empty until the next prompt.
- Fixed: Settings › Messenger lost the bot's name after the session server restarted.
- Fixed: the conversation history view did not show the **Open elsewhere** chip for a conversation that was still open outside Aynx.
- Fixed: opening the usage view from the command palette left the keyboard nowhere, and closing it with Escape did not return it to the tile.
- Fixed: Claude artists and the producer got no project instructions when `CLAUDE.md` only imported `AGENTS.md` with `@AGENTS.md`, or when the repository had only `AGENTS.md`.

## [0.1.5] - 2026-11-20

### What's new

- **Talk to AI tiles from your phone**: connect a **Telegram, Discord or Slack bot** in **Settings › Notifications** to get notifications and talk back. Reply to a notification (on Slack, post in its thread) and your message goes to that Claude Code or Codex tile; the full answer and its permission prompts (**Allow** · **Deny**) come back in the chat. Off by default, turned on at the main PC, for local AI tiles. Setup steps are in the [messenger guide](https://github.com/lzyxion/aynx/blob/v0.1.5/docs/user/messenger.md).
- **Discord and Slack connect a bot or a webhook**, one method at a time, and messenger channels in Settings are now rows you expand.
- **Allow AI to read** now works for Claude Code and Codex tiles too. It is a check row in the tile ⋯ menu, with an eye chip in the tile header while it is on.
- **The side chat can link up to 8 tiles at once.**
- **Document tiles have a Files panel on the left and the Outline on the right**: browse the document's folder and open another document in the same tile. **Open with the default app** moved to the tile ⋯ menu.
- **Remote windows work with the device you're on**: download files from a file tile, save and open query tile files (.sql, CSV, JSON), and choose the wallpaper from this device. Rows that only work on the main PC are no longer shown.
- **Status chips in Settings are colored**, and the AI access chips (**Ask** · **Auto** · **YOLO**) stay readable on any terminal theme.
- Fixed: in generated color themes the success and warning colors could drift toward each other and look alike. They now keep their own colors, and settings saved with the old colors are updated on start.
- Fixed: turning off **Include conversation text** for messenger notifications was not saved.
- Fixed: the focus outline of full-width fields in Settings was cut off at the sides.

## [0.1.4] - 2026-11-18

### What's new

- **Tab templates**: right-click a tab and choose **Save template** to keep its layout and what each tile connects to — shell, AI agent, host, database. Opening a template builds the same tab again with new sessions, so you don't have to reconnect the same hosts and databases for every task.
  - A template saved with a project shows on that project's start page (pick one with a click or the number keys 1–9) and in the command palette.
  - AI tiles always start a new conversation. Folders are kept relative to the project, so a template follows whichever worktree you open it in.
  - Saving under a name that already exists asks before replacing it. Deleting a project deletes its templates too.
- **Settings › Templates** lists every tab template, including ones without a project, newest first, each with its layout preview. Open a template to rename it, move it to another project (or to none) or delete it — folders inside the project are re-based on the new project's folder; **Manage templates…** in the command palette opens it. Template layout previews (here, on the project start page and in the save dialog) show each tile's logo — shell, Claude/Codex, host, database engine. On the project start page, clicking a template that has an AI tile selects it first, so you can **Resume** a past conversation or pick Claude · Codex for a new one in that layout's first AI tile (click the card again to deselect it; the CLI the template already uses opens it as saved).
- **Move settings to another PC**: **Settings › General › Move settings** exports your settings to one .zip and imports them on another PC.
  - Hosts, AI permissions, database connections, projects, templates, themes, shortcuts, agent instructions, MCP servers, artists and other settings can be picked by category. The vault, tokens, webhook URLs, remote devices, sessions, conversations and album records are never included, and neither are key files or database passwords.
  - Importing shows a preview first: what each category adds or changes, a list of the changed items, and what to do with values that differ. AI permissions come in as they are in the file by default, or you can bring them in Off.
  - `~/.ssh/config` is never overwritten — only new hosts are added at the end. Projects whose folder isn't on this PC are listed with a button to choose the folder here.
  - Your current settings are backed up before anything is changed.
- **Discord and Slack notifications** are easier to act on from a phone.
  - Each message starts with its grade: 🟡 **Needs action** (a permission request, a task plan waiting for approval, an album that needs you), 🟢 **Done**, or ❌ **Failed**. The app name is no longer repeated on the first line.
  - Messages are named by project / worktree, also for long commands, instead of the tile name.
  - **Include conversation text** is now on by default. A finished turn carries up to 500 characters of the last reply with its line breaks kept (the first and last paragraphs when it is longer), and a permission request names the command being asked about.
  - Album notices follow **Send when** even while the app window is open, and only the ones that need you, finish or fail are sent.
  - Not sent anymore: program notifications from AI tiles (they repeat the turn-end alert), turns shorter than a minute, and the same alert from the same tile twice within 30 seconds.

## [0.1.3] - 2026-11-15

If you install this version by hand instead of updating from inside the app, use **End all sessions** from the tray once afterwards. The session server changed, and file upload stays blocked until it restarts.

### What's new

- **Side chat composer**: one row with **[+]** (upload file · link a tile · MCP) and a model menu: switch between Claude Code and Codex, pick a model, and set effort on a slider. The remote web client and the phone have the same menu.
  - **[+] › MCP** lists the MCP servers the chat will load, even before your first message.
  - On a phone, and in a chat dock dragged very narrow, the model button shows only the logo, leaving more room to type. Its tooltip and menu still show the model and effort.
  - Seeing a side chat alert in one window clears it in the others.
- **Upload file**: the **[+]** menu in the side chat and in AI tiles now says **Upload file** (with a paperclip icon) and takes any file, not just images.
  - Up to 8 files per message, 10 MB each. The AI reads them without asking for permission.
  - Side chat copies are kept in that chat's own folder and are removed when you delete the chat. A chat continued from a tile doesn't write anything into the tile's folder.
  - In the chat history, an attached file shows as a file chip, and an image you just sent shows as the image itself.
- **Model and effort in AI tiles**: the chat view of an AI tile shows the current model and effort and updates as soon as you change them. Changing them from the menu asks first with a **Switch model** or **Change effort** card.
- **Copy**: messages in the side chat and in the chat view of AI tiles have **[Copy]** (tool output is left out).
- **Model names** are written the same way everywhere: the chat list, past conversations, the session board's usage and the orchestration player show `Opus 5.5` or `GPT-6.1-Sol` instead of the raw id, and effort shows as `High`.
- **Alert banners** show only the tile or chat name in the title. The logo already says which agent it is.
- **Image tile**: double-click an image in a file tile (local or SFTP) to open it inside Aynx. Image paths in the terminal, in documents and in the side chat open there too.
  - Fit or 1:1, zoom with the wheel around the pointer, drag to pan, and double-click to switch between fit and 1:1.
  - **←** and **→** step through the other images in the same folder. The image reloads when the file changes.
  - A minimap shows where you are when zoomed in. Turn it on or off from the zoom menu or with **M**.
  - Large images download with a progress bar and **[Cancel]**. Above 500 MB, Aynx asks first.
  - **Open with default app** and **Edit externally** moved to the right-click menu.
- **Phone**
  - Reopening the remote web client brings back the tab and tile you were viewing, even if the main PC moved to another tab meanwhile. If that tile was closed, it follows the main PC. A remote window on a PC does the same when it reloads.
  - The **+** sheet can open a tile in the tab you are viewing: pick **This tab** or **New tab** at the top. **+** in the top strip starts on **This tab**, and **New tab** on the picker screen starts on **New tab**.
  - Each tile row on the picker screen has a small **×** to close that tile without picking it first. A tile with a session asks first, as before.
- **Remote window**
  - Closing a tile or tab with a document you edited in the remote window itself now asks to save or discard it first. It used to close without asking.
  - Task plans open in the remote window's chat dock, the same as on the main PC, instead of covering the tiles.
- **Task plans**
  - **Review card [Later]**: move the review card out of the way to check your tiles first. Waiting plans stay in the chat dock's task plans branch, and a new plan brings the card back.
  - **Clearing**: the bottom row has **[Clear finished runs]** (Active) and **[Clear history]** (History). In History, **×** on a row clears one run, and with a filter set the button clears only the rows you see. History is cleared from the screen only — the audit log is kept.
- **New shortcuts for the chat dock**: the chat dock now opens with **Ctrl+Shift+[** (it was Ctrl+Shift+'), and the task plans branch with **Ctrl+Shift+]** (it had no default). Both work inside the document and SQL editors too, and Ctrl+[ still goes to the shell as Esc. If you set your own key in **Settings › Shortcuts**, it stays as it was.
- **Search in the terminal**: the match you are on is now filled with the accent color and the other matches are tinted, so the current one stands out. Jumping from **Search all** lands on the exact line you picked and keeps it highlighted. Closing the search no longer leaves a selection behind.
- **Maximized tiles**: opening a file, jumping from search, clicking an alert or picking a tile in the session board now un-maximizes the tab when the target tile was hidden behind it.
- **Keyboard focus**: closing the session board, the shortcut sheet, settings or the chat dock returns the keys to the tile you were in, including terminal tiles. Switching between the chat and task plans branches keeps focus in the dock.
- **Document tile**: in a narrow tile the title shortens first, so **Save** and the other buttons stay visible.

## [0.1.2] - 2026-11-12

**Install this version by hand once.** 0.1.1 can't update itself. From 0.1.2 on, Aynx tells you when a new version is out and updates from inside the app.

### What's new

- **In-app updates**
  - Aynx checks for a new version on start and every 6 hours. It only tells you: a chip in the status bar and one notice. Nothing downloads or installs until you choose.
  - The update card shows what changed and which sessions would end. **Update** downloads it, and **Restart now** installs it. You can also skip a version.
  - Every update is checked against Aynx's update signing key before it runs. An MSI install updates through the MSI, and a per-user install through the setup.exe.
  - Turn the automatic check off in **Settings › General › Updates**.
- **Tiles come back where you left them**: after Aynx or its session server restarts, a shell tile opens in the last folder you were in, and a local AI tile resumes its last conversation (Claude Code and Codex). Splitting an AI tile now starts a new conversation instead of opening the same one twice.
- **Settings › General** is grouped into Display, Startup & connections, File tiles, Session server and Updates. **Auto-lock when idle** moved to **Settings › Security**, next to the vault it locks.
- Builds and releases now go through Windows CI.

## [0.1.1] - 2026-11-11

The app was renamed from **AYNX** to **Aynx**. Uninstall the previous version before installing this one.

### What's new

- **Document tile**
  - Clicking `file.ts:12`, `file.ts:12-20` or `file.ts#L12` in a terminal or in an AI tile's conversation view opens the file at that line.
  - Code blocks have **Copy** and **Insert into terminal**. Comment lines are left out, and nothing runs until you press Enter.
  - New document, compare with the version on disk, and move an unsaved document to a new window.
  - The editor highlights math and footnotes.
- **Query tile**: a data tab, filtering the result grid, following foreign keys in both directions, export, SQL autocomplete, and opening and saving `.sql` files.
- **AI database access**: AI now reaches a database the same way it reaches an SSH host. While your query tile is connected, AI uses that connection's password from memory. Opening a database with no tile is a separate per-connection switch.
- **Claude models**: `fable` is in the model suggestions for side chat and orchestration.
- **Docs**: a [Getting started](https://github.com/lzyxion/aynx/blob/v0.1.1/docs/user/getting-started.md) guide.
- Smaller fixes in remote access, the tab bar menu, and orchestration cleanup.

## [0.1.0] - 2026-11-08

### What's new

- First public release.

[Unreleased]: https://github.com/lzyxion/aynx/compare/v0.1.8...HEAD
[0.1.8]: https://github.com/lzyxion/aynx/releases/tag/v0.1.8
[0.1.7]: https://github.com/lzyxion/aynx/releases/tag/v0.1.7
[0.1.6]: https://github.com/lzyxion/aynx/releases/tag/v0.1.6
[0.1.5]: https://github.com/lzyxion/aynx/releases/tag/v0.1.5
[0.1.4]: https://github.com/lzyxion/aynx/releases/tag/v0.1.4
[0.1.3]: https://github.com/lzyxion/aynx/releases/tag/v0.1.3
[0.1.2]: https://github.com/lzyxion/aynx/releases/tag/v0.1.2
[0.1.1]: https://github.com/lzyxion/aynx/releases/tag/v0.1.1
[0.1.0]: https://github.com/lzyxion/aynx/tree/v0.1.0
