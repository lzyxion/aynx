# Aynx security notes

English · [한국어](security.ko.md)

- **Vault is opt-in.** Without it, passwords are used once and asked again next time. Vault values stay inside the session
  server process — the GUI, settings files, logs and MCP never see them. Private key files are never stored.
  Without a master password, anyone signed in to your Windows account can open the vault; the app says so.
- **One known exception:** environment values for external stdio MCP servers are handed to that server in plain text while the
  vault is open, so treat them as visible to processes of your account, including the agent in that tile.
- **The MCP server reads, plans and coordinates orchestration; it has no tool that runs commands, sends keys or approves.** It is not registered in your
  CLI config — tokens go only to local AI tiles and integrated local shell tiles that Aynx launches, and remote tiles get a signal-only token.
- **Execution happens only inside what you delegate:** your approval in the app, or an auto-approval policy with an explicit
  scope. An AI cannot approve its own plan. Orchestration artists run with the permission grade you set in the album, and
  merging into main happens only through your Merge button or auto-merge you turn on for an album (needs a verification command and a risk confirmation) — no AI or MCP path exists, and the app never pushes.
- **Verification commands and artists run with your user rights and no sandbox.** There is no OS isolation yet.
- **The chat form of an AI tile does not ask about folder trust.** It drives the CLI over its non-interactive channel, so the CLI's trust question is never shown, and Aynx neither checks nor records trust.
  Opening a newly downloaded repository in chat form can run that repository's project hooks and MCP configuration without the question the terminal form would ask. This is an accepted limit; the terminal form is still available for such folders.
- **A Codex conversation with an active goal keeps working on its own when its CLI starts.** Opening that conversation in chat form starts Codex's turns again
  the moment the CLI launches (sending a message, previewing a rewind or starting a review) — the same as reopening it in the terminal form. In chat form you stop it with the goal bar's Pause or Clear.
- **Claude chat tiles run with the CLI's file checkpointing on**, so Claude Code keeps the original copies of files it edits under `~/.claude/file-history` — the same place the terminal form uses. Aynx neither reads nor writes that folder.
- **Claude chat tiles also get the app's attachment folder as an extra working folder** (`--add-dir`), so files you attach are read without a permission prompt. It is the one folder that also holds files dropped onto terminal AI tiles (kept for 30 days), and Claude treats it like the tile's own folder — in a mode that accepts edits, edits there are not asked about either.
- **A Codex chat tile lists only the background work Codex itself tracks.** A process the model detaches on its own (for example with `Start-Process`) is not in the background list and keeps running after you stop that task.
- **Antigravity (`agy`) terminal AI tiles have no permission cards and no "waiting for permission" alerts.** Its hooks have no such event, so its own permission prompts appear only inside the tile's terminal. Aynx gives the `agy` terminal form no MCP token or MCP servers, and runs `agy` on this PC only.
- **Antigravity (`agy`) chat tiles keep the Aynx MCP token in Antigravity's own conversation database** (`~/.gemini/antigravity-cli/conversations/`), because the token is handed over when the chat session opens. The token is revoked when that tile's process ends, but the old value stays in that file; while the process runs, other programs under your account can read it — the same as the temporary MCP config file of a Claude chat tile.
  External MCP servers you pick for Antigravity are handed over the same way, so their launch tickets (never the secret values or header values) also stay in that file and can be reused until you change MCP settings or the session server ends — the same limit as for Claude and Codex.
- **An Antigravity (`agy`) side chat is limited only by permission prompts.** Aynx cannot narrow Antigravity's tools, so it starts it in its default mode and asks you before shell commands, file edits and tools of the MCP servers you picked — unless that chat's permission mode is Auto or the kind is on its allow list. Because nothing narrows Antigravity, Auto there allows every shell command, file edit and picked MCP tool in that chat without asking; your own Antigravity settings (permission rules, hooks, rules, its own MCP servers — whose tools Aynx refuses) still apply, and edits inside a folder Antigravity trusts — the side chat folder under `%APPDATA%\aynx\sidechat` too, if you trust a folder above it — run without asking. Its MCP token and launch tickets stay in Antigravity's conversation database, as for chat tiles.
- **Remote web access** binds to `127.0.0.1` and is reachable only through `tailscale serve` on your main PC (started by you or by **Connect** in Settings, which never enables Funnel); devices must be paired at the main PC.
  Vault values, MCP tokens, webhook URLs and bot tokens are never sent to remote windows.
- **Talking to AI tiles from a messenger is off by default.** It works with a Telegram bot, a Discord bot and a Slack bot (Discord and Slack: direct messages only). You turn it on at the main PC for each channel and pair one account per channel with a code shown there. Messages from that account are typed only into a local AI agent tile that is waiting for input — never a shell, a remote tile or an agent that has exited — and the agent's full reply goes back through that messenger's servers (Telegram's, Discord's or Slack's), along with the names that identify your tiles (with their conversation titles). That account can also allow or deny the agent's own permission prompts. This also covers chat-shaped AI tiles: a message goes in as if you had sent it in that tile (no attachments, no `/` commands), and its reply and permission prompts come back the same way. Plan approvals and questions must still be answered in the app. It cannot approve task plans, change AI access or reach the vault, and it keeps working while the privacy veil is up.
- Port forwards bind to `127.0.0.1` only. Agent forwarding is off by default and enabled per host.
- Session logging is off by default and enabled per session.

[Back to README](../README.md)
