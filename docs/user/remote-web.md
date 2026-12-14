# Remote access guide (remote web client)

**Remote access** opens the app on your main PC (the PC running Aynx) from a **browser** on another PC or phone, or from the [Aynx Android app](#android-app). **Tailscale** is the only route. The app listens
only on `127.0.0.1`, and what exposes it inside the tailnet (your Tailscale devices) is `tailscale serve` on the main PC (started by [Connect] in Settings or by you).
Tailscale also handles certificates and TLS.

**Common rules**

- **Browsers inside the tailnet only.** It does not open to the public internet (`tailscale funnel`) — if this port shows up in Funnel, the app closes the gateway.
- **A person at the main PC lets devices in.** A browser opening it for the first time shows a 6-digit code, and only after you see the same code on the main PC screen and press [Allow]
  is that device paired.
- **A remote window is almost the same as a main PC window** (permission level B) — settings, hosts, files, source control, DB and terminal tiles included. These work only on the main PC:
  changing the vault master password · deleting the whole vault · allowing device pairing · the auto-approval policy · the Tailscale connection (starting and stopping serve) · turning remote access on · its name · its port · Local server view. Approving a task plan,
  raising AI permissions, starting an album, widening album permissions and deleting an archived album forever **ask for the master password again** (no prompt if there is no master password). Once confirmed, that remote session is not asked again for 5 minutes.
- Vault values, MCP tokens and webhook URLs do not leave for the remote side either.

---

## Turning it on

In **Settings › Remote access**, expand the **Remote access** card and press [Connect] on the **Tailscale connection** row. That is all: it finds the name, starts `tailscale serve`, turns remote access on and saves, in one step
(it does not wait for [Save], and other fields with unsaved edits stay as they are). You are ready when the row shows the address to open.

![Settings › Remote access with the one-step Tailscale Connect](../images/features/remote-access.png)

- If something else is using 443, the row shows that target, and you have to press [Replace and connect] to overwrite it. If Funnel is exposing 443 or this port, it does not connect.
- If serve or HTTPS must be turned on in the tailnet first, the reason appears with [Admin console ↗] and [Try again].
- [Stop serve] removes only serve (remote access on/off and the name stay as they are). The remote access toggle does not touch serve.

**Setting it up manually** (the **Setup guide** card on the same screen):

1. In **Settings › Remote access**, turn on [Remote access] and, in the **Remote access** card, enter the **MagicDNS name** (`<this PC>.<tailnet>.ts.net`). [Detect] fills in `Self.DNSName` from
   `tailscale status --json`. If **Port** is left blank, the default applies (47821 for the installed app). Press [Save].
2. Once on the main PC (PowerShell, not as administrator):

   ```
   tailscale serve --bg --https=443 http://127.0.0.1:47821
   ```

   This opens `https://<name>/` (443) inside the tailnet only and passes it to the app's gateway. Because of `--bg`, it stays until you turn it off (also after a reboot).
   - Turn off: `tailscale serve --https=443 off` · show the current setup: `tailscale serve status`
   - If you changed the port, change `47821` in the command too (the command field on the settings screen fills in the current port).
3. You are ready when the status line at the top shows **Connected · waiting to pair**.

**Without a master password, paired devices open without a password** — a warning chip on the status line at the top says so for as long as it is on. To set one, go to Settings › Security ›
master password.

## Pairing · opening

1. On another device (a PC or phone signed in to the same tailnet), open `https://<name>/` in a browser.
2. [Request connection] → a 6-digit code on screen. The main PC shows an OS notification and a confirmation dialog — press [Allow] **only if the two codes match**.
3. Remote lock screen: open it with the master password (or one button if there is none). Lifting the remote lock screen also opens the vault.

The default device name is **the device name known to Tailscale · browser** (`My Phone · Chrome`). If the Tailscale name cannot be found, it is browser · OS (`Chrome · Android`).
The name is only for display and is not used to establish identity (what counts is the [Allow] of the person who compared the two codes). You can change it later.

The status bar of a remote window always shows **Remote · <device name>** — clicking it locks this remote window (to the unlock side; the main PC is unaffected).
It locks by itself after the idle auto-lock time (Settings › Security, 15 minutes if unset) or the 12-hour upper limit.

## What the main PC shows

- An **OS notification** when a remote device lifts its remote lock screen (cannot be turned off).
- **Remote access (N)** in the status bar during remote use (cannot be turned off). Clicking it shows the devices in use, window counts, recent activity, **[Disconnect all]** and
  [Remote access settings…].
- **Paired devices** in Settings › Remote access — rename · **Revoke** (that device's remote windows close right away) · currently unlocked · window count.
  **Recent activity** keeps pairing, unlocking, failed unlocks, locking, windows connecting and disconnecting, and revoking in memory only (cleared when the app restarts).

## Security checklist

- **Two-factor authentication** on the account you sign in to Tailscale with (Google, GitHub …).
- **Device approval** or **tailnet lock** in the Tailscale admin console — even if the account is compromised, a new device cannot get in right away.
- Use the **policy file (Access controls)** to open 443 to your own devices only. To narrow it, you must delete the "allow all" rule in the default policy:

  ```
  {
    "tagOwners": { "tag:server": ["autogroup:admin"] },
    "grants": [
      // Remote access to the main PC (https 443) only between your own devices
      { "src": ["autogroup:member"], "dst": ["autogroup:self"], "ip": ["tcp:443"] },
      // Servers (dev-01 etc.) get tag:server and SSH only — there is no route from a server to the main PC
      { "src": ["autogroup:member"], "dst": ["tag:server"], "ip": ["tcp:22"] },
    ],
  }
  ```

- **Do not use Funnel.**
- If you lose a device, **Revoke** it — this works from the main PC or any other remote device. **Turning off** remote access also works remotely (turning it on works only on the main PC).

## What a remote window shows — the main PC screen as is

A remote window draws **the workspace the main PC's main window is showing right now** as is — tab bar, tile layout and focused tile. When the main PC splits,
switches tabs or closes a tile, the remote window follows right away.

- **Terminal tiles are viewed together** — the main PC and the remote side see the same shell, and both can type. Closing the remote window leaves the shell as it is (the remote side only
  stops viewing).
- **The side that typed last sets the size** (the same as tmux's `latest`). When you start typing remotely, the shell takes the remote window's size, and typing on the main PC again
  returns it to the main PC's size. The side that did not set the size draws at the other side's size in the top left (empty space stays as margin; overflow scrolls), wraps the drawn
  area in a **dashed border** and adds a tag on the top edge — "Remote device 120×30" in a main PC window, "Main PC 120×30" in a remote window
  ("Other window 120×30" if another remote device set it). Clicking or scrolling in a terminal still reaches the program but does not change the size — only typing,
  pasting or the card buttons below do (on a phone, the **⤢** button — see [Using it from a phone](#using-it-from-a-phone)).
- **Restoring the size** — you do not have to type. A focused tile shows a card in the empty space ("Showing the remote device's size"), and [Fit this window] returns that tile
  to this window's size right away (no characters go to the shell; only the size changes). If this window has two or more shrunken tiles, the card offers [This tile only] and
  [Restore all] (all shrunken tiles in this window's current workspace; other windows and workspaces stay as they are). If there is no empty space, the card sits over the
  bottom-right corner of the terminal and has a close button; after you close it (or if the tile is too small for the card), clicking the tag shows the same buttons.
  The card follows the focus to another shrunken tile. Typing in this window also takes the size back, as before.
- For programs that ask the terminal for the cursor position or colors, such as vim and Claude Code, **only the side that set the size** answers — answers do not arrive twice even when two windows
  are viewing together.
- A slow remote side (a phone, a weak network) does not freeze the main PC screen. If the remote side falls too far behind, only that remote side is resynced (some output may be skipped
  in the meantime, with a "some output was lost" notice).
- **Picking a tab remotely is up to the remote window** — picking another tab remotely leaves the main PC screen as it is (when the main PC switches tabs, the remote side follows).
- **Workspaces can also be picked separately on the remote side** — a remote window first shows the workspace the main PC is showing. Picking another workspace remotely
  (in the workspace list, or the chips on the phone's picker screen) does not move the main PC screen. When the main PC switches workspaces, the remote side follows.
  A workspace the main PC has not opened yet in this run shows only its name and tab count and cannot be picked (it has no sessions to attach to yet — once the main PC
  opens it, it can be picked remotely too).
- If the main PC's main window is closed (tray), the saved layout is shown — it follows that screen once a main PC window opens again.
- **The bottom dock shows the main PC's favorites.** Pressing one opens it, as on the main PC. Add, remove and reorder them on the main PC.
- File, document, branch and diff tiles and the orchestration tab also stay open remotely, and things like moving to another folder remotely change only inside the remote window.
- **Query tiles are used by one side at a time.** The DB connection and transaction belong to one window. In the remote window the tile shows "In use on the main PC."
  with a **[Take over]** button. Pressing it moves the main PC's connection, open transaction and commit mode to the remote window as they are, together with the
  script tabs and editor text. Result grids are not carried over, so run the query again. A query tile you open from the remote window is taken over right away.
  - While the remote window uses it, the main PC tile says "In use in a remote window." with a **[Take back]** button. Its tabs, editor and results stay visible but
    dimmed and cannot be changed. [Take back] returns the connection to the main PC with the latest script text from the remote window, and the remote window goes back
    to [Take over]. Reloading the main PC window or moving the tile to another window does not take it back. Press [Take back].
  - While a query is running on the other side, [Take over] and [Take back] are refused with a notice. Try again when it ends.
  - When the remote window closes or reloads, the main PC takes the connection back on its own.
- **Browser tiles are not drawn remotely.** The page lives only on the main PC screen. Its place shows the address and title with **Open on this device**,
  which opens the page in this device's browser. Links in a remote window always open in this device's browser.
  A page on the main PC's own `localhost` needs [Local server view](#viewing-a-local-server-on-the-main-pc).
  A remote window can open an **empty** browser tile only. In a remote window, an empty browser tile is the place to open a local server,
  and the address you type there is not sent to the main PC, where the tile stays empty.

## Viewing a local server on the main PC

A dev server on the main PC (`http://localhost:5173`, for example) is not reachable from another device by that address. **Local server view** lets a remote device's
browser open it through the app.

1. On the main PC, open **Settings › Remote access**, expand the **Remote access** card and turn on **Local server view** (off by default). It starts
   `tailscale serve` on ports **8443 to 8446** of the same name and shows a `:8443 open` chip. Remote access must be connected first.
   A line under the switch says whether all four ports are in use or which ones were skipped.
2. In a remote window, a browser tile that shows a `localhost` address has two buttons. **View here** shows the server inside the tile.
   **Open in new tab** opens it in a new browser tab at `https://<name>:8443/` (or `:8444` to `:8446`). A `localhost` link in a terminal, document or chat opens in a new tab.
   In the [Android app](#android-app), a screen inside the app takes the place of the new tab.
3. To open a server that has no tile or link yet, type its port or address in the remote window:
   - **On a PC**, open a browser tile from the dock (or **Open browser tile**, `Ctrl+Shift+S`). The empty tile asks for a port or a `localhost` address
     and has **View here** and **Open in new tab**. The command palette also has **Open local server…**, which opens a new tab.
   - **On a phone**, tap **+** and then **Open local server**.
   - `5173`, `localhost:8000/docs` and `127.0.0.1:3000` all work. The last five addresses you opened are kept in this browser only.

- **Inside a tile**, the row above the page shows the server address with **Reload** (opens the first address again), **Open in new tab** and **Close**
  (back to the two buttons). There is no back, forward or address field. Use a new tab when you need them. The page does not load by itself:
  after you switch tabs or reload the remote window, press **View here** again.
- Input inside the tile's page does not count for the remote window's idle auto-lock. If you use only that page for longer than the idle time
  (Settings › Security, 15 minutes if unset), the remote window locks and the page stops. Use a new tab for long sessions, or touch the app now and then.
- The page in the tile is not the main PC's browser tile. This device opens the same server separately, so sign-in, scroll position and input are its own.
- **Paired and unlocked devices only.** The tab stops working when that device's remote window locks or is revoked.
- **`http://localhost`, `http://127.0.0.1` and `http://[::1]` only**, any port. The app's own ports and SSH port forwards are refused.
- **Other machines on the main PC's network are not opened.** A tile showing an address such as `http://192.168.0.10:3000` has only
  **Open on this device**, which works when this device can reach that address itself. To reach your home or office network from outside,
  use a [Tailscale subnet router](https://tailscale.com/docs/features/subnet-routers).
- **Up to four servers per device at a time**, one on each of the ports 8443 to 8446 (fewer if some ports were skipped). Opening the same server again
  reuses its port. When all ports are taken, opening a fifth server replaces the one opened longest ago: tabs still showing it then load the new one,
  and a tile that was showing it goes back to its two buttons.
- Live reload (WebSocket) works. The server sees the request as local, so dev servers that check the host name accept it.
- Servers that forbid being shown inside another page (the default in some frameworks) still show inside the tile. The app lifts that setting for the
  remote window only.
- If 8443 already goes somewhere else, the row shows that target, and you have to press [Replace and turn on]. If Funnel is exposing 8443, it does not open.
  Ports 8444 to 8446 are never replaced: one that already goes somewhere else, or that Funnel exposes, is skipped.
- Turning it off removes the app's own serve on all four ports. If you set one up yourself, turn it off with `tailscale serve --https=<port> off`.
- While it is off, the browser tile shows how to turn it on and has no button, and a `localhost` link opens this device's own `localhost` as before.
- If you narrowed the Tailscale policy to port 443 (see the security checklist), add `tcp:8443-8446` for your own devices.
- Each port is its own origin, so servers open side by side do not share storage. Cookies ignore the port, so all of them share cookies. Open only servers you trust.

**HTML files on the main PC** open the same way. In a remote window, a path link to an `.html` file on the main PC (in a terminal, document or chat)
opens in a new tab through Local server view, and a browser tile where the main PC opened an HTML file has the same **View here** and **Open in new tab**.
The page can load the images, styles, scripts and fonts next to it, read-only, and its scripts can read those files too. Only files with a web extension are served
(not `.txt`, `.json` or `.md`), and the folder above the file, the app's own folders and names starting with a dot are not.
While Local server view is off, a path link opens the file's source in a document tile as before. An HTML file takes one of the four ports,
like a server.

## Changing the layout remotely

A remote window can also do **new tab · split · new terminal · open file and host tiles · close tile · close tab · move (drag and drop · Alt+Shift+arrow) ·
resize (Ctrl+Alt+arrow) · tab order · rename**. The remote side only **asks** the main PC, and the main PC window makes the actual change — the changed screen
comes back to the remote side as is. So:

- The shell of a new terminal opened remotely is also **opened by the main PC** (the remote side views it together). The main PC screen moves to that tab and tile too, and the remote side follows.
- If the remote side is viewing a **workspace the main PC is not showing**: a new tab is created in that workspace and the main PC screen stays as it is (it shows up when the main PC later goes to that
  workspace). Closing tiles, closing tabs and renaming also work. Actions aimed at the main PC's current tab or tile, such as split, move, resize and tab order, work only while the main PC is showing that workspace
  (with the notice "This only works in the workspace the main PC screen is showing" — so that the main PC screen is not moved
  behind your back).
- **Closing a tile that is still working** (an AI turn running or waiting for permission, or a command running in a terminal) asks once on the remote side, the same as on the main PC. An idle tile closes without asking. On the main PC it closes with no confirmation, and a brief notice appears: "Remote <device> closed a tile".
  If the main PC has an unsaved document or an open DB transaction, it does not close, and the remote side is told why (sort it out on the main PC).
  If the document you edited **in the remote window itself** is unsaved, the remote side asks first, the same as on the PC (**Save and close · Discard and close · Cancel**).
- **If the main PC window is closed (tray), the layout cannot be changed** — "The layout can only be changed while a main PC window is open" appears (the remote side does not open a main PC window
  behind your back).
- A query tile taken over by the remote window closes like any other tile: the main PC tile closes too. If it has unapplied cell changes or an open transaction,
  the remote window asks first, the same as on the PC. Its data tabs can [edit cells](query-tile.md#cell-edit) as on the main PC.
- Pressing too quickly in a row (over 10 times a second) is briefly refused.

## Moving files between this device and the main PC

- **To this device**: right-click a file in a file tile (or several selected files) › **Download to this device**. The files go to the browser's own downloads, one after
  another, up to 48 MB each (a larger file is skipped before reading and the rest still download; the tile says how many were skipped). It uses the same transfer bar
  and [Cancel] as other transfers — [Cancel] stops the rest too. The browser may ask once whether this site may download multiple files. Folders cannot be downloaded
  this way — when a folder is selected (alone or among others), the menu doesn't show the row. The main PC's [Download] and [Export to File Explorer…] are not in a remote window's menu (they open a folder picker on the main PC).
- **To the main PC**: drag files onto a file tile or use [Upload…] — both local tiles (the main PC's disk) and SFTP tiles say "upload" in a remote window. Each file can be up to
  15 MB from a remote window (a larger file is refused before sending). [Import folders…] is not in a remote window.
- **Query tiles** use this device too: **Save as .sql…** (a script tab's right-click menu · `Ctrl+S`) and the results' **Export ▾** › **Save as CSV…** · **Save as JSON…** download the file
  to this device under the suggested name, and **Open SQL file…** (the tile ⋯ menu · `Ctrl+O` · the empty-screen button) opens this device's file picker — the same as dropping a file onto the tile.
- **Wallpaper**: **Settings › Theme** › **Choose image…** opens this device's file picker and uploads the picture (up to 15 MB) to the main PC, where it becomes the wallpaper — the same setting the main PC window uses.
- Rows and buttons that would open a program, dialog or window on the main PC are not shown in a remote window — for example **Open with the default app**, **Show in File Explorer**,
  **Show in folder** and **Edit in external editor** (file, document and image tiles), **Save scrollback…** · **Open session log** · **Edit remote file…** · **Detach to a new window** (a tile's menu),
  **Open in browser** (a port forward — it would open this device's own `127.0.0.1`), the **Browse…** buttons next to path fields (type the path instead), **Open folder** buttons,
  the host dock's config-file gear, **Export settings…** · **Import settings…** (command palette) and the **Updates** rows (Settings › General). Dragging a tab or tile out of a remote window
  does not detach it (moving it inside the window still works). Double-clicking a file the app can't show itself opens it in a preview tile.

## Approving remotely

A remote window also shows the **task plan review card** (inside the AI tile that asked for it), the count badge on the status bar's notification bell, the approval line in the dock's Alerts section, and task plan run result notifications — you can see and approve or reject
task plans raised by the AI without being at the main PC.

- **Approving and changing AI permissions asks once more.** Approving a task plan, changing a task plan's targets, a host's AI permission, a DB connection's AI permission,
  starting an album, widening album permissions, running an orchestration verification, Accept despite failure, deleting an archived album forever, and turning on a local tile's Allow AI to read all show an app modal when pressed remotely (except within the 5 minutes below).
  - **If the main PC's vault has a master password**, you type it again. Once it is confirmed, that remote session does not ask again for 5 minutes.
    The 5 minutes count from the confirmation and do not extend as you use it. Locking the remote window or the session ending clears it, and opening the remote lock screen does not start it.
    After five wrong attempts you are blocked for a while (1 minute), during which even the right password is not accepted —
    the modal tells you "Too many attempts — try again in N s".
  - **If there is no master password**, it does not ask and takes only [Confirm] (the modal says so). That means anyone with a paired device can approve,
    so if you plan to approve remotely, it is better to set a master password in Settings › Security on the main PC.
  - Each confirmation is still used for **that one action only** (within 60 seconds, that one command). Outside the 5 minutes, pressing again asks again.
- **Rejecting and cancelling a run do not ask** (they reduce work).
- Even after approval, the session server always makes the final judgment — it rechecks expiry, run limits, delegation scope and permissions, exactly as for a press on the main PC.
- Actions sent remotely after reconfirmation stay in the main PC's remote access record (the status bar's remote chip · Settings › Remote access) as, for example, "Confirmed and sent — Approve a task plan", with
  the device name (the values of what was approved are not kept). A task plan's audit record does not have the device name yet.
- Changing the auto-approval policy and changing the vault master password still work **only on the main PC**. **Settings › Auto-approval** (and its bundle and allow-list
  screens) is read-only in a remote window — the values are shown, but every control is locked.

Other confirmations in a remote window (such as closing a tile or tab that ends a session) also appear as **app modals**, not the browser's default dialog. In warning confirmations, [Cancel] has the
initial focus, so one Enter does not close a session.

## Using it from a phone

Phones and tablets open the same address too, and **they can do the same as a PC remote** (permission level B). Only the screen fits the phone — when a remote window is narrower than 720px, it becomes the
**mobile screen**.

- **You view one tile at a time.** Clicking the pill in the top strip (the current tile's name and location) shows the tab and tile picker screen — one group per tab, with tile
  rows inside (including agent status). Picking belongs to this phone's screen, so the main PC screen stays as it is (when the main PC switches tabs, the phone follows). The main PC's split
  layout stays as it is, and one tile is shown large on screen — tiles fill to the screen edge with no gaps or rounded corners, and there is no tile header (name, chip row;
  the top strip's pill gives the name). The **×** (close tab) on a group's header asks the main PC (it asks once if a tile in the tab is still working). The small **×** at the right of
  each tile row closes that tile the same way as the ⋯ menu's close (it asks once if the tile is still working, and closing a tab's last tile closes the tab). Tapping the rest of the row
  only picks the tile.
  **New tab** at the bottom of that screen opens the open sheet below, set to **New tab**. The **gear** in the head is the phone settings screen.
- **Tile menu**: the **⋯** to the right of the top strip's pill opens the same menu as the ⋯ in a PC tile header (Server › Forwarding · remote files · tmux sessions · AI permissions ·
  output · close …). Buttons that exist only in the header also appear at the top of this menu — **Open folder** on local terminals, **Open branch tile**. A phone is always one tile in one window, so **Split · Detach ▸** (split left and right · split top and bottom · detach to a new window) is not in this
  menu or the long-press menu (PCs have it, and wide remote windows have it as **Split ▸** without detach). The menu you get by long-pressing the terminal (copy, paste …) is unchanged.
- **Open sheet**: pressing **+** in the top strip (or New tab on the picker screen) brings up a sheet from the bottom — New tile (default shell · each enabled AI agent ·
  local files), recent hosts (a green dot if connected), **All hosts · projects · DB**, past conversations, task plans (with the number awaiting review), and at the bottom [Alerts] and
  [Settings]. At the top, **[This tab | New tab]** picks where it opens:
  - **This tab** (the default from **+** in the top strip) adds the tile to the tab you are viewing, and the phone shows the new tile right away. The main PC places it in that tab
    the same way as on the PC and switches its own screen to that tab too (the same as opening a tile from a PC remote).
  - **New tab** (the default from New tab on the picker screen) opens **a new tab holding only that**, and the phone goes to that tab. A new tab lands in the workspace the phone is viewing
    if opened from the top strip, or in the workspace that screen was showing if opened from the picker screen.
  - **This tab** is off when the sheet was opened for another workspace, when there is no tab, or while the main PC is showing a different workspace (a line under the buttons says so).
  - **All hosts · projects · DB** follows the same choice for hosts and DB. Projects open the same way as on the PC (an open project tab, or its own tab).
  - Closing with nothing picked (clicking outside · Esc · ×) creates nothing.
- **All hosts · projects · DB**: pick hosts, projects or DB with tabs, and below "Recent" stands the same folder tree as the desktop dock. Click a folder row to expand or collapse it.
  Clicking an item row only selects it, and a button appears on the right — hosts [Connect] · projects [Open] · DB [Open query]. Double-click, drag and drop, and
  folder editing are not on the phone (use the main PC or a PC remote).
- **Workspace chips**: with two or more workspaces, a pill per workspace (`name tab-count`) stands below the picker screen's head — the selected one has an accent surface, and
  a small dot shows if that workspace has an agent waiting for you (waiting for permission; otherwise the most urgent state, in the order finished then running). Swipe sideways if there are many.
  Clicking a chip shows that workspace **on the picker screen only** (its head title becomes that name too), and you must click a tile row for the phone to go to that workspace, tab and tile
  — the main PC screen does not move. Pressing **New tab** in that state creates it in that workspace. A chip for a workspace the main PC has not opened yet
  shows only the notice "Not opened on the main PC yet", and New tab is off.
- **AI tiles** show the form open on the main PC. A terminal tile uses the key strip. A chat tile has its own message box.
- **Voice input**: in a chat tile or the side chat, the send button is a **microphone** while the message box is empty. Tap it and speak. The words go into the box at the cursor and are not sent, so you can fix them and then send. Type something (or attach a file) and the send button comes back.
  In a phone browser it uses the browser's speech recognition: the browser asks for the microphone the first time, the microphone is outlined while it listens, and tapping it again stops. Browsers without speech recognition do not show it. In the Android app it opens the phone's speech recognition screen (see below).
- **Side chat**: the speech bubble in the top strip opens the phone side chat.
- **Bottom key strip**: (input mode) · **Ctrl** · Esc · Tab · arrows · ^C (Ctrl+C) · ⏎ (Enter) — the order and hiding after the leftmost input mode button are set under the key strip in phone
  settings. **Ctrl** stays on after one press and applies to **the next key** (Ctrl then `c` = Ctrl+C; an arrow = Ctrl+arrow). Pressing it again turns it off.
- **Input goes through the input box by default.** A phone's on-screen keyboard (word suggestions, Hangul composition) tends to drop or double characters when typing directly in a terminal, so a one-line input box always stands above the key
  strip. Clicking the terminal also brings the keyboard up in that box (drag to scroll and long-press for the menu still work).
  - **Send** (or the keyboard's send / Enter) = text + Enter. If the box is empty, just Enter.
  - **Insert** = text only, with no Enter — before Tab completion, or when continuing a vim `:` command.
  - Pressing the keyboard's delete (⌫) with an empty box deletes one character in the shell (a character already sent).
  - With Ctrl on in the strip, typing one character in an empty box sends Ctrl+that character right away (the box is cleared).
- **Switching to direct typing**: the **leftmost button** on the key strip (**가** in input box mode, a keyboard icon in direct typing) toggles between them — direct typing has no box, and you tap the
  terminal and type straight into it with the on-screen keyboard (the old way). This is the same value as phone settings › This device › Input and is remembered **in that browser only**.
- **A phone does not set the shell size.** Typing on a phone leaves the shell size of the main PC window as it is, and the phone draws at the main PC's size (swipe sideways if it overflows;
  the phone layout has no border or card). To fit the phone's screen size, turn on **⤢** at the left end of the status strip (Fit to this device; shown only while a terminal tile is showing; a wide-screen tablet uses [Fit this device] on the tag or
  card) — the shell takes the phone's size right away, without typing (the same as the card's [Fit this window]). While ⤢ is on, opening the page or showing another
  tile fits the phone again. When the main PC (or another window) takes the size back (by typing, for example), ⤢ turns itself off and the phone draws at that size again.
  This choice is remembered in that browser.
- **Phone settings** (the gear at the right end of the top strip · [Settings] in the sheet · the gear on the picker screen): **This device** — terminal font size (8–24; when it matches the main PC's value, it follows the main PC again) ·
  Fit to this device (the same value as ⤢) · Input (Input box (default) · Direct — the same value as the key strip's leftmost button) · Key strip (turn each key on or off, reorder) · Theme (**Main PC** (default — the main PC's theme settings as they are) · System = the phone's brightness · Light · Dark). These values are saved **in that
  browser only**, and the main PC's settings do not change (they apply only to the phone screen). **Main PC** — auto-approval can be changed only on the main PC, so only its current
  state shows · notification settings. **Manage this device** — Lock now (same as the status bar lock — the vault locks too) · Disconnect (closes this remote session —
  opening it again shows the unlock screen) · Unpair this device (to use it again, allow it anew on the main PC). [Open all settings] at the very bottom is the same settings screen as on a PC.
- **Scroll · copy**: drag the terminal up and down to see past output. **Long-press** a word to select it, and keep your finger down and drag to
  extend the selection (hold your finger at the top or bottom edge to scroll on while selecting) — when you lift, **two handles** stand at the ends of the selection and a small bar shows above it (**Copy · Paste · Select all**, plus **Ask the side chat** on local and SSH terminal tiles).
  Drag a handle to move that end. Long-pressing an empty spot shows the tile menu right away. Tap the terminal to
  clear the selection. If the on-screen keyboard is up, it goes down when you long-press; the screen keeps its height until you lift, so the text does not move under your finger. In the **side chat** and in a **document tile**, long-press selects text the way the browser does (its own handles), and the app's bar (**Copy · Select all**) shows
  above the selection in place of the browser's. Long-pressing a **link** there shows **Open link · Copy link**, and long-pressing an empty spot of a document shows its body menu (Select all · Find · Edit · New document).
  In a **text box** (chat input, file path, SQL or document editor, settings …), long-press shows the app's bar as well — **Cut · Copy · Paste · Select all**,
  or **Paste · Select all** when nothing is selected. The keyboard stays up.
  In a **file tile**, long-press a row for its menu (rows do not drag on a phone or touch device).
- **Data · battery**: terminal tiles not on screen, and terminals while the phone browser is in the background, stop receiving after a short while. When you return, the output from that gap
  is received and drawn (if too much piled up, there is a "some output was lost" notice). If you return after a long time in the background and the connection is cut, the page reloads and
  reattaches (right away, unless the remote lock screen is up).
- **Coming back to the same tile**: the phone remembers the last tab and tile you were viewing **in that browser** (a PC remote does too). When the page reloads — after the
  browser was in the background for a while, or after a refresh — it opens on that tile even if the main PC moved to another tab in the meantime. If that tile (and its tab) was
  closed, it follows the main PC as before. While the page stays open, the phone still follows the main PC when it switches tabs.
- The task plan review card, approval confirmation dialog and tile menu also fit the phone's width, and buttons are finger-sized.
- On touch devices, terminals draw with the default renderer rather than the GPU (WebGL) (to avoid phone GPU memory problems and a broken screen when returning from the background).

## Current limits

- **Layout actions that do not work remotely**: dragging and dropping several hosts (a folder) at once to open them in a grid · dragging a split line to change the ratio (only the remote screen changes briefly, and the
  main PC screen overwrites it) · creating a new worktree for a project · opening with a setup script attached (do these on the main PC).
- A remote terminal tile only attaches to sessions the main PC opened — an SSH tile the main PC has not connected yet shows "This tile's session is not open on the main PC yet",
  and follows soon after the main PC connects. [Reconnect] on an ended session is also done on the main PC.
- The main PC's auxiliary windows (detached windows) do not show remotely — only the main window's workspaces.
- The main PC's file and folder pickers, opening the main PC's Explorer, dragging out to Explorer, detaching a tile to a new window and opening in the main PC's editor do not work remotely —
  the rows that need them are hidden, or (query tiles) use this device's own picker and downloads instead.
- A phone has no **split line dragging or drag and drop** (it is a screen that views one tile at a time). To change the layout, use + in the top strip (this tab or a new tab) and close with × on the picker screen or in the tile ⋯ menu (splitting is done on the main PC or a PC remote).
- Full-screen programs (vim, htop …) have no scrollback, so finger selection there covers only what is on screen.
- There is no pinch zoom that enlarges only the terminal text (the browser's own zoom works).
- The gateway screens (pairing · unlock) use the language set on the main PC.

## Android app

The Aynx Android app opens the same `https://<name>/` address as a phone browser. It shows the same remote window, and pairing and the remote lock screen work the same way.
The default device name ends in **Aynx** (`My Phone · Aynx`, or `Aynx · Android` without a Tailscale name).

To install it, download `Aynx_<version>_android.apk` from the [latest release](https://github.com/lzyxion/aynx/releases/latest) on the phone (Android 10 or later) and open it.
The first time, Android asks you to allow installing apps from your browser or file manager (**Install unknown apps**).
Every release is signed with the same key, so a newer APK installs over the old one and keeps your address and settings. To build it yourself instead, follow `android/README.md`.

What the app adds:

- **Phone notifications.** Alerts that a browser would show as web notifications appear as Android notifications.
- **Keep connected in the background.** A switch in the app keeps a connection to the main PC open after you leave the app. While its notification (**Connected to main PC**) is showing,
  **turn finished, permission request and task plan approval** alerts keep arriving as phone notifications. They arrive while the phone sleeps and after the remote window locks.
  The title names the tile, such as `proj / main · Claude Code` (its project and worktree or its tab's name, then the tile), and the line below shows the conversation title and what happened. A conversation with no title yet shows the opening words of your first message. A task plan alert shows the plan's title. The rest of the conversation and commands are never shown. Tapping a turn finished or permission alert opens the app on that tile (a task plan alert opens the task plans screen). Only the phone moves to it, and the main PC screen stays as it is. If the tile has closed, the app just opens. They follow the same [remote alert rules](settings.md#messenger) as messenger notifications on the main PC: the switch for that kind of alert, **Send when** (judged at the main PC), and turn finished alerts only for turns that took longer than 1 minute. The **Aynx phone app** switch in **Settings › Notifications › Remote alerts** (on by default) turns all three off.
  Other notifications still come from the app's page, which Android pauses after a few minutes in the background (see the limits below).
  The notification also counts AI tiles, for example `2 running · 1 waiting for permission · 3 finished`. Finished counts tiles whose turn ended and that you have not looked at yet. Looking at the tile in any window clears it. A count of 0 is left out, and the notification shows only its title when all three are 0. On Android 16 and later (on phones with Live Updates), the status bar also shows the most urgent count as a chip, such as `Perm 1`, then `Done 3`, then `Run 2`. With all three at 0 it shows only the app icon.
  The counts come over the same background connection, so they stay current while the phone sleeps, and are removed when that connection drops or the main PC's main window closes.
  It counts the AI tiles of the main PC's main window, using the same status dots you see in the app. Tiles that are only in another main PC window are not counted. It shows numbers only, never tile names. The counts are shown even when the phone app switch is off.
- **Saving to Downloads.** **Download to this device** and the query tile's save and export rows save files to the phone's Downloads folder.
- **Share to Aynx.** In another app, tap **Share** and pick **Aynx**. Aynx comes to the front and the remote window asks where to put the text or files. Pick a tile and they go into its input box. Nothing is sent until you send it.
  If the remote window is locked or not connected yet, the app keeps the shared items until it opens. Up to 8 files of 15 MB each are received; longer text is cut. Only the latest share is kept, and it is lost if Android closes the app.
- **Voice input.** The microphone in a chat message box opens Android's speech recognition screen (from Google or another voice app on the phone), and what you said goes into the box without being sent.
  The Aynx app itself has no microphone permission. The voice app records. If the phone has no speech recognition app, the microphone does not show.
- Links that leave the gateway address open in the phone's browser.
- **Local servers open inside the app.** A server opened with [Local server view](#viewing-a-local-server-on-the-main-pc) opens in a separate screen in the app instead of a browser tab, so it does not ask you to pair or unlock again.
  The bar at the top has **Close** and **Reload**, and Back goes back a page before it closes the screen. Links to other sites open in the phone's browser.
  The screen closes when the remote window reloads or locks. File uploads and downloads do not work in it.
- **Unlock with biometrics.** If the main PC has a master password, tick **Unlock with biometrics next time** on the unlock screen and unlock with the password once.
  The phone asks for your fingerprint (or another strong biometric) and keeps the password encrypted on the phone. After that the unlock screen asks for your biometric when it opens, and **Unlock with biometrics** asks again if you cancelled.
  Actions that ask for the master password again in the remote window use it too. Cancel the prompt to type the password instead.
  The saved password is removed when you enroll a new biometric, change the address, or when it no longer matches (for example after you change the master password on the main PC).
  To turn it off, open the app's connection settings (long-press the app icon) and press **Turn off** next to **Unlock with biometrics**.
  Anyone who has your phone and a biometric enrolled on it can open the remote window this way.
- **App updates.** When the main PC runs a newer Aynx than the app, the remote window tells you once, and **Settings** shows **App version** with the new version.
  Press **Update** and your browser downloads that version's APK from the GitHub release. When it finishes, tap the download notification to install it over the app.
  The app never checks for updates on its own and cannot install anything itself.
  **Skip this version** stops the notice for that version. The **App version** row stays.

Limits:

- The Tailscale app must be running and connected on the phone.
- Background alerts arrive only while **Connected to main PC** is showing. They stop when you press **Disconnect**, swipe the app away or restart the phone, until you open the app again.
  With **Send when** set to **Always** they also arrive while you are at the main PC. With **Away only** (the default) they arrive only while the main PC is away.
- Only the three alerts above arrive that way. Other notifications (a long command finishing, task plan results, the side chat) arrive only while the app's page is running.
  Android pauses it after about five minutes in the background, and some phones pause it within a minute. For those, use [messenger notifications](messenger.md).
- When the remote window locks (idle auto-lock or the 12-hour limit), the three alerts above keep arriving. Other notifications stop until you unlock it again.
- The update follows the main PC's version. If that version's release is not published yet, the download fails.
