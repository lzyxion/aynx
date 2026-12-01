# Changelog

All notable changes to Aynx are listed here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Each version's section is used as-is when that version is released:

- Text **before** `### What's new` appears only on the GitHub release page (for example, "uninstall the old version first").
- The `### What's new` list appears on the release page **and** in the in-app update card.

Write the next version's section before tagging it — the release workflow stops if the tagged version has no section here.

## [Unreleased]

### What's new

- **Chat form AI tiles remember your last picks**: a new chat tile starts with the model, effort and permission mode you last picked (also from a remote window), for Claude Code and Codex separately (Plan is not carried over). Open tiles keep their own settings.
- **Answer chat tile cards from the keyboard**: while a card waits in the focused chat tile, `Ctrl+1` · `Ctrl+2` · `Ctrl+3` allow, deny or allow in this chat, `Ctrl+1`…`9` pick a question's option and `Ctrl+Enter` moves to the next question or answers, and `Ctrl+1` · `Ctrl+2` approve a plan or keep planning. Hold `Ctrl` to see the numbers on the newest card's buttons.
- **The side chat and chat tiles look and work alike**: the side chat's permission card has the chat tile's look (what it wants to do, the path, a colored diff) and takes `Ctrl+1` · `Ctrl+2` · `Ctrl+3` too. Its buttons are now in the same order (**Allow once · Deny · Allow in this chat**), so `Ctrl+2` denies in both. `Esc` in the side chat stops a running turn before it closes the dock. In a chat tile the permission mode chip sits next to the model chip, **+** opens a menu (**Upload file · MCP**), and images in an answer show as images.
- **The side chat gains the chat tile's meters**: a context ring next to **+** (click it for the numbers and **Compact now**), MCP server status under **+ › MCP**, the real model name in gray while the model is **Default**, and Codex speed in the model menu. The model menu is now the same one in both. The session server changed for this.
- **Send to a chat tile while it is answering**: type and press Enter during a turn (or while a card waits) and the agent reads your message in the same turn, as Claude Code does in the terminal. The message shows faded at the end of the chat until it is read. During a compaction or review Aynx holds it until that turn ends, and you can **Cancel** it there.
- **Chat tiles in tab templates**: saving a tab as a template now keeps its chat form AI tiles (CLI, model, effort, permission mode and folder, without Plan). Each time you open the template they start as new, empty chats.
- **Chat tiles in the session sheet**: chat form AI tiles now show as AI cards in the session sheet, the workspace badges and the alerts dock summary (running, waiting for permission, finished), also from other windows.
- **Chat tiles catch up with terminal AI tiles**: **Ask AI** (from a terminal, a diff line or a query tile) can send to a chat tile and fills its input box without sending, `Ctrl+F` finds in the chat, code blocks in an answer have **Copy** and **Insert into terminal**, and right-clicking the chat opens the tile menu.
- **Chat tiles show up in more places**: the agent dots on projects and worktrees (dock, start screen, branch graph), a project's open locations, and the tile picker and bar of the phone layout now include chat tiles. After a turn the conversation list, usage limits and worktree change counts refresh as they do for terminal AI tiles.
- **Closing a tile asks only while it is working**: a tile that is still working (an AI turn running or waiting for permission, in a chat tile or a terminal AI tile, or a command running in a shell or SSH tile) asks once before it closes, and an idle tile closes right away. The same rule applies to closing several tabs, a second window or a workspace, and in a remote window, which no longer asks for every terminal tile.
- **Long chat tile turns are no longer cut off after you close the window**: the session server stays up while a chat tile turn is running, even with no terminal sessions left.
- **Finished chat tile turns are marked seen in every window**: looking at a finished chat tile in one window clears its mark and banner in the others, including remote windows.
- **Claude plan limits update from chat tiles**: the 5-hour and 7-day usage percentages now refresh when you only use chat form AI tiles.
- **Plan cards name the chat tile that asked**: a task plan requested from a chat tile shows its CLI, folder and conversation title instead of a fixed label.
- **Messages sent to Claude Code mid-turn show in conversation views**: a message Claude Code took in while it was working was missing from the conversation history, the AI tile's chat view and reopened chats. It now shows where it was read.
- **Claude Code chat tiles read attached files without asking**: a file you attach to a chat tile is read without a permission card, in any permission mode.
- **Drop files on a chat tile**: files dragged from the file explorer or from a file tile onto a chat form AI tile, anywhere on the tile, are attached to its input box.
- **Terminal AI tiles show the conversation title**: the header of a terminal tile running Claude Code or Codex now shows the conversation title, as chat tiles do. An SSH tile shows `title · host`, and only the title is shortened when the tile is narrow. Tabs, lists and alerts keep the CLI name.
- **A template's AI tile opens in the form you pick**: on the project start screen, pick a template and then a past conversation's **Terminal** or **Chat** button, or an agent under **Start new**, and the template's first AI tile opens in that form. Opening a conversation as a chat no longer drops the template, and templates saved with a chat tile can be picked too. Opening a template without picking keeps the saved form.
- **Pick terminal or chat under Start new**: clicking an agent on the project start screen opens it in the form set in Settings, and a right-click offers **Terminal** and **Chat**.
- **Past conversation buttons show their names**: **Terminal**, **Chat** and **Go to tile** are labeled again and the one `Enter` opens is highlighted. Narrow lists show icons only.
- **Auto is offered before a Claude chat starts**: a Claude Code chat tile lists **Auto** in its permission mode menu before the first message. If Auto is not available for the model or organization, the chip follows the mode Claude Code reports once it starts.
- **A ring spinner while a chat is busy**: compacting, reviewing, rewinding, setting a goal and reading MCP status in chat tiles and the side chat now show the app's ring spinner instead of a rotating arrow icon, and a finished compaction has its own icon.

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

- **Talk to AI tiles from your phone**: connect a **Telegram, Discord or Slack bot** in **Settings › Notifications** to get notifications and talk back. Reply to a notification (on Slack, post in its thread) and your message goes to that Claude Code or Codex tile; the full answer and its permission prompts (**Allow** · **Deny**) come back in the chat. Off by default, turned on at the main PC, for local AI tiles. Setup steps are in the [messenger guide](https://github.com/lzyxion/aynx/blob/main/docs/user/messenger.md).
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
- **Docs**: a [Getting started](https://github.com/lzyxion/aynx/blob/main/docs/user/getting-started.md) guide.
- Smaller fixes in remote access, the tab bar menu, and orchestration cleanup.

## [0.1.0] - 2026-11-08

### What's new

- First public release.

[Unreleased]: https://github.com/lzyxion/aynx/compare/v0.1.6...HEAD
[0.1.6]: https://github.com/lzyxion/aynx/releases/tag/v0.1.6
[0.1.5]: https://github.com/lzyxion/aynx/releases/tag/v0.1.5
[0.1.4]: https://github.com/lzyxion/aynx/releases/tag/v0.1.4
[0.1.3]: https://github.com/lzyxion/aynx/releases/tag/v0.1.3
[0.1.2]: https://github.com/lzyxion/aynx/releases/tag/v0.1.2
[0.1.1]: https://github.com/lzyxion/aynx/releases/tag/v0.1.1
[0.1.0]: https://github.com/lzyxion/aynx/tree/v0.1.0
