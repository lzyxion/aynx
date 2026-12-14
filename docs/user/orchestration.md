# Orchestration guide

**A person sets the scope and opens an album. A producer AI splits the work into tracks and hands them to artist AIs.** Artists run without a screen (headless), and
the app combines their results into one branch. You open an album by typing `/album` in a chat tile. That chat becomes the producer, and you watch from the progress pane beside it.
You answer the artists' approval cards, can pause or cut things off at any time, and at the end merge into main with the **▶|** button on the progress pane's transport bar (or let an album you opted in merge itself).

| Screen term | Meaning |
|---|---|
| **Album** | One orchestration. It runs in **one local git repository** |
| **Track** | One task inside an album |
| **Artist** | A profile for an AI that does the work (Worker or Reviewer). It holds no permissions — permissions are set per album |
| **Producer** | The AI chat that coordinates the album. It is read-only and does not edit files itself |

You do three things.

1. **Open an album** — in a chat tile opened in the repository, send `/album <goal>`, optionally with `@artist` mentions. The album takes the rest of its configuration from the last album in that repository.
2. **Step in when needed** — answer an artist's approval card, change album permissions, confirm verification runs, accept or reject, pause or cut things off.
3. **Merge into main** — when the album is done (or stopped), press **▶|** (Merge into main) in the middle of the transport bar, or turn on **Auto-merge when complete** for that album. Nothing is pushed.

Before you start:

- **Usage goes fast.** Several AIs run at once and the app wakes the producer by itself, so an album uses your CLI plan's limits much faster than one chat.
- **Artists inherit permissions.** They follow the producer chat's permission mode and your user-level CLI rules ([Permissions](#album-perms)). Anything outside that waits for you on an approval card.
- **main does not change until you merge.** Artists work in their own worktrees, and the app stacks accepted tracks on a separate integration branch. Your main working folder and branch stay as they are until you press **▶|**.
- **Closing the tab does not stop the album.** The producer and artists keep running on the session server. Open the album's row in past conversations to watch it again.

The producer CLIs are Claude Code, Codex and Antigravity (`agy`, experimental). Artists can use all three. For each track, an artist works in a **git worktree** of the repository (a separate working folder and branch).
Remote (SSH) artists do not exist yet.

---

<a id="screen"></a>
## 1. Where albums live

An album you open with `/album` lives in the tab where you opened it: the producer chat in the tile's place and the **Album progress** pane on its right ([Progress pane](#pane)).
There is no separate album list. You find an album again in **past conversations**: the producer's conversation row carries a mark while the album needs you.

| Mark | Meaning |
|---|---|
| **Album · running** | The album is running |
| **Album · n awaiting approval** | Artists are waiting for your approval |
| **Album · paused** | Paused, on hold, or ended early with artist worktrees left |
| **Album · ready to merge** | Ended and not merged yet |

- The mark appears in a chat tile's ⋯ › **Find past conversations**, in the **Past conversations** list of a project's start screen, and in the phone's conversation list. It goes away once the album is merged or its worktrees are cleaned up.
- One album shows as one row: the conversation the producer chat continues now. A Codex or Antigravity producer runs in the app's own folder, so its row is listed under the album's repository instead.
- Opening the row of a running album goes back to its producer and opens the progress pane. Opening the row of an ended album opens that conversation in a chat tile with the progress pane beside it. If the conversation is already open in another tab, the app goes to that tab.
- The progress pane is the album's only screen. There is no separate album tab. A saved album tab from an earlier version is dropped when the app loads its tabs.

<a id="pane"></a>
### Progress pane

The **Album progress** pane opens beside the producer when you send `/album`. From top to bottom:

- **Album head**: the cover, `ALBUM · state`, the name (click it to rename), the folder, track and accepted counts, the integration commit and the elapsed time, then the artists with their roles and CLIs. **Album permissions** and **⋯** sit on the right.
  When the album stops at a limit, the state line names it, for example "ALBUM · Paused · Used up the coordination time limit (2:00:00)". Limits are not shown otherwise.
- **Chip row** (only while the album runs): the permission mode the artists inherit (click it to open Album permissions), the number of Deny rules, and the verification command.
- **Bands** for anything that needs you: approval cards that belong to no track, a pause note (with **Resume**, or **Take over with a new producer** when the producer is gone), a hold (with **Release hold**, **Reconcile** or **Album permissions**), and leftover server temp folders (**Open** · **Remove anyway**).
- **Track table**: `#` · track · progress (time, with the turn below). The `#` cell shows the state as one mark: rhythm bars while an artist works or a Reviewer reviews, `!` when only you can resolve something (an approval card, a blocked artist, a conflict, a verification to confirm or a failed one), ✓ when accepted, ❚❚ when its artist is idle, ✕ when cancelled, and the number while it waits.
  Under the track name you see the artist and what is happening now, for example "♪ Editing files · a8.txt" or "Waiting for approval · Running a command git status". These are the same words as the last line of the track view. A row that needs you turns orange. A reported track does not, because the producer decides it. An artist's approval card sits right under its track's row.
