// 헤드리스 검증 — **채팅 모양 AI 타일 · Antigravity(`agy`)**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// AG: 독 칸(`list_ai_clis` 의 셋째 줄 — 우클릭 두 모양 메뉴 · `launch_form` 이 터미널이면 터미널 AI 타일 · [채팅] 은 채팅 타일) · 이름 · `/album` 줄 · 모드 칩 넷(Claude 와 같은 낱말 · 설명) ·
// 모델 메뉴(서버 `ready` 의 밑 이름 · 강도 없는 모델) · 권한 카드 [허용] [거절] 둘 · 가린 것(압축 · MCP 줄 · 되감기 · `/rewind` 는 터미널 전용 안내) · 로그인 알림 ·
// 채팅 모양을 끄면 터미널 모양만. 서버 꼴은 docs/log/2026-12-01-agy-chat-tile-contract.md §2 · 터미널 모양은 docs/log/2026-12-01-agy-terminal-contract.md.
//
//   node scripts/dev/run-harness.mjs chat-tile-agy-harness.mjs <outdir> --size 1280x860
import {
  errors, ev, evj, sleep, shot, waitFor, clickAt, rightClickAt, check, W, SET, DOCKM, DOCK_AI, DOCK_MENU, bootPage, callsOf, callCount, emit, L, setLabel, setSubGen,
  openAgy, READY_A, AMODE, CLI_DEFAULT_A, AGY_PERM, modeChip, openModeMenu, cardUp, cardButtons, headOf, setField, key, slashNoteOf, noticeOf, done,
  typeIn, slashMenu,
} from "./chat-tile-kit.mjs";

setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860, agy: true });
errors.length = 0;

// AG1 독 — 칸이 서고(Claude Code · Codex 뒤) 우클릭 = 두 모양 메뉴 · 기본 모양이 터미널이면 터미널 AI 타일 · [채팅] 은 채팅 타일
await ev(`(async () => (await ${SET}).setAiLaunchForm('terminal'))()`);
await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
await waitFor(`!!document.querySelector('${DOCK_AI("agy")}')`, 6000);
check("AG1 독 AI 칸 — 차례 · 이름(aria-label)",
  await evj(`JSON.stringify([...document.querySelectorAll('.dock [data-launch="ai"]')].map((b) => [b.dataset.aiId, b.getAttribute('aria-label')]))`),
  [["claude", "Claude Code"], ["codex", "Codex"], ["agy", "Antigravity"]]);
// 기본 독 폭(380px) — AI 셋은 셸 칸 아래 한 줄 · 같은 폭 · 이름 없이 배지만 · 지난 대화 칸 앞에서 끝난다(`launchLayout` 의 row)
check("AG1 기본 폭 — AI 셋 한 줄 · 같은 폭 · 이름 없음 · 지난 대화 칸 앞까지",
  await evj(`(() => { const sh = document.querySelector('.dock [data-launch="shell"]').getBoundingClientRect(); const cv = document.querySelector('.dock [data-launch="folder-conversations"]').getBoundingClientRect(); const ai = [...document.querySelectorAll('.dock [data-launch="ai"]')]; const r = ai.map((b) => b.getBoundingClientRect());
    return JSON.stringify([r.every((x) => Math.abs(x.top - r[0].top) < 1), r[0].top > sh.bottom, r.every((x) => Math.abs(x.width - r[0].width) < 1), Math.abs(r[0].left - sh.left) < 1 && Math.abs(r[2].right + 6 - cv.left) < 1 && Math.abs(r[0].top - cv.top) < 1,
      ai.every((b) => !b.querySelector('.lbl') && !b.textContent.trim() && !!b.title)]); })()`),
  [true, true, true, true, true]);
await shot("ag0-dock.png");
await rightClickAt(`document.querySelector('${DOCK_AI("agy")}')`);
await waitFor(`!!document.querySelector('${DOCK_MENU}')`, 3000);
check("AG1 우클릭 — 두 모양 메뉴(터미널 기본)",
  await evj(`JSON.stringify([...document.querySelectorAll('${DOCK_MENU} [data-launch-form]')].map((b) => [b.dataset.launchForm, b.hasAttribute('data-default')]))`),
  [["terminal", true], ["chat", false]]);
await key("Escape");
await sleep(300);
const fromT = await callCount();
await clickAt(`document.querySelector('${DOCK_AI("agy")}')`);
await waitFor(`window.__calls.slice(${fromT}).some(([c]) => c === 'open_local_session')`, 8000);
await sleep(500);
const term = await evj(`(async () => { const t = await ${W}; for (const tab of t.residentWindowTabs()) { const stack = [tab.root]; while (stack.length) { const x = stack.pop();
  if (x.type === 'leaf') { if (x.pane.kind === 'local' && x.pane.autorun) return JSON.stringify([x.pane.kind, x.pane.autorun, !!x.pane.injectMcpToken]); } else stack.push(x.a, x.b); } } return 'null'; })()`);
check("AG1 누르기(launch_form 터미널) — 터미널 AI 타일 · autorun agy · MCP 토큰 표식 없음 · 채팅 타일 열기 없음",
  [term?.[0], /^agy(\s|$)/.test(term?.[1] ?? ""), term?.[2], (await callsOf("chat_tile_open", fromT)).length], ["local", true, false, 0]);
const from0 = await callCount();
const s = await openAgy(null);
const opens = await callsOf("chat_tile_open", from0);
check("AG1 [채팅] — 채팅 타일(cli agy) · open 의 cli · 터미널 열기 없음",
  [s?.chat?.cli, opens.map((a) => a.cli), (await callsOf("open_local_session", from0)).length], ["agy", ["agy"], 0]);
check("AG1 list_chat_only_clis 를 묻지 않는다", (await callsOf("list_chat_only_clis")).length, 0);
const C = s?.chat?.chatId;
check("AG1 머리줄 이름 = Antigravity", await headOf(s?.id), "Antigravity");
await shot("ag1-opened.png");
// 로컬 agy 채팅 타일도 `/album` 을 연다(agy 프로듀서 · 오케스트레이션 6단계 B)
await typeIn("/al");
const am = await slashMenu();
check("AG1 `/` 메뉴에 album 줄(Aynx 동작)", [am?.rows?.includes("album"), am?.groups?.[0]], [true, "aynx"]);
await shot("ag1-album-slash.png");
await setField("");
await key("Escape");

// AG2 모드 칩 — 띄우기 전 "CLI 설정" → 알린 뒤 Manual · 메뉴 넷(Claude 와 같은 낱말) · Manual 설명은 신뢰 폴더를 말한다
check("AG2 띄우기 전 칩", (await modeChip())?.mode, "unknown");
await emit(READY_A, C);
await emit({ t: "cliMode", mode: AMODE.mode, choices: AMODE.choices, chosen: null }, C);
await emit(CLI_DEFAULT_A, C);
await sleep(400);
check("AG2 알린 뒤 칩 — Manual · 강조 아님", [(await modeChip())?.mode, (await modeChip())?.text, (await modeChip())?.accent], ["default", "Manual", false]);
check("AG2 메뉴 열림", await openModeMenu(), true);
const rows = await evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-mode-menu] [data-chat-tile-mode]')].map((b) => [b.dataset.chatTileMode, b.querySelector('.cmm-desc')?.textContent.trim() ?? '']))`);
check("AG2 메뉴 줄 — 넷 · 차례 · 설명이 있다(키 글자가 아니다)",
  [rows.map((r) => r[0]), rows.every((r) => r[1] !== "" && !r[1].startsWith("pane."))], [["default", "acceptEdits", "auto", "plan"], true]);
check("AG2 Manual 설명 — agy 가 신뢰한 폴더", /신뢰/.test(rows[0]?.[1] ?? ""), true);
await shot("ag2-mode-menu.png");
const fromM = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-mode-menu] [data-chat-tile-mode="acceptEdits"]')`);
await sleep(400);
check("AG2 Accept edits 고르기 → set_perm_mode(Claude 와 같은 id)", (await callsOf("chat_tile_set_perm_mode", fromM)).map((a) => a.mode), ["acceptEdits"]);

// AG3 모델 메뉴 — 서버가 알린 밑 이름 · 표시 이름은 id 에서 · CLI 줄은 셋
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
const mm = await evj(`(() => { const m = document.querySelector('[data-flip-model-menu]'); return JSON.stringify({
  models: [...m.querySelectorAll('[data-flip-model]')].map((b) => [b.dataset.flipModel, b.textContent.trim()]),
  clis: [...m.querySelectorAll('[data-flip-cli]')].map((b) => b.dataset.flipCli),
  clipped: [...m.querySelectorAll('[data-flip-cli] .seg-name')].filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent.trim()) }); })()`);
check("AG3 모델 줄 — Default + 알린 넷 · 이름",
  mm?.models?.slice(1).map(([v, l]) => [v, l.split("\n")[0].trim()]),
  [["gemini-4-neon", "Gemini 4 Neon"], ["gemini-4-carbon", "Gemini 4 Carbon"], ["gemini-pro-orchestrator", "Gemini Pro Orchestrator"], ["claude-opus-5-5", "Opus 5.5"]]);
check("AG3 CLI 줄 — Claude Code · Codex · Antigravity", mm?.clis, ["claude", "codex", "agy"]);
check("AG3 CLI 줄 — 셋이어도 이름이 잘리지 않는다(로고 위 · 이름 아래)", mm?.clipped, []);
await shot("ag3-cli-row.png");
check("AG3 설정 읽기를 묻지 않는다(Claude 만)", (await callsOf("chat_tile_cli_settings")).length, 0);
await shot("ag3-model-menu.png");
await key("Escape");
await sleep(300);