- When the album has ended: the last verification line.
- **Transport bar** at the bottom, in every state except read-only: **■ Stop** (asks first), the big button in the middle, **✕** to interrupt the producer's reply (its queue is held), the artist and review counts, a bell with the number of things that need you (click it to open that track; it is dimmed when there is nothing), and the coordination time bar (elapsed / limit).
  While the album runs, the left side shows the track playing now and the middle button is **❚❚ Pause** / **▶ Resume**. A stopped album keeps the bar with "Album stopped", when you stopped it, and a gray time bar. Its middle button becomes **▶|** ([Merge into main](#merge)) and is on when at least one track was accepted and integrated. Otherwise it stays off with "No accepted tracks, so there is nothing to merge".
  A done album shows "Album done · ready to merge into main", and the middle button becomes **▶|** ([Merge into main](#merge)). After the merge the left side says "Merged into main" with the commit, and the button turns off.

Click a track to see it inside the pane. From the top: the **brief** the producer gave the artist (the full text, folded to three lines), the decision blocks below, the timeline of what the artist did, the **report** card once the artist reports (outcome, time, commit, summary, notes and changed files) and, when a Reviewer judged it, one review line. A track that needs a decision (a verification run to confirm, a failed verification to override, a conflict to reconcile, an artist that needs you) shows that decision above its timeline.
Closing the pane only closes the view; the album keeps running, and the producer tile's progress button opens it again.
The pane's **⋯** menu has **View changes** (the integration so far, in a diff tile; the repository must be in the project dock), **Export to branch**, and **Discard album…** for an album you will not merge. If the album is running, the app asks to stop it first. Then the same [Clean up](#cleanup-note) window opens with every work folder it can delete selected, including those under "Check before picking". The album is marked discarded even if some folders could not be deleted, and its mark leaves past conversations. Track branches that were never integrated stay, so the work can be recovered; the window says how many. Folders that were in use are retried by the app, and you can also clean them up from the command palette.

<a id="artists"></a>
## 2. Artists — who does the work

Artists live in **Settings › Artists**. There are no artists at first. Press **Create default artists** there, or just send `/album`: the app creates
two artists with the CLIs installed on this PC, **Builder** (Worker) and **Reviewer** (Reviewer). With both Claude Code and Codex installed, Builder uses Claude Code and Reviewer uses Codex. With one, both use it.
You can change them or make your own at any time.

| Field | Meaning |
|---|---|
| Name · icon | Names are 1–40 characters. The name is what you `@mention` in `/album` (case does not matter). If two artists share a name, a mention of it is refused, so keep names distinct |
| CLI | Claude Code · Codex · Antigravity (experimental — offered only when `agy` is installed, and never used for the default artists) |
| Kind | **Worker** (edits in a worktree, commits and reports) · **Reviewer** (only reads the reported commit and gives a verdict). It cannot be changed after creation |
| Model · effort | Blank uses that CLI's default |
| Instructions | Text for this artist (up to 4 KiB). Do not put secrets here — it is written as is to a file in the settings folder |

- **Permissions are not here.** An artist follows the mode chip of the chat tile that opened the album. An artist only says "who does the work".
- Changes reach the in-progress albums it participates in **from the next turn**. If you change the CLI, a running attempt cannot continue, and the producer must start a new one.
- An artist participating in an active album (Running · Paused · Stopping) cannot be deleted.

<a id="album-start"></a>
## 3. Opening an album — `/album` in a chat tile

**An album comes into being only when a person sends `/album` in a chat tile.** AI and MCP have no way to open an album or widen its configuration.

1. In a local Claude Code, Codex or Antigravity chat tile, type `/album <goal>` (it is also in the `/` menu). Add `@name` mentions to choose artists (a menu lists them as you type). With no mention, the album uses the last lineup for that repository.
2. Send it. The chat turns into the album's **producer** in the same spot (its head shows **Producer**), the goal becomes the producer's first message, and the **Album progress** pane opens on the right of the same tab.
   The album name is the first line of the goal.

Other ways in, all ending in the same `/album`:

- **Hand off to an album** in the tile menu of a local Claude Code or Codex terminal AI tile turns that tile into the chat form and fills in `/album `. Nothing is sent until you send it.

What the album gets:

- **Repository (studio)** — the git repository of the chat's conversation folder (or of the tile's folder if the chat has no conversation yet). It must be a **main repository** with an initial commit (linked worktrees and
  junctions cannot be used). Artist worktrees are created in the `<repository name>-wt` folder next to the repository.
- **Producer** — the same CLI, model and effort as the chat. The producer is a new process that continues a fork of the chat's conversation, so the chat's history is still in your conversation list.
  The chat tile itself closes once the producer has started. If the album cannot open, the tile and your text stay as they were and the reason shows under the input box.
- **Album permission mode** — taken from the chat's permission mode chip ([Permissions](#album-perms) below). An Antigravity chat's `default`, `acceptEdits` and `auto` give the same three levels as Claude's. Plan mode and Codex read-only mode cannot open an album. A Claude chat on bypass permissions or a Codex chat on Full access does not pass that on: the album starts at the edit level, and you get a one-line notice.
- **External MCP servers** you picked for that chat are given to the album's Claude Code artists too (not yet to Codex artists).
- **Everything else carries over from the last album in that repository**: acceptance rules, rework limit, wake-up limit, verification command and limits. The first album in a repository has one Worker and one Reviewer needing 1 pass, no verification command and the default limits.
- **Risky settings never carry over.** Full auto, Run automatically (verification), producer plan tools and auto-merge always start off, and Workers start at Auto edit. Turn them on in [Album permissions](#permissions), which asks for the risk confirmation.

If there are no artists yet, sending `/album` first creates the two default artists ([Artists](#artists)).
At most **two** albums can be active. `/album` is not offered in remote windows or remote chat tiles.

<a id="album-perms"></a>
### Permissions

**Artists follow the producer chat's permission mode.** The mode chip in the producer's head opens **Album permission mode**. A change applies to artists from their next turn, and a change that widens asks for the master password in a remote window.
Inside its own worktree, an artist always edits files without asking. The mode decides what happens with commands, MCP tools and anything outside the worktree.

| Mode | Claude Code artists | Codex artists |
|---|---|---|
| `default` (Claude) · Ask for approval (Codex) | Every command asks with an approval card, except ones allowed for this album and the read-only commands Claude Code itself runs without asking (such as `node -v` or `git status`). Shell commands that only write files inside the worktree count as edits | Runs inside the sandbox without asking · anything outside asks |
| `acceptEdits` (Claude) · Approve for me (Codex) | Commands your own Claude allow rules cover run without asking · others ask | Like Ask for approval, but Codex's own automatic review looks at requests first |
| `auto` (Claude) | Claude Code's automatic judgment decides · what it does not allow asks | — |

Antigravity artists ignore the mode. In every mode they edit inside the worktree without asking, and every command, MCP tool and edit outside the worktree waits for an approval card, unless your own Antigravity permission grants allow it. Aynx never puts Antigravity in its own `auto` mode, because that mode writes outside the worktree without asking.

Each artist in the album also has a permission grade in [Album permissions](#permissions):

| Permission | Claude Code | Codex |
|---|---|---|
| **Read** | The artist is in the album but cannot be given work — if the producer tries to start it, the request is refused, and the producer asks a person to raise it | Same |
| **Auto edit** (medium risk) | Follows the album permission mode above | Follows the album permission mode above |
| **Full auto** (high risk) | Runs everything without asking · no sandbox | Runs everything without asking · no sandbox |

Antigravity artists cannot be given Full auto. Antigravity has no sandbox, so Aynx answering each action is the only gate.

A Reviewer is always read-only — instead of a permission field it has an acceptance rule field.

- **Anything outside the scope waits for a person** on an approval card in the progress pane ([Approval cards](#approval)). The CLI's own questions and plan prompts are refused, because nobody is in an artist's conversation.
- **Allowing a command also entrusts the scripts that command calls.** `npm run` and the like call the `package.json` scripts, and the artist can change those. This goes for your own allow rules and for **Allow for this album**.
- **Artists take only your user-level permission rules and MCP servers from your CLI settings.** Claude artists read the `permissions` allow and deny rules in your user `settings.json` and the user-scope MCP servers in `.claude.json` (under `CLAUDE_CONFIG_DIR` if you set it). With `default`, only the deny rules apply. Deny rules also apply to Full auto artists and to Reviewers.
  Codex artists read your own Codex home folder, so your Codex rules and MCP servers apply as they are. Hooks, plugins and your default permission mode are not used.
  Antigravity artists use your own Antigravity settings folder, so your MCP servers apply. The permission grants in your shared `~/.gemini/config/config.json` (`globalPermissionGrants`) also apply: Antigravity runs what they allow without asking, and Aynx does not see it. The permission rules in the CLI's `settings.json` do not apply.
- **Project settings are never loaded for artists.** `.claude/`, `.mcp.json`, `.codex/config.toml` and `.codex/rules/` in the repository or the worktree do not apply, whatever folders you trust in Codex, so an artist cannot widen its own next turn by writing them.
- Claude artists do not read the global `~/.claude/CLAUDE.md` on their own, so the app includes it along with the artist's instructions. The repository's `CLAUDE.md` (or `AGENTS.md` if
  there is no `CLAUDE.md`) is included the same way, with the files it imports with `@`; imports that point outside the repository are left out.
  Codex artists always load `~/.codex/AGENTS.md`.
- Network access is always on for Codex artists.

**Acceptance rules** — "Needs N pass(es) to accept" on a Reviewer row (0–3; 0 means no required review). For the producer to accept a track, the current configuration's pass count must be met. If it is not,
the acceptance is refused and the producer is told what is missing. **A person's acceptance overrides the rule and records the skipped rule as a waiver.** Verification → integration cannot be removed by a rule.

### Verification

A one-line command (e.g. `npm ci && npm test` — none means no verification) and a mode (**Ask a person** · **Run automatically**). The command, its time limit, kept folders, cache key files and extra environment
variable names carry over from the last album in the repository. **Only a person sets the verification command**, in [Album permissions](#permissions), and **only until the album's first verification runs**. After that it is locked. See [Verify before accepting](#verify) for details.

**Auto-merge when complete** is off when an album opens. It needs a verification command. See [Merge into main](#merge).

### Limits · Other

| Field | Default | Range | After the album starts |
|---|---|---|---|
| Concurrent artists | 3 | 1–3 | **Fixed** |
| Total artists | 8 | 1–8 | **Fixed** |
| Coordination time (min) | 120 | 1–120 | **Fixed** |
| Turn timeout (min) — the longest one artist turn can run; past it, the app ends the turn | 60 | 1–240 | **Fixed** |
| Total verdicts | 6 | 1–20 | **Fixed** |
| Rework limit — how many times the same track can be sent back to work after a rejection; past it, the producer cannot start it again | 3 | 0–10 | [Album permissions] |
| Wake-ups between human messages ([Aynx woke the producer](#wake)) | 30 | 0–200 (0 = off) | [Album permissions] |
| Allow producer plan tools | Off | On · Off | [Album permissions] |

The fixed limits come from the last album in the repository (or the defaults) and cannot change after the album opens.
If you turn on any of **Full auto · Run automatically (verification) · producer plan tools · auto-merge** in [Album permissions], a risk box appears, and you must check **I understand the risks and delegate this scope for this studio** before you can apply.
With plan tools on, the producer can create and change task plans.

<a id="after-album"></a>
### After the album

When the album ends (completed, stopped or discarded), the producer tile turns back into a regular chat tile by itself as soon as the producer finishes its last reply. There is nothing to press. The conversation above, with the album's start, wake-ups and end, stays where it was, and the progress pane stays beside it. You can write right away. The CLI starts when you send your next message, with the producer's model, effort and permission mode.
While the album runs, its producer's conversation cannot be continued in another chat tile or a side chat.
For an Antigravity producer, the chat continues as a fork of the producer's conversation in the repository folder, so it uses your usual Antigravity agent. For a Codex producer with no permission mode chosen, the chat starts in Read Only, because the producer's read-only setting stays with that conversation. Change the mode chip to let it edit.
If you change files in the main working folder from this chat and then press **▶|**, the merge is refused until those changes are committed or moved away.

<a id="producer"></a>
## 4. Producer — the chat that coordinates the album

The producer is **the chat in the spot where you sent `/album`**. It splits the work into tracks (so that edit scopes do not overlap) and starts artists chosen from those in the album. It cannot choose a CLI, model or permissions, only
a name — the app adds the rest from the album configuration and the artist list.

- **It is read-only.** A Claude producer has read tools only, and a Codex producer has a read-only sandbox only. An Antigravity producer runs as an agent Aynx writes for it, with `read_file` and the Aynx tools only. If Antigravity does not apply that agent, the album does not open. File changes, wider command scope, external MCP and web search cannot be allowed
  even through a permission card — they are refused with no card, and one line appears: "The producer cannot change files or widen its command scope — hand that to a worker".
- **Only two kinds of card can be [Allow]ed by a person**, and only for a Claude or Antigravity producer: reading files outside the album's repository, and Aynx DB reads. A Codex producer has no cards, and its DB query is allowed in advance — in either case, the connection's AI permission decides whether rows can be read.
- **Its lifetime is the album.** Closing the producer tile, the progress pane or the tab does not cut it off. Open the album's row in past conversations to carry on with the same chat. One chat belongs to only one album.
- **It cannot answer artists' approval cards.** Only a person can.
- It ends with the end of the album (it closes the moment it is idle, and is cut off and closed within 10 minutes at the latest) or a session server restart. To stop only its current reply, press **✕** on the [transport bar](#pane). To block its coordination, [Pause](#brakes) the album.
- Messages sent during a reply wait in a **queue** (up to 3) and are delivered when the turn ends. **Stop reply** (✕) stops only the reply and holds the queue · **Interrupt and deliver** interrupts and sends the queued messages right away.
- Click the model and effort in the head to change them during the conversation (from the next turn).

<a id="wake"></a>
### Aynx woke the producer

When something happens in the album while the producer is idle (a report, a block, a verdict, an integration, a conflict, a verification failure, a person's acceptance, rejection or resume, a change to album permissions, and so on), **the app wakes the producer.** This appears in the middle of the chat
as a dashed pill: "Aynx woke the producer · #1 reported".

- The app writes the wake-up text in a fixed form — it carries **only IDs, numbers and kind words**, with no free text such as titles, reports, conversations or commands. Kind words can be influenced by an AI's report, so they are not a person's instruction or approval.
- The app wakes the producer only when the album is running, there is no hold and the producer is idle. It does not wake on pause, on hold or at the coordination limit.
- Limits: **wake-ups between human messages** (default 30 · back to 0 when a person speaks) · **200 total per album** (fixed, never reset) · at least 20 seconds apart · stops after 3 consecutive wake-ups with no response · a woken turn has a 30-minute time limit.
- When waking stops, a band appears in the chat and you get a notification. **Message the chat to continue.**

<a id="permissions"></a>
## 5. Album permissions — changing the configuration midway

**Album permissions** in the album head of the progress pane (only when Running or Paused) is where you change the configuration, and the mode chip in the producer's head changes the [album permission mode](#album-perms). **Only a person can change either.** AI and MCP have no way to write them.

![Album permissions opened beside a running album](../images/guides/orch-permissions.png)

- What can change: adding and removing artists · permissions · acceptance rules · rework limit · verification mode (Ask a person ↔ Run automatically) · auto-merge · plan tools · wake-up limit.
- **Verification command** — you can enter or change the command and its time limit **until the album's first verification runs**. After that the field shows "Cannot change after the first verification." The next `/album` in the same repository starts with the command you set here.
- What cannot change: **the five limits** ("Fixed" in the table above), and the verification command after the first verification. To change them, open a new album.
- **Allowed for this album** lists what you allowed with [Allow for this album](#approval) on approval cards. **Remove** takes one out. Artists are asked again from their next turn.
- **Widening and narrowing both apply from the next turn.** A running turn finishes as it is. The app wakes the producer with "Album permissions changed" to tell it.
- An attempt by an artist removed from the album cannot continue to its next turn.

At the bottom of the panel, you can see whether this change will **Widen execution scope** or **Keep or narrow scope**. The server judges this again.

| Widens | Does not widen |
|---|---|
| Raising a permission · adding a Worker above Read | Lowering a permission · removing an artist |
| A wider album permission mode (mode chip) | A narrower album permission mode |
| — | Removing an item from Allowed for this album |
| Entering or changing the verification command · raising its time limit | — |
| Verification Ask a person → Run automatically | Run automatically → Ask a person |
| Turning plan tools on | Turning plan tools off |
| Turning auto-merge on | Turning auto-merge off |
| Raising the wake-up limit · raising the rework limit | Lowering the wake-up limit · lowering the rework limit |
| Removing a required review · lowering the pass count | Adding a required review · raising the pass count · adding a Reviewer · adding an artist at Read |

Widening from a remote web window asks for the master password again (changes with no widening do not ask). If another window changed it first, the latest configuration is reloaded and you are asked to review it again.

<a id="album"></a>
## 6. Watching from the progress pane

The [progress pane](#pane) is where you watch an album. Its head shows the repository, track count, accepted count, integration head and participating artists. Pause, resume, stop and, once the album is done or stopped, **▶|** Merge into main are on the transport bar; View changes, Export to branch and Discard album… are in **⋯**. Export to branch is off while the album has changed nothing.


### Album states

| State | Meaning |
|---|---|
| Running | The producer can use coordination tools |
| Paused | **Coordination paused — artists keep running.** Coordination tools are refused. The state line and the pause band in the progress pane show why: [Pause](#brakes) · the producer exited · coordination time limit · on hold |
| Stopping · Stopped | [Stop](#brakes) was pressed — it becomes "Stopped" only after all artist processes, verification and integration in progress have ended |
| Done | The producer completed it |
| Read-only | The session server restarted — see [Known limits](#limits) |

While the **hold band** is up, the album stays paused, and new tracks, new artists, acceptance and **Resume** are blocked.

| Hold | Meaning · how to release it |
|---|---|
| The integration ref is not the head the app knows | Someone moved the integration ref outside the app (or the commit result is unknown) — **Reconcile**: **Revert** (back to the head the app knows — the head a person moved it to is kept in `diverged/<n>`), or **Accept** (check in the table that the accepted tracks' results are in the current head, and tick the box). Revert commits are not caught by this table |
| The repository is not the one the album started with | It was cloned again at the same path or replaced with a link — restore the repository and use **Release hold**. An album's repository identity is fixed at start, so it cannot move to a new repository (in that case, stop the album and open a new one) |
| The integration intent could not be saved | The album file could not be written to disk, so nothing was committed — check the disk and use **Release hold** |
| Unexpected changes in a server temp folder | See [Clean up](#cleanup) below |

Releasing a hold leaves the album paused. To continue, use **Resume**.

<a id="track"></a>
### Tracks

A track is one task: **To do → Active → Reported → Integrating → Accepted / Rejected** (or Cancelled · Conflict). A track that depends on another shows that track's name with `↳`. Click a track to open its track view inside the pane.

- **Report** — when an artist finishes (even in failure), it reports: outcome (Success · Failure · Blocked), summary, reported commit and number of changed files. **A report is not an acceptance.** **Files** shows the same list the producer sees
  (pinned to the reported commit). **View diff** opens base … reported commit in a diff tile (the repository must be in the project dock).
- **Roles · Judgments** — shows each artist and Reviewer that worked on the track, with pass or changes requested. A reported track shows **Acceptance rules met** (or what is missing) and rework as `used/max`.
- **Acceptance = integration** — when the producer (or a person) asks to accept, the app stacks the report on the album's [integration ref](#integration) as **one squash commit**. Meanwhile the track is **Integrating** (with its phase and **Cancel integration**, available up to the moment of the commit).
  It becomes **Accepted** at the moment it lands. A conflict makes it **Conflict**, and a failed verification returns it to **Reported**.
- **Cancel · Reopen a track** — the track view's ⋯ menu has **Cancel track…** (asks first; the track's artists stop and its review verdicts no longer count, while the worktree and record stay) and, on a cancelled or rejected track, **Reopen track** (back to To do). The app tells the producer, which gives a reopened track to an artist again unless you said otherwise.
- **A person's acceptance and rejection** — **the producer accepts or sends back reported tracks; you do not have to press anything.** While a track is reported, the track view says "The producer decides. You can decide first" next to **Reject** and **Accept**, for when you want to decide before the producer does. Once it is decided, the buttons give way to "Accepted by the producer" (or "by you") with the time, and only **Flip to rejected** / **Flip to accepted** stay.
  A person's acceptance overrides the acceptance rules and records a **waiver** on the track. Overriding a failed verification is not a waiver, but a separate action: [Accept despite failure](#verify).
- A report with uncommitted changes cannot be accepted (the artist must commit and report again). If the worktree was not on that attempt's branch, or HEAD does not descend from the base commit,
  it shows **Other branch · Off base** and also cannot be accepted. With no new commit and no changes, it shows **No changes**.
- **Flip to rejected** — an acceptance already on the integration ref is not flipped. To undo it, run `git revert <integration commit>` on the integration ref yourself, then mark that track as rejected in the hold band's **Reconcile › Accept** —
  **and re-verify the tracks that depend on it.**

### Artists

An artist's attempt **has no tile** — one CLI run with no shell (= one turn) runs and ends. A follow-up instruction is a **new turn** that continues the same conversation.

| State | Meaning |
|---|---|
| Starting up · Running a turn | Creating the worktree and running the turn |
| **Idle** | The turn ended and there is no report yet — the worktree and conversation stay, and the producer can send it back to work with the next instruction (it does not take a concurrency slot) |
| Reported · Exited · Stopped | It reported · a Reviewer ended without a verdict · it was stopped |
| Stop unconfirmed | Whether the whole process tree of a stopped turn has ended is not confirmed yet — the app checks again |

The track view follows the current attempt: its turns, the tools it used and the files it changed. When a track has more than one attempt, pick one under **Attempts · Reviews** to show it.
**Work resources** at the bottom of the track view (folded) shows that attempt's worktree, branch, base commit, its turns and the attempt info. When an artist is stuck, the track view shows its card with **Full conversation** (read-only), ■ **Stop** (ends that one attempt; the worktree stays) and **Remove worktree**.

- **The app makes the commits.** An artist only decides what to commit (everything or a file list, plus the message). The session server does the git writes, only on that attempt's worktree and branch (no hooks; the message ends with `Aynx-Task` and
  `Aynx-Attempt` lines). If the repository has no git identity (`user.name` · `user.email`) or the selected files use a git filter (e.g. Git LFS), the app cannot commit — in that case a person commits in that worktree directly.
- **Commit refusals are kept** — as a **Commit refused** line in the timeline and as **Last commit refused** in the attempt panel. Reasons a person must resolve (filters · no git identity · worktree mismatch · git failure) also arrive as [notifications](#notices).

<a id="approval"></a>
### Approval cards — when an artist needs more

When an artist wants to do something outside the album's scope (a command, a file change outside what the mode allows, an MCP tool), it does not fail. It **waits for a person**.

- An approval card appears under that track in the progress pane (for example "Builder asks to run a command", with the command and "Outside `acceptEdits`"). The track's row shows `!` and "Waiting for approval · " with what it asks, and you get the notification "An artist is waiting for your approval".
- **Allow once** allows this one request. **Allow for this album** also remembers it for the rest of the album: the exact command text, or that MCP server's tool. It appears in [Allowed for this album](#permissions), where **Remove** takes it out again. Other kinds of request, such as file changes, can only be allowed once. So can a request the app cannot show a target for (the card says "No target details") and a command or path with hidden formatting characters, which the card shows as `⟨U+202E⟩` and the like. **Deny** refuses it, and the artist is told not to retry.
- **Only a person can answer.** The producer, MCP and the messenger bridge cannot. A remote web window asks for the master password again.
- Your answers are kept only in the album. The app never writes them into your Claude Code or Codex settings files.
- The artist's turn time limit keeps running while it waits. If the turn ends first (time limit, stop or a session server restart), the card expires. Once you stop the album, its cards no longer take an answer. A paused album still takes answers, because pausing lets running turns finish.
- Opening the notification puts the focus on the card itself, not on a button, so pressing Enter does not allow anything.

<a id="blocked"></a>
### Blocked

If an artist cannot finish without something you denied, it reports **Blocked**.

1. A **Blocked** band appears on the track with what the artist says it needs, and you get a notification. The 🔔 count goes up too.
2. If you decide to allow it after all, widen the scope through **Album permissions** in the band (e.g. raising that artist's permission), or change the album permission mode.
3. The producer gives the **same artist** its next turn — the work in progress is still in the worktree. If app wake-ups are off, tell the chat something like "I widened it, carry on".

Blocked is not the end — the attempt stays **Idle** and can be sent back to work. If you will not widen the scope, tell the producer another way, or stop the attempt.

<a id="integration"></a>
## 7. Integration — combining the results

When an album is created, the app makes an **integration ref** `refs/aynx/orch/<run16>/int` (`<run16>` = the first 16 hex characters of the album ID) at the repository's current HEAD. This is the album's "combined result". If you are on a feature branch, that branch is the base.

- **Each acceptance adds one track = one commit** (squash), in a straight line on top of the integration ref. Small commits on artist branches do not go in. The app writes the commit message (track title, report summary, and `Aynx-Run` · `-Task` · `-Attempt` ·
  `-Report` · `-Report-Commit` · `-Base` lines). The identity is the repository's git identity — without one, integration fails.
- Merging uses **git objects only, with no working folder** (`merge-tree`). The repository's working folder and artist worktrees are not touched.
- An accepted reported commit is held by a **preservation ref** `…/accepted/<task>` (so that deleting the artist branch does not let gc remove it). A landing proof `…/done/<job>` is created along with it.
- **New artists branch from the integration head** — the results of tracks they depend on are already in it. The producer cannot choose the base.
- The integration ref is not a branch, so it does not show in `git branch` during the album. **Export as branch** in the album head makes the branch `orch-<run8>-int`, meant for people, point at the integration head (if that branch is checked out in a worktree or was changed outside the app, it is refused rather than overwritten).
- If someone moves the integration ref outside the app, the app does not accept that head as is and puts the album on **hold** (the [hold band](#album) above).

<a id="conflict"></a>
### Conflicts

If the track overlaps with the integration head, no commit is made and the track shows **Conflict**, with the number, kinds and paths of the conflicts.

- Only for **plain text content conflicts** (same file, same lines) can the producer start a **resolution attempt** with a Worker artist. A resolution attempt receives the files with conflict markers on top of the integration head, resolves all the markers and commits, and then reports how it resolved each path (if markers remain, the commit and report are refused). Accepting that report integrates again.
- Other conflicts (rename/delete · modify/delete · binary · file mode · symlink · submodule) show **needs a person** — reject it (the producer starts a new artist from the integration head) or cancel.

<a id="verify"></a>
## 8. Verify before accepting

If the album has a **verification** command, that command runs for every integration candidate (the commit that would land on the integration ref if accepted), and the candidate lands **only if it passes**.

![Track 1 accepted, track 2 waiting for a person to run its verification](../images/guides/orch-verify.png)

- **Only a person sets the command**, in [Album permissions](#permissions), and only until the album's first verification runs. After that it is locked. The producer and the artists cannot set or change it. A new album in the same repository starts with the last command.
- The app moves its dedicated verify folder (`<repository name>-wt/orch-<run8>-verify`, detached HEAD) to the candidate, **cleans it completely** (`clean -ffdx`), then runs one `cmd.exe /d /s /v:off /c "<command>"`. If something must be installed, put it in the command (`npm ci && npm test`).
  **Kept folders** (e.g. `node_modules`) are not removed and are reused, but they are removed when a **cache key file** (e.g. `package-lock.json`) changes.
- **Pass** = exit code 0 **and** no tracked files changed. Running past the time limit (default 10 minutes, up to 60), cancelling and failing to start all count as failure.
- Only an **allow list** of environment variables is passed (`PATH` · `SystemRoot` · `USERPROFILE` · `APPDATA` · `LOCALAPPDATA` · `TEMP` (album-specific) · `CI=1` …), plus **extra environment variable names** (values come from the app's environment). API keys, cloud credentials, `GIT_*` and app tokens are not passed.
- Only the last 16 KiB of output is kept in memory, and the last 8 KiB is shown on screen and to the producer (files and audit records keep only length and hash).

| Mode | When it runs | Display |
|---|---|---|
| **Run automatically** (one risk confirmation) | Right away for each candidate, without asking | **Same risk level as 'Full auto'** — a risk box, and an **Auto verify** chip in the album head |
| **Ask a person** | Runs only when you press **Run verification** in the track view for each candidate. The confirmation is tied to that candidate, that command and the integration head at that time. If not pressed within 30 minutes, it expires → Reported | Confirmation box: short candidate hash · number of changed files · View diff · command |
| No command | Integrates with no verification | — |

Permission to run automatically is **judged again just before running, against the current album configuration** — if [Album permissions] switched to Ask a person or the repository identity changed, it does not run automatically. If it could not run automatically because the configuration changed, it goes back to Ask a person and you get a notification.

<a id="verify-risk"></a>
> **The risk of unattended verification — what you accept.** Even if the artist is on 'Auto edit', the app runs the tests, build scripts and dependency install scripts the artist changed **with your permissions and no sandbox** — effectively the same as running AI-written code on this PC.
> The artist's permission level gives no protection on this path. **A person doing the merge into main is a gate that guards main, not a boundary that guards this PC** — file changes and data sent outside can already have happened before the merge. Turning on a Reviewer does not remove this risk.
> A prompt injection in external input (remote scrollback, DB rows, web documents) can ride the chain 'artist changes a test → automatic verification'. Verification isolation (an OS sandbox) does not exist yet. For repositories you are worried about, keep **Ask a person**, and look at the diff before confirming.
> Do not put secrets in the command (they are visible to the producer AI and in the album file, and the output tail goes to the producer AI's model provider).

- **If verification fails**, the track is not accepted and returns to Reported (with a notification). When the producer asks to accept again, it verifies anew — up to 3 times per report and 50 times per album.
- **Accept despite failure** (people only; asks for reconfirmation in a remote web window) — lands **that exact failed candidate** as is (invalid if the integration head has changed in the meantime). The failure record stays a failure.
- If a tracked symlink points outside the verify folder, the candidate is refused without verifying (`symlink-outside`, with a notification).

<a id="reviewer"></a>
### Reviewer artists

The producer can start a **read-only reviewer** (a Reviewer artist in the album) for one report. The reviewer reads the track diff of that reported commit (base … reported commit) and reports **pass** or **changes requested**, with its findings (up to 20). It does not review the integration candidate.

- **This is a role-based supplementary review — not an independent guarantee.** A reviewer runs with the same user permissions, and its token is only a label within the same account.
- A reviewer runs one turn with **fixed read-only arguments** (read tools and review tools only · an empty working folder made by the app · a read-only folder of the reported commit, `orch-<task8>-<att8>-rv`). If it ends with no verdict, you get the notification "A reviewer exited without a verdict", and that report can be reviewed again.
- One active review per report · one at a time per album · a total of **Total verdicts** — counted separately from the artist limits. A new report, rejection, cancellation or acceptance invalidates the active review.
- When Total verdicts is used up, a person accepts (recorded as a waiver) or opens a new album. To require a review before acceptance, set **Needs N pass(es) to accept** in [Album permissions].

<a id="done"></a>
## 9. Completion · the exported branch

The producer can complete an album once all tracks are finished (Accepted · Rejected · Cancelled) and there is no integration in progress, active review, running verification, running turn or hold.

- Only the producer completes it, and this cannot be undone. **Stop** ends an album the producer will not finish. A stopped album can still be merged with **▶|** on the transport bar. Only its accepted tracks go in.
- Completion closes any remaining idle attempts, revokes the producer's coordination rights, **automatically exports** the integration branch `orch-<run8>-int` and cleans up the **server temp folders** (verification and review locations). If the export fails, the album still completes, and the producer asks you to press **Export as branch**.
- **Completion does not delete artist worktrees or branches** — a person's [Clean up](#cleanup) does.

When an album ends, the producer chat turns back into an ordinary chat in the same place ([After the album](#after-album)), and the progress pane stays beside it.

<a id="merge"></a>
## 10. Merge into main

**▶|** in the middle of the transport bar (shown once the album is done or stopped; its tooltip says "Merge into main") opens the merge dialog. Merging puts the exported branch into the branch the album started from (`git merge --no-ff`, one merge commit, no squash). **The app never pushes.** Producers and artists cannot merge, and no MCP tool can.
When **▶|** is off on a done album, its tooltip and the left side of the bar say why: nothing changed, the branch was not exported (export it again from **⋯**), the export is outdated, there is no target branch, or auto-merge stopped.

**A stopped album** merges only the tracks that were accepted and integrated. The dialog's first line says so, for example "Only the 2 accepted track(s) go in. Left out: Track 3." If the album was never exported, **Merge** exports the integration branch first and then merges. The dialog checks what that export would produce. If the export succeeds but the merge is refused, the export stays and the dialog shows why.

![The Merge dialog: commits, files and the checks that must pass](../images/guides/orch-merge.png)

**After merging, delete n work folder(s) · n track branch(es)** is on by default. It deletes the work folders and branches of integrated tracks once the merge succeeds, and keeps the recovery records. The merge and the deletion are judged separately: if a folder is in use (a file is open, for example), the merge still succeeds and you see "Merged. n work folder(s) are in use and were left." The app deletes those again once they are no longer in use. Auto-merge uses the same default.

The dialog checks first, without changing the repository: no uncommitted changes in the repository working tree (tracked files, plus untracked or ignored files the merge would overwrite), the main working folder is on the target branch, no expected conflict. A merge or rebase in progress, a moved or outdated exported branch, and repository settings outside integration support also block it. The server checks again right before merging. If the merge fails, it is aborted and you see why.

**AI config files** — if the album changed files that AI CLIs read from the repository (anything under a `.claude/`, `.codex/`, `.agents/`, `.agent/`, `_agents/` or `_agent/` folder at any depth, and any `.mcp.json`, `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `CLAUDE.local.md` or `GEMINI.md`), the dialog warns "The album changed n AI config file(s). After the merge, AI tiles opened in this repository read them." It does not block the merge, but look at those files first: an artist could have added hooks, MCP servers or allow rules there.

When the merge cannot run, **Copy merge command** in the dialog gives you `git merge --no-ff orch-<run8>-int` for a terminal. An album that started on a detached HEAD has no target branch, so only copying works. If you merge from a terminal, the album still shows **Merged into main** once that commit is in the branch.

The app's merge turns Git hooks off, as it does for artist worktrees, so hooks such as `pre-merge-commit` and `post-merge` do not run. If you need them, merge from a terminal. From a remote web window, merging asks for the master password again.

**A clean integration can still break meaning** (changes to different files can be wrong when combined) — without a verification command, nothing catches that. A person's check before merging into main is the last gate. **View changes** in the dialog opens the album's whole diff.

### Auto-merge when complete

Turn it on per album in [Album permissions]. It is always off when an album opens. It needs a verification command and the risk confirmation, because it puts AI code no person has read into main. Verification and reviewer verdicts are not independent guarantees. Turning it on counts as widening.

Right after the album completes and exports, once, the app merges only if all of these hold: every accepted track passed verification (no person overrode a failure or waived a rule), the integration head is a verified candidate, the current acceptance rules are met, the album changed no AI config files, and the same checks as the dialog pass. A stopped album never auto-merges.

Otherwise it does not merge: the transport bar shows "Auto-merge stopped" and the reason, and you get a notification. **The app does not try again**. Clear the cause and press **▶|**. After an auto-merge, the bar says "Merged into main automatically" with the commit. To undo it, run `git revert -m 1 <commit>`.

<a id="cleanup"></a>
## 11. Clean up

### Server temp folders — the app handles them

The **verify folders** (`orch-<run8>-verify` · `orch-<run8>-tmp`) and **review folders** (`orch-<task8>-<att8>-rv` · a reviewer's empty working folder) the app created are deleted by the app when the album ends (completed · stopped · read-only after a session server restart). But only if all of the following hold:

1. It is a folder the app created for that album.
2. Its real location (following links) is inside the album's worktree folder.
3. No process is using the folder.
4. **It is exactly as the app last left it** — otherwise it counts as "unexpected changes".

If there are unexpected changes or a process is still using it, the folder is **kept rather than deleted** — you get a notification, and the progress pane shows the **Kept server temp folders** band with [Open] and [Remove anyway]. Look at them, then remove them.

<a id="cleanup-note"></a>
### Artist worktrees · refs — a person chooses

**Clean up** (the merge dialog's cleanup line, **Discard album…**, or **Clean up leftover album work folders…** in the command palette) opens a window over the album and deletes only what you select. On the left you pick work folders, grouped as **Safe to delete**, **Check before picking** and **Can't delete**. On the right, a read-only graph in the same style as the branch tile shows main and this album's branches. Lines of the work folders you pick turn dashed and struck through, and **Open full graph** opens the branch tile if the repository is a project. If the graph can't be read, picking and deleting still work. Recovery records (refs) are collapsed under their own heading, unless a leftover temporary ref is already selected.

![Clean up album: work folders to delete beside a read-only branch graph](../images/guides/orch-cleanup.png)

| What | Default | Rule |
|---|---|---|
| Artist worktrees of integrated tracks | Checked | Not deleted if they have uncommitted changes · not deleted while the artist is running |
| Worktrees of tracks that were rejected, cancelled, left with an unresolved conflict or still open at the end | Unchecked | Same |
| Artist branches | Kept | With **Also delete track branches** on, only those whose tip is an integrated reported commit or is confirmed merged. For the rest, only the worktree is deleted and the branch stays ("{n} branch(es) kept") |
| Completion proof (`done/`) · preserved accepted commit (`accepted/`) · reverted head (`diverged/`) refs | Kept | Deleting them can make those commits subject to git gc |
| Leftover temporary candidate and conflict refs (`candidate` · `conflict/`) | Checked | The app already removes them — if any remain |
| Integration record (`int`) | Kept | Selectable only when the exported branch contains its head, or when nothing was integrated (it is still the start commit, so there are no commits to lose) |
| Exported integration branch | — | Not deleted (a person does this with git after merging into main) |

- **Remove worktree** on a stuck artist's card in the track view deletes one worktree created by that album — if there are uncommitted changes or unmerged commits, **nothing is deleted**.
- When deleting, **junctions and symbolic links inside are removed first, as links only** (so that a link pointing elsewhere, like pnpm's `node_modules`, is not followed and its target deleted).
- **A worktree is a compartment for dividing work, not a security sandbox.** Artists run with the same user permissions and, if their permissions allow it, also read outside the worktree.

<a id="finished"></a>
### Finished albums

Album records stay on disk. A finished album simply stops showing a mark in past conversations once it is merged, discarded or its worktrees are gone.
Work folders left in merged or discarded albums are cleaned up by the app. When the session server starts, and a few times after a merge or a discard, it deletes the folders that [Clean up](#cleanup-note) would select by default (integrated, unchanged and not in use) and keeps every recovery record. It skips an album you merged with "delete" turned off, and an album whose discard left out a folder that was selected by default. An album you neither merged nor discarded is never touched.

To clean up by hand, run **Clean up leftover album work folders…** from the command palette. It opens the same [Clean up](#cleanup-note) confirmation for merged or discarded albums only, one album at a time, or says that no work folders are left.

<a id="brakes"></a>
## Brakes — pause · stop · limits

- **Pause / Resume** (❚❚ · ▶ on the transport bar) — blocks the producer's coordination tools. Artists keep running, and the app does not wake the producer either. Other tools, such as session and DB reads, are not blocked. Resume works only with a producer attached — if there is none, do a [take over](#adopt) first.
- **Stop reply** (✕ on the transport bar or in the producer's input box) — stops only the producer's current reply. The album state does not change.
- **Stop** (■ on the transport bar, after confirmation) — ends the album: blocks new artists and new turns, ends the processes of running turns and verification, withdraws any integration not yet committed (waits for the end if it is committing), and revokes the producer's coordination rights and the worker tokens. The producer chat and worktrees remain.
  **This is also how a person cuts things off when the producer no longer listens (runaway behavior, prompt injection).**
- **Limits** — on top of the [album limits](#album-start), there are fixed limits: 50 tracks · 60 coordination calls per minute · 200 follow-up turns · verification (50 per album, 3 per report) · wake-ups ([Aynx woke the producer](#wake)). Reaching one refuses that request, and the producer is told why.
  When coordination time runs out, the album pauses and its state line names the limit, and 30 minutes after that, the app stops the album.

<a id="adopt"></a>
## Taking over — when there is no producer

When the producer CLI ends (`/exit` · an error), the album becomes **Paused** ("the producer exited").

- **With the same chat** — message the ended chat or press [Restart], then tell it to take over the album. It comes back with the same conversation.
- **With a new producer** — **Take over with a new producer** on the pause band creates a new chat for that album and **only fills** the take-over sentence into the input box. A person checks it and sends it. The app has no way to send text you cannot see.
  You can change the CLI, model and effort before sending.

When a producer takes over, the producer generation goes up by one, and an album paused because its producer ended runs again right away. You get the notification "Another producer took over the paused album".

| Album | Take over |
|---|---|
| Paused because the producer ended | Works — back to Running right away |
| Paused by a person with no producer | **Reattach producer** — only attaches a producer, and **it stays paused**. A person must press [Resume] for it to run |
| Paused at the coordination time limit | Does not work — stop it or open a new album |
| On hold | Does not work — release the hold first |
| Read-only or ended album | Does not work |

- One chat belongs to only one album, and the only album it can take over is that one. Telling the AI about another album is refused. Restarting the process or changing the model does not change this.
- Up to 8 producers can take over one album.
- An old producer loses its coordination rights and cannot use coordination tools ("Old producer — no coordination rights" in the album head).

<a id="notices"></a>
## Notifications

The **session server creates one notification each** for things you should know about (**an artist waiting for your approval** · an artist blocked · a turn ending with no report · a turn timeout · a reviewer ending with no verdict · a time limit · the producer ending · a take-over · an album ending · commit refusals a person must resolve · **auto-merge stopped** · **verification awaiting confirmation** · automatic verification going back to Ask a person · verification failure · integration conflict · outside integration support · integration ref divergence ·
repository identity change · intent save failure · a reviewer's changes requested · **kept server temp folders** · **wake-ups stopped**). If an app window is open, the main window shows it once (with a line in the dock's Alerts section too). **If there are no windows**, it is sent through messengers (when enabled in Settings › Notifications) and queued to show when a window opens again.
The same notification does not arrive twice.

<a id="remote"></a>
## In a remote web window

A remote window can also view albums, talk to the producer and decide the producer's permission cards. Opening an album with `/album` is not offered there — open it at the main PC. If you set a master password, these ask for it again: **answering an artist's approval card · widening album permissions (including a wider album permission mode) · Run verification · Accept despite failure · Merge.** Pause, stop, clean up, removing an item from Allowed for this album and album permission changes with no widening do not ask.

<a id="support"></a>
## Support scope

| Item | Now |
|---|---|
| OS | **Windows** only. Verify before accepting does not run on other OSes yet |
| git | **2.42 or later** (integration uses `merge-tree --merge-base` and `--attr-source`). With an older version, albums cannot start |
| Merge drivers · `merge.default` · `merge.<name>.driver` | Refused — automatic integration would run arbitrary commands. A person merges by hand |
| Filter attributes (`filter=`, including **Git LFS**) · `merge.renormalize` | Refused (integration) · the app does not make artist commits either |
| Changed submodules (gitlink) | Refused (an unchanged submodule is fine) |
| Symlinks | If a tracked symlink points outside the worktree, verification of that candidate and review of that report are refused (`symlink-outside`) |
| Codex Worker artists | Only the Codex CLI version the app was tested with (0.177.x). With another version, the artist's turn does not start |
| Antigravity artists (experimental) | Only the Antigravity version the app was tested with (1.5.x). With another version, the artist's turn does not start |
| Antigravity producer (experimental) | Only a tested Antigravity version that can fork a conversation (1.5.30). With another version, or if Antigravity does not apply the producer agent, the album does not open and the chat tile stays |
| Remote (SSH) artists · automatic album resume | None |

<a id="limits"></a>
## Known limits

- **Role tokens, tile tokens and chat tokens are not a security boundary within one account.** Producer (chat token + role in the server table), worker and reviewer tokens are partitions that prevent mistakes and mix-ups — artists run with the same user permissions, so one that sets out to can read other files in the same account. The line of defense is the album configuration's permissions and human supervision.
- **Codex 'Auto edit' decides by its sandbox.** Everything inside the sandbox runs without asking and everything outside waits for an approval card. Node builds and tests (`npm test`, esbuild, etc.) may not run in this sandbox and fail with `spawn EPERM` — use the verification step or 'Full auto' for builds and tests.
- **Once an album is open, the producer starts artists without asking a person.** A prompt injection in external input read by the producer or artists can trigger turns within that album's scope, and can make an artist ask for more on an approval card. Read a card before you allow it. The safety net is the album configuration, limits, the progress pane, notifications, [Stop], and a person merging into main — plus [the risk of unattended verification](#verify-risk).
- **The track view is the only view into an artist** — turns, tool names and the files it changed, plus [Full conversation] when it is stuck. There is no tile to type to an artist directly (tell the producer what to fix).
- **Albums do not continue automatically after the session server restarts.** Earlier albums appear **read-only** (no tokens), the producer chat shows only its record, and the progress pane shows leftover resources. Resuming the conversation does not bring back permissions. An integration that was landing is judged from its landing proof ref as landed or not landed, and written to the ledger. To continue, open a new album.
- **Claude artists get your user-level MCP servers through a temporary file.** For each turn, the app copies those servers' settings, including environment and header values, into an MCP config file in the app's data folder, and deletes it when the turn ends. See [Security](../security.md).
- **Antigravity artists have no sandbox and no Full auto.** What they may do is what Aynx answers (edits inside the worktree, the Aynx tools, and what a person allows on a card) plus what the permission grants in your `~/.gemini/config/config.json` allow. The permission rules in the CLI's `settings.json` do not apply.
- **When a person denies an Antigravity artist's action, its turn ends at once.** Antigravity stops the turn on a denial, so Aynx records the track as blocked with the denied action, and the producer decides what to do next.
- **Antigravity artists cannot run workflows.** Aynx declines `run_workflow` (a Python script) without a card, because it cannot tell what the script does. The turn then ends like any other denial.
- **An Antigravity artist that changes `.agents`, `.agent`, `_agents` or `_agent` stops before its next turn.** Antigravity runs hooks and MCP servers from these folders without asking, and also from the folders that their `plugins.json` and `skills.json` point to. So before every Antigravity turn Aynx compares all of them in the worktree with the commit the album started from. If anything differs, even an ignored or uncommitted file, the turn does not start and the track shows as blocked. Revert the changes in those folders in the worktree, or reject the track. The same check runs when another artist wrote those folders in a shared worktree. If a `plugins.json` or `skills.json` cannot be read or points outside the repository (an absolute path, `~/` or `..`), the turn does not start either. Settings your repository already had at that commit still load. Settings that another artist added and the producer accepted do not count, so a later Antigravity track stops on them too.
- **A repository with Antigravity hooks cannot use Antigravity artists.** If the commit the album started from has a `hooks.json` in those folders or in a plugin they point to, no Antigravity artist or reviewer starts in that album. A hook can run commands without asking, or change a command after a person approved it on a card. Reject the track or give it to a Claude or Codex artist. Your own hooks in `~/.gemini/config` still run. If one of them changes a tool's arguments, Aynx stops that turn.
- **An Antigravity producer refuses everything but the Aynx tools and reads.** Commands, edits, workflows and other MCP servers are refused with no card, and Antigravity ends the turn on a refusal. Your user-level Antigravity MCP servers still load in the producer, but every call to them is refused. Its conversation stays in Antigravity's own conversation list. Aynx deletes the producer's folder in the app's data when the producer ends.
- **An Antigravity artist's conversation cannot be read.** The producer sees its turns, changes, diff and report, but [Full conversation] is not available. Its conversations also stay in Antigravity's own conversation list.
- **Albums with Antigravity use your Antigravity account's limits.** An Antigravity producer, artist or reviewer is a separate `agy` process, and the app wakes the producer on its own, so a long unattended album makes many turns in a short time. Antigravity's usage limits and its own checks for automated use apply to your account. For long unattended albums, keep the number of Antigravity artists and the [wake-up limit](#wake) low.
- **Verify before accepting is not a sandbox** — see [the risk](#verify-risk). **A reviewer is not an independent guarantee** — see [Reviewer artists](#reviewer).

<a id="update"></a>
## When updating

**Finish running albums before updating** — an app update replaces the session server, so running albums do not continue and remain only as **read-only**. Old album files the app cannot read are skipped (the files are not deleted).