// AG4 권한 카드 — [허용] [거절] 둘(늘 허용 없음) · 명령 전체가 보인다
await emit({ t: "turnStarted", turn: "a1" }, C);
await emit(AGY_PERM("jetski-acp-front:2"), C);
await cardUp("jetski-acp-front:2");
const cb = await cardButtons("jetski-acp-front:2");
check("AG4 카드 단추 둘 · 카드 안", [cb?.buttons?.length, cb?.inside], [2, true]);
check("AG4 카드 본문 — 명령", await ev(`document.querySelector('[data-chat-tile-perm="jetski-acp-front:2"]')?.textContent.includes('echo aynx-probe') ?? false`), true);
await shot("ag4-perm-card.png");
const fromD = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-perm="jetski-acp-front:2"] [data-chat-tile-perm-actions] button')`);
await sleep(400);
check("AG4 허용 → decide(allow)", (await callsOf("chat_tile_decide", fromD)).map((a) => a.decision), ["allow"]);
await emit({ t: "permissionResolved", requestId: "jetski-acp-front:2", decision: "allow", by: "human" }, C);
await emit({ t: "turnEnded", turn: "a1", outcome: "ok", message: null }, C);
await sleep(500);

// AG5 가린 것 — 컨텍스트 고리는 보이고 지침 칸 · MCP 줄이 없다([지금 압축]은 있다) · `/rewind` 는 보내지 않고 터미널 전용 안내 · Esc 두 번에 고르기 없음
await emit({ t: "contextUsage", used: 950000, window: 1000000, source: "turn" }, C);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-context]')`, 3000);
check("AG5 고리 · 곁 [압축] 없음", [await ev(`!!document.querySelector('${L} [data-chat-tile-context]')`), await ev(`!!document.querySelector('${L} [data-chat-tile-compact-inline]')`)], [true, false]);
await clickAt(`document.querySelector('${L} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 3000);
check("AG5 풍선 — 수 · [지금 압축](지침 칸 · MCP 줄 없음)",
  await evj(`(() => { const p = document.querySelector('[data-chat-tile-context-popover]'); return JSON.stringify([!!p.querySelector('[data-chat-tile-context-tokens]'), !!p.querySelector('[data-chat-tile-compact]'), !!p.querySelector('[data-chat-tile-compact-instr]'), !!p.querySelector('[data-chat-tile-context-mcp]')]); })()`),
  [true, true, false, false]);
await shot("ag5-context.png");
await key("Escape");
await sleep(300);
const fromS = await callCount();
await setField("/rewind");
await key("Enter");
await sleep(500);
check("AG5 /rewind — 보내지 않는다 · 터미널 전용 안내", [(await callsOf("chat_tile_send", fromS)).length, (await slashNoteOf())?.kind], [0, "terminal"]);
await emit({ t: "turnStarted", turn: "a2" }, C);
await emit({ t: "turnEnded", turn: "a2", outcome: "ok", message: null }, C);
await sleep(400);
await key("Escape");
await sleep(120);
await key("Escape");
await sleep(500);
check("AG5 Esc 두 번 — 되감기 고르기 · 안내 없음", [await ev(`!!document.querySelector('[data-chat-tile-rewind-picker]')`), await slashNoteOf()], [false, null]);

// AG6 로그인 없음 — 서버 알림 낱말 login-required → 문구
await emit({ t: "notice", code: "login-required", detail: null }, C);
await sleep(300);
check("AG6 로그인 알림 — 터미널에서 agy 를 한 번 실행", /agy/.test((await noticeOf("login-required")) ?? ""), true);
await shot("ag6-login.png");

// AG7 채팅 모양을 끄면 Antigravity 칸은 터미널 모양만(Claude Code · Codex 와 같다 — 우클릭 메뉴 없음)
await ev(`(async () => (await ${SET}).setChatTile(false))()`);
await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
await sleep(600);
check("AG7 끔 — 독 AI 칸 셋 그대로",
  await evj(`JSON.stringify([...document.querySelectorAll('.dock [data-launch="ai"]')].map((b) => b.dataset.aiId))`), ["claude", "codex", "agy"]);
await rightClickAt(`document.querySelector('${DOCK_AI("agy")}')`);
await sleep(400);
check("AG7 끔 — 우클릭 모양 메뉴 없음", await ev(`!!document.querySelector('${DOCK_MENU}')`), false);
await key("Escape");
await ev(`(async () => (await ${SET}).setChatTile(true))()`);

check("AG 예외 · console.error 없음", errors, []);
done();
