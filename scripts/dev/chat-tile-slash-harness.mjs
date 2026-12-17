// 헤드리스 검증 — **채팅 모양 AI 타일 · `/` 메뉴 · 컨텍스트 · 압축 · 되감기**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// G(`/` 메뉴 · 컨텍스트 사용량 · 압축 — docs/log/2026-11-28-chat-tile-stage4-5-contract.md 7절 S1–S15): 메뉴 여는 조건 · 거르기 · 키 · IME · Esc ·
// 터미널 전용 막기 · Aynx 동작 · 새 채팅 · Codex 스킬 · 압축 op 몸 · 미터 세 색 · 풍선 · 압축 표지 · 프로세스 없음 · 작은 타일 · 원격 · 폰.
// R(되감기 — docs/log/2026-11-28-chat-tile-stage6-contract.md 7절 FE-B S16–S30 · 13절): 기록 줄 단추 · 카드(범위 고르기 · 미리 보기 다시 · N개 더 ·
// 되돌릴 것 없음 · 기록 없음 · 반쪽 실패) · [실행] 없이는 실행 0 · 흔적 · 대화 되감기 뒤 다시 읽기 · 빈 칸에만 글 · 다른 창 · `/rewind` 고르기 · Codex · 작은 타일 · 원격 · 폰.
// 낮은 카드의 단추 곁 경고 · 다시 해도 같은 실패(압축 전 · 없는 기준점) · 그림만 보낸 메시지 · 빈 대화의 흔적 · 다음 턴 뒤에도 남는 압축 줄.
// `/clear` 는 같은 타일(pane id)에서 몸만 다시 선다 — 타일 상자 · 머리줄 DOM 그대로 · 등장 애니메이션 없음.
//
//   node scripts/dev/run-harness.mjs chat-tile-slash-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, mouse, clickAt, check, importApp, CONV, CHAT, bootPage, callsOf, callCount, emit, chatSpec, L,
  STOP, CT_HEAD, markFrame, frameKept, frameAnims, CODEX_PERMS, setRecord, rec, press, FIELD, setField, typeIn, fieldState, slashMenu,
  slashNoteOf, noticeOf, openPop, openCT, closeCT, CMODE, CLAUDE_CMDS, READY_C, keysOfG, CODEX_CMDS, UA, TA, U2_TEXT, RT0, claudeRec, codexRec,
  RVC, pv, rwDone, rwCalls, rwCard, rwTraces, rwPicker, seedRecord, RW_KEYS, rwShape, gMirror, G_PANE, setLabel, setSubGen, done
} from "./chat-tile-kit.mjs";

// ═══ G. `/` 메뉴 · 컨텍스트 사용량 · 압축(4 · 5단계 — docs/log/2026-11-28-chat-tile-stage4-5-contract.md 7절 S1–S15) ════════════
setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
/** 메뉴가 그 타일 몸 안 — 위 끝(탭 띠 · 옆 타일)을 넘지 않고 입력 칸 상자 위 · 보이는 줄 셋 이상 */
const slashInTile = () =>
  evj(`(() => { const m = document.querySelector('[data-chat-tile-slash-menu]'); const f = document.querySelector('${L} [data-chat-tile-face]'); const w = document.querySelector('${L} [data-flip-composer] .wrap'); if (!m || !f || !w) return 'null';
    const M = m.getBoundingClientRect(), F = f.getBoundingClientRect(), W2 = w.getBoundingClientRect(); const s = m.querySelector('[role="listbox"]');
    const vis = [...m.querySelectorAll('[role="option"]')].filter((r) => { const R = r.getBoundingClientRect(); const S = s.getBoundingClientRect(); return R.top >= S.top - 0.5 && R.bottom <= S.bottom + 0.5; }).length;
    return JSON.stringify({ inTile: M.top >= F.top - 0.5 && M.left >= F.left - 0.5 && M.right <= F.right + 0.5, above: M.bottom <= W2.top + 0.5, rows3: vis >= 3, scrolls: s.scrollHeight > s.clientHeight }); })()`);
const meterStale = () => ev(`document.querySelector('${L} [data-chat-tile-context]')?.hasAttribute('data-chat-tile-context-stale') ?? null`);
const slashPlace = () =>
  evj(`(() => { const m = document.querySelector('[data-chat-tile-slash-menu]'); const w = document.querySelector('${L} [data-flip-composer] .wrap'); if (!m || !w) return 'null'; const M = m.getBoundingClientRect(), W2 = w.getBoundingClientRect();
    return JSON.stringify({ above: M.bottom <= W2.top + 0.5, inside: M.left >= -0.5 && M.right <= innerWidth + 0.5 && M.top >= -0.5, scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
const slashAria = () => evj(`(() => { const el = ${FIELD}; return JSON.stringify([el.getAttribute('aria-autocomplete'), !!el.getAttribute('aria-controls'), !!el.getAttribute('aria-activedescendant') && !!document.getElementById(el.getAttribute('aria-activedescendant'))]); })()`);
const meter = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-context]'); if (!b) return 'null'; const c = document.querySelector('${L} [data-chat-tile-compact-inline]'); const m = document.querySelector('${L} [data-chat-tile-mode-chip]').getBoundingClientRect(); const B = b.getBoundingClientRect();
    const w = document.querySelector('${L} [data-flip-composer] .wrap').getBoundingClientRect();
    return JSON.stringify({ tone: b.dataset.chatTileContext, text: b.textContent.trim(), inline: c ? (c.getAttribute('aria-disabled') ?? 'on') : null, onEdge: !!b.closest('[data-flip-legend]') && B.top < m.top, inBox: B.right <= w.right + 0.5 && (!c || c.getBoundingClientRect().right <= w.right + 0.5) }); })()`);
const popOf = () =>
  evj(`(() => { const p = document.querySelector('[data-chat-tile-context-popover]'); if (!p) return 'null'; const R = p.getBoundingClientRect(); const w = document.querySelector('${L} [data-flip-composer] .wrap').getBoundingClientRect(); const b = p.querySelector('[data-chat-tile-compact]');
    return JSON.stringify({ tokens: p.querySelector('[data-chat-tile-context-tokens]')?.textContent.trim() ?? null, source: p.querySelector('[data-chat-tile-context-source]')?.dataset.chatTileContextSource ?? null,
      last: p.querySelector('[data-chat-tile-context-last]')?.textContent.trim() ?? null, instr: !!p.querySelector('[data-chat-tile-compact-instr]'), go: b?.getAttribute('aria-disabled') ?? 'on', tip: b?.title || b?.dataset.tip || '',
      why: p.querySelector('[data-chat-tile-compact-blocked]')?.textContent.trim() ?? null, srcText: p.querySelector('[data-chat-tile-context-source]')?.textContent.trim() ?? null,
      inside: R.left >= -0.5 && R.right <= innerWidth + 0.5 && R.top >= -0.5 && R.bottom <= innerHeight + 0.5, above: R.bottom <= w.top + 0.5 }); })()`);

// S8 목록 없음(첫 보내기 전) — Aynx 줄 + 고정 compact · context + 대기 안내 줄
let gs = await openCT("claude", { permMode: null, cliMode: CMODE });
await typeIn("/");
let gm = await slashMenu();
check("S8 목록 없음 — Aynx 줄 · 고정 compact/context · 대기 줄 · 흐린 줄 없음",
  [gm?.groups, gm?.rows?.includes("model") && gm.rows.includes("clear") && gm.rows.includes("usage"), gm?.rows?.filter((n) => n === "compact" || n === "context"), gm?.pending, gm?.off],
  [["aynx", "builtin"], true, ["compact", "context"], true, []]);
check("S8 목록 전 고정 줄에도 설명(Aynx 문구)", [gm?.descs?.compact, gm?.descs?.context], ["대화 컨텍스트 압축", "컨텍스트 사용량 보기"]);
await shot("g-s8-pending.png");
await setField("");
await closeCT(gs);

// S1 Claude 스냅숏 commands — `/` 로 메뉴 · 무리 머리 · 흐린 doctor · CLI 가 알린 터미널 전용 이름 color
gs = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
let GC = gs.chat.chatId;
let g0 = await callCount();
for (const t of ["hello /co", " /co", "$co"]) {
  await setField("");
  await typeIn(t);
  check(`S1 메뉴는 첫 글자 / 일 때만 — ${JSON.stringify(t)} 는 열지 않음`, await slashMenu(), null);
}
await setField("");
await typeIn("/");
gm = await slashMenu();
check("S1 `/` → 메뉴 · 무리 머리 다섯 · doctor · color 흐림(aria-disabled) · 숨김 없음",
  [gm?.groups, gm?.off, gm?.rows?.includes("docs"), gm?.rows?.includes("heron-notes"), gm?.rows?.length <= 50],
  [["aynx", "builtin", "skill", "command", "terminal"], ["color", "config", "doctor"], true, true, true]);
check("S1 메뉴는 입력 칸 상자 위 · 화면 안 · 포커스는 입력 칸 · aria", [await slashPlace(), (await fieldState()).focus, await slashAria()],
  [{ above: true, inside: true, scroll: true }, true, ["list", true, true]]);
await shot("g-s1-menu-claude.png");

// S2 거르기 · ↓ · Enter → "/compact " · 메뉴 닫힘 · 보내기 없음
await typeIn("comp");
check("S2 `/comp` → compact · 흐린 고정 터미널 이름(autocompact)", [(await slashMenu())?.rows, (await slashMenu())?.sel], [["compact", "autocompact"], "compact"]);
await setField("/co");
await sleep(200);
gm = await slashMenu();
check("S2 `/co` → 무리는 붙어 있고 무리 안은 이름 앞 일치가 먼저 · 무리 머리 되풀이 없음", [gm?.rows?.slice(0, 7), gm?.sel, gm?.groups], [["copy", "usage", "code-review", "compact", "context", "docs", "color"], "copy", ["aynx", "builtin", "skill", "terminal"]]);
await shot("g-s2-filter.png");
for (let i = 0; i < 6 && (await slashMenu())?.sel !== "context"; i++) await press("ArrowDown");
await press("ArrowDown");
check("S2 ↓ 는 다음 무리의 고를 수 있는 줄로(설명 일치 docs)", (await slashMenu())?.sel, "docs");
await press("ArrowUp");
await press("ArrowUp");
check("S2 ↑ 두 번 → compact", (await slashMenu())?.sel, "compact");
await press("Enter");
check("S2 Enter → 칸 \"/compact \" · 커서 끝 · 메뉴 닫힘 · chat_tile_send 없음", [await fieldState(), await slashMenu(), (await callsOf("chat_tile_send", g0)).length],
  [{ value: "/compact ", caret: 9, focus: true }, null, 0]);
await setField("/code");
await press("Tab");
check("S2 Tab 도 고른다 — \"/code-review \"", (await fieldState()).value, "/code-review ");

// S3 IME 조합 중 Enter · Shift+Enter 는 메뉴가 받지 않는다
await setField("/co");
await sleep(150);
const synth = (init) =>
  evj(`(() => { const el = ${FIELD}; const e = new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, ${JSON.stringify(init)})); el.dispatchEvent(e); return JSON.stringify({ prevented: e.defaultPrevented, value: el.value }); })()`);
g0 = await callCount();
check("S3 IME 조합 중 Enter(isComposing) → 아무것도 안 함", await synth({ key: "Enter", code: "Enter", isComposing: true }), { prevented: false, value: "/co" });
check("S3 IME keyCode 229 → 아무것도 안 함", await synth({ key: "Process", code: "Enter", keyCode: 229 }), { prevented: false, value: "/co" });
check("S3 Shift+Enter → 메뉴가 막지 않는다(줄바꿈 그대로)", (await synth({ key: "Enter", code: "Enter", shiftKey: true })).value, "/co");
check("S3 그 사이 메뉴는 열린 채 · 보내기 없음", [(await slashMenu()) !== null, (await callsOf("chat_tile_send", g0)).length], [true, 0]);

// S4 Esc → 닫힘 · 같은 글에 다시 안 열림 · 한 자 더 치면 열림
await press("Escape");
check("S4 Esc → 닫힘 · 칸 글 그대로", [await slashMenu(), (await fieldState()).value], [null, "/co"]);
await press("ArrowRight");
check("S4 글이 같으면 다시 열지 않는다", await slashMenu(), null);
await typeIn("n");
check("S4 한 자 더 치면 열림(/con)", (await slashMenu())?.rows?.[0], "context");

// S5 터미널 전용 — 쳐서 보내기 · 흐린 줄 누름 모두 보내지 않고 안내
await setField("/doctor");
await sleep(150);
g0 = await callCount();
await press("Enter");
check("S5 `/doctor` + Enter → chat_tile_send 없음 · 안내 줄 · 글 남음 · 메뉴 다시 안 열림", [(await callsOf("chat_tile_send", g0)).length, await slashNoteOf(), (await fieldState()).value, await slashMenu()],
  [0, { kind: "terminal", text: "/doctor은(는) 터미널 모양에서만 됩니다 — 터미널 모양으로 열어 주세요" }, "/doctor", null]);
await shot("g-s5-terminal-note.png");
await typeIn(" ");
check("S5 다음 입력에 안내 줄이 걷힌다", await slashNoteOf(), null);
await setField("/config theme");
await press("Enter");
check("S5 고정 터미널 전용(/config x) 도 막는다", [(await callsOf("chat_tile_send", g0)).length, (await slashNoteOf())?.kind], [0, "terminal"]);
await setField("/col");
await sleep(150);
await clickAt(`document.querySelector('[data-chat-tile-slash-menu] [data-chat-tile-slash="color"]')`);
check("S5 흐린 줄을 눌러도 넣지 않고 안내만", [(await fieldState()).value, (await slashNoteOf())?.text?.startsWith("/color"), (await callsOf("chat_tile_send", g0)).length], ["/col", true, 0]);

// 모르는 `/x` 는 글로 간다
await setField("/nope 이건 그냥 글");
g0 = await callCount();
await press("Enter");
let gsent = await callsOf("chat_tile_send", g0);
check("S5 모르는 /nope → 보통 글로 보낸다 · skills 빈 칸", gsent.map((a) => [a.text, a.skills]), [["/nope 이건 그냥 글", []]]);
await emit(READY_C, GC);
await emit({ t: "turnStarted", turn: "g1" }, GC);
await emit({ t: "userAccepted", clientId: gsent[0]?.clientId ?? null, text: "/nope 이건 그냥 글" }, GC);
await emit({ t: "turnEnded", turn: "g1", outcome: "ok", message: null }, GC);
await sleep(600);

// 과금 클라우드 리뷰(`/code-review ultra` · 별칭 `/review ultra`)는 `/ultrareview` 처럼 막는다 — 다른 인자는 글로 간다
const ULTRA_NOTE = { kind: "terminal", text: "/code-review ultra은(는) 터미널 모양에서만 됩니다 — 터미널 모양으로 열어 주세요" };
for (const [command, argsAfterEsc] of [["/code-review ultra", ""], ["/code-review", " ULTRA 12"], ["/review ultra", ""]]) {
  await setField("");
  await typeIn(command);
  await sleep(150);
  if (argsAfterEsc) {
    await press("Escape");
    await typeIn(argsAfterEsc);
  }
  const typed = command + argsAfterEsc;
  g0 = await callCount();
  await press("Enter");
  check(`${typed}${argsAfterEsc ? " (메뉴 닫은 뒤 인자 입력)" : ""} + Enter → 보내기 없음 · 터미널 안내 · 글 남음`,
    [(await callsOf("chat_tile_send", g0)).length, await slashNoteOf(), (await fieldState()).value], [0, ULTRA_NOTE, typed]);
}
await shot("g-code-review-ultra-note.png");
await setField("/code-review low");
g0 = await callCount();
await press("Enter");
gsent = await callsOf("chat_tile_send", g0);
check("/code-review low → 글로 보낸다", gsent.map((a) => a.text), ["/code-review low"]);
await emit({ t: "turnStarted", turn: "g1u" }, GC);
await emit({ t: "userAccepted", clientId: gsent[0]?.clientId ?? null, text: "/code-review low" }, GC);
await emit({ t: "turnEnded", turn: "g1u", outcome: "ok", message: null }, GC);
await sleep(600);

// S6 `/model` 줄 → 모델 메뉴 · 글 비움 · 쳐서 보낸 /model sonnet 도 메뉴
await setField("/mod");
await sleep(150);
g0 = await callCount();
await press("Enter");
check("S6 /model 줄 → 모델 메뉴 열림 · 칸 비움 · 보내기 없음", [await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 2000), (await fieldState()).value, (await callsOf("chat_tile_send", g0)).length], [true, "", 0]);
await shot("g-s6-model-menu.png");
await press("Escape");
await setField("/model sonnet");
await press("Enter");
check("S6 쳐서 보낸 /model sonnet → 모델 메뉴 · 보내기 없음 · set_model 없음", [await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 2000), (await callsOf("chat_tile_send", g0)).length, (await callsOf("chat_tile_set_model", g0)).length], [true, 0, 0]);
await press("Escape");
await waitFor(`!document.querySelector('[data-flip-model-menu]')`, 2000);

// Aynx 동작 — /usage = 사용량 화면 · /resume = 지난 대화 · /copy = 안내 줄
await setField("/usage");
await press("Enter");
check("S6 /usage → 사용량 화면", await ev(`(async () => (await ${importApp("app/usage-view.svelte.ts")}).usageViewOpen())()`), true);
await shot("g-s6-usage.png");
await ev(`(async () => (await ${importApp("app/usage-view.svelte.ts")}).closeCoverView(false))()`);
await sleep(300);
await setField("/resume");
await press("Enter");
check("S6 /resume → 지난 대화 열림", await ev(`(async () => (await ${importApp("app/folder-conversations.svelte.ts")}).folderConversationsVisible())()`), true);
await ev(`(async () => (await ${importApp("app/folder-conversations.svelte.ts")}).closeFolderConversations())()`);
await sleep(300);
await setField("/copy");
await press("Enter");
check("S6 /copy → 안내 줄 copyHint · 보내기 없음", [(await slashNoteOf())?.kind, (await callsOf("chat_tile_send", g0)).length], ["copyHint", 0]);
await setField("");

// S7 /clear → 같은 자리 새 채팅(chatId 바뀜) · 옛 항목 chat_tile_close · 머리줄 이름 자리는 대화 제목 → CLI 이름
const S7_TITLE = "지울 대화";
await emit(READY_C, GC);
await ev(`(window.__convOthers = [{ agent: 'claude', id: '${CONV}', cwd: ${JSON.stringify(gs.chat.cwd)}, branch: null, title: ${JSON.stringify(S7_TITLE)}, titleSource: 'ai', startedAt: Date.now() - 60000,
  updatedAt: Date.now(), model: null, forkedFrom: null, cwdExists: true }], 1)`);
await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).loadConversations())()`);
check("S7 (준비) 대화 제목이 이름 자리에", await waitFor(`(${CT_HEAD})?.querySelector('.pane-name.lent')?.firstChild?.textContent === ${JSON.stringify(S7_TITLE)}`, 4000), true);
await ev(`(window.__convOthers = null, 1)`);
await markFrame();
g0 = await callCount();
await setField("/clear");
await press("Enter");
const clearAnims = await frameAnims();
await waitFor(`window.__calls.slice(${g0}).some(([c, a]) => c === 'chat_tile_close' && a.chat === ${JSON.stringify(GC)})`, 4000);
await waitFor(`window.__calls.slice(${g0}).filter(([c]) => c === 'chat_tile_subscribe').length >= 2`, 4000);
await sleep(500);
const gsNew = await chatSpec();
check("S7 /clear → 잎의 chatId 바뀜 · 같은 cli · 같은 자리 · 옛 항목 close · 보내기 없음",
  [gsNew.chat.chatId !== GC, gsNew.chat.cli, gsNew.tab === gs.tab, (await callsOf("chat_tile_close", g0)).some((a) => a.chat === GC), (await callsOf("chat_tile_send", g0)).length],
  [true, "claude", true, true, 0]);
check("S7 /clear → 같은 타일(pane id) · 틀 · 머리줄 DOM 그대로 · 등장 애니메이션 없음 · 입력 칸 포커스",
  [gsNew.id === gs.id, ...(await frameKept()), clearAnims, (await fieldState()).focus], [true, true, true, 0, true]);
check("S7 /clear → 머리줄 이름 자리가 CLI 이름으로", await evj(`(() => { const n = (${CT_HEAD})?.querySelector('.pane-name'); return JSON.stringify([n?.classList.contains('lent'), n?.firstChild?.textContent]); })()`), [false, "Claude Code"]);
gs = gsNew;
GC = gs.chat.chatId;

// S11 컨텍스트 미터 — 세 색 · 85 % 부터 인라인 [압축] · 풍선 → chat_tile_compact{instructions:null}(지침 칸 없음)
await emit(READY_C, GC);
await emit({ t: "contextUsage", used: 36149, window: 1000000, source: "turn" }, GC);
await sleep(300);
check("S11 contextUsage{36149, 1M} → 미터 4% · 중성 · 윗변 새긴 글 · 인라인 [압축] 없음", await meter(), { tone: "ok", text: "4%", inline: null, onEdge: true, inBox: true });
await shot("g-s11-meter-ok.png");
await emit({ t: "contextUsage", used: 780000, window: 1000000, source: "turn" }, GC);
await sleep(250);
check("S11 78% → warn", (await meter())?.tone, "warn");
await shot("g-s11-meter-warn.png");
await emit({ t: "contextUsage", used: 900000, window: 1000000, source: "turn" }, GC);
await sleep(250);
check("S11 90% → high · 바깥 [압축] 없음", await meter(), { tone: "high", text: "90%", inline: null, onEdge: true, inBox: true });
await shot("g-s11-meter-high.png");
check("S11 미터 누름 → 풍선", await openPop(), true);
check("S11 풍선 줄 이름 = \"컨텍스트\" · 이름표 = \"컨텍스트 사용량\"", await evj(`(() => { const p = document.querySelector('[data-chat-tile-context-popover]'); return JSON.stringify([p?.querySelector('[data-telemetry-section="context"] .ro-k')?.textContent.trim() ?? null, p?.getAttribute('aria-label') ?? null]); })()`),
  ["컨텍스트", "컨텍스트 사용량"]);
// 안내 문장(스스로 압축하기도 한다)은 줄이 아니라 [지금 압축] 툴팁이다(2026-12-05 A안)
check("S11 풍선 — 수 · 출처 · 지침 칸 없음 · [지금 압축] 켬 · 툴팁 안내 · 입력 칸 위", await popOf(),
  { tokens: "900k / 1M · 90%", source: "turn", last: null, instr: false, go: "on", tip: "CLI는 가득 차기 전에 스스로 압축하기도 합니다", why: null, srcText: "마지막 턴 기준", inside: true, above: true });
await shot("g-s11-popover.png");
// 폰 화면 키보드가 오르내리면 높이만 바뀐다 — 풍선은 열려 있고(자리만 다시) 폭이 바뀌면 닫힌다
{
  const [w0, h0] = JSON.parse(await ev(`JSON.stringify([innerWidth, innerHeight])`));
  await send("Emulation.setDeviceMetricsOverride", { width: w0, height: h0 - 200, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const kb = await popOf();
  await send("Emulation.setDeviceMetricsOverride", { width: w0, height: h0, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const back = await popOf();
  await send("Emulation.setDeviceMetricsOverride", { width: w0 - 40, height: h0, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  const narrow = await popOf();
  await send("Emulation.setDeviceMetricsOverride", { width: w0, height: h0, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  check("S11 높이만 줄었다 늘면 풍선 그대로(화면 안 · 입력 칸 위) · 폭이 바뀌면 닫힘",
    [kb?.inside, kb?.above, back?.inside, back?.above, narrow], [true, true, true, true, null]);
  await openPop();
}
g0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-context-popover] [data-chat-tile-compact]')`);
let gcomp = await callsOf("chat_tile_compact", g0);
check("S11 [지금 압축] → chat_tile_compact 열쇠 chat · epoch · instructions = null · 풍선 닫힘", [gcomp.map((a) => [keysOfG(a), a.chat === GC, typeof a.epoch, a.instructions]), await popOf()],
  [[[["chat", "epoch", "instructions"], true, "number", null]], null]);

// S12 압축 표지 — started → 알림 · 바쁨 · done → 36.2k → 8.3k
await emit({ t: "turnStarted", turn: null }, GC);
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, GC);
await sleep(300);
check("S12 started → \"압축하는 중\" 알림 · [중지] · 바깥 [압축] 없음", [await noticeOf("compacting"), await ev(`!!document.querySelector('${STOP}')`), (await meter())?.inline],
  ["컨텍스트 압축 중", true, null]);
// 하는 중 줄의 표시 = 앱의 고리 스피너(`BusyRing`) — 도는 아이콘(`>>` 겹화살표 sync)이 아니다 · 줄 높이는 아이콘 줄 그대로
check("S12 하는 중 줄 — 고리 스피너 하나 · 아이콘 svg 없음 · 13px 상자 · 돈다", await evj(`(() => { const n = document.querySelector('${L} [data-chat-tile-notice="compacting"]'); const r = n?.querySelector('[data-busy-ring]'); const b = r?.getBoundingClientRect(); const ring = r?.firstElementChild; return JSON.stringify([n?.querySelectorAll('[data-busy-ring]').length ?? 0, n?.querySelectorAll('svg').length ?? -1, b ? [Math.round(b.width), Math.round(b.height)] : null, ring ? getComputedStyle(ring).animationName.includes('busy-ring-spin') : false, r?.getAttribute('aria-hidden')]); })()`),
  [1, 0, [13, 13], true, "true"]);
await openPop();
check("S12 턴 중 [지금 압축] 흐림 · 툴팁 · 이유 줄이 보인다", [(await popOf())?.go, (await popOf())?.tip, (await popOf())?.why], ["true", "턴이 끝난 뒤 압축할 수 있습니다", "턴이 끝난 뒤 압축할 수 있습니다"]);
g0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-context-popover] [data-chat-tile-compact]')`);
check("S12 흐린 [지금 압축] 은 보내지 않는다", (await callsOf("chat_tile_compact", g0)).length, 0);
await shot("g-s12-compacting.png");
await press("Escape");
await emit({ t: "compaction", phase: "done", trigger: "manual", preTokens: 36241, postTokens: 8335 }, GC);
await emit({ t: "contextUsage", used: 900000, window: 1000000, source: "preCompact" }, GC);
await sleep(300);
check("S12 done → \"컨텍스트 압축됨 · 36.2k 토큰\"(CLI 가 실은 뒤 수는 쓰지 않음) · started 줄은 갈음됨", [await noticeOf("compacted"), await noticeOf("compacting")], ["컨텍스트 압축됨 · 36.2k 토큰", null]);
check("S12 끝난 줄 — 압축 아이콘(compress) · 스피너 없음", await evj(`(() => { const n = document.querySelector('${L} [data-chat-tile-notice="compacted"]'); const d = n?.querySelector('svg path')?.getAttribute('d') ?? ''; return JSON.stringify([n?.querySelectorAll('svg').length ?? 0, d.startsWith('M5 14q-.425'), n?.querySelectorAll('[data-busy-ring]').length ?? -1]); })()`),
  [1, true, 0]);
check("S12 압축 뒤 미터 — 압축 전 값 그대로 · 흐림 표지", [(await meter())?.text, await meterStale()], ["90%", true]);
await shot("g-s12-compacted.png");
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, GC);
await sleep(800);
await openPop();
check("S12 턴 뒤 풍선 — 마지막 압축(압축 전 수만) · 출처 압축 전 값 · 단추 켬", [(await popOf())?.last, (await popOf())?.source, (await popOf())?.srcText, (await popOf())?.go],
  ["지난 압축 전 36.2k", "preCompact", "압축 전 값 — 다음 턴에 갱신됩니다", "on"]);
await shot("g-s12-stale-popover.png");
await press("Escape");
await emit({ t: "turnStarted", turn: null }, GC);
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, GC);
await emit({ t: "notice", code: "compact-failed", detail: "Not enough messages to compact." }, GC);
await sleep(300);
check("S12 실패 알림이 \"압축하는 중\" 줄을 갈음한다", [await noticeOf("compact-failed"), await noticeOf("compacting")], ["압축하지 못했습니다: Not enough messages to compact.", null]);
await shot("g-s12-failed.png");
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, GC);
await sleep(600);
// [중지] 한 압축 — 중립 줄(오류 색 아님) · 돌던 줄 없음
await emit({ t: "turnStarted", turn: null }, GC);
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, GC);
await emit({ t: "notice", code: "compact-canceled", detail: null }, GC);
await sleep(300);
check("S12 멈춘 압축 → \"압축을 중지했습니다\" · 돌던 줄 없음 · 오류 색 아님",
  [await noticeOf("compact-canceled"), await noticeOf("compacting"), await ev(`document.querySelector('${L} [data-chat-tile-notice="compact-canceled"]')?.classList.contains('err') ?? null`)],
  ["압축을 중지했습니다", null, false]);
await shot("g-s12-canceled.png");
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, GC);
await sleep(600);
// 다음 턴의 값이 오면 흐림이 걷힌다
await emit({ t: "turnStarted", turn: null }, GC);
await emit({ t: "contextUsage", used: 41000, window: 1000000, source: "turn" }, GC);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, GC);
await sleep(500);
check("S12 다음 턴 값 → 미터 흐림 걷힘", [(await meter())?.text, await meterStale()], ["4%", false]);
await closeCT(gs);

// S13 프로세스 없음(Claude) — [지금 압축] 은 입력 칸에 넣기만 · invoke 없음
gs = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS, context: { used: 905000, window: 1000000, source: "turn" }, lastCompaction: { trigger: "manual", preTokens: 36241, postTokens: 8335 } });
GC = gs.chat.chatId;
check("S13 스냅숏 context → 미터 high", (await meter())?.tone, "high");
await openPop();
check("S13 스냅숏 lastCompaction → 풍선 마지막 압축(압축 전 수만)", (await popOf())?.last, "지난 압축 전 36.2k");
g0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-context-popover] [data-chat-tile-compact]')`);
check("S13 stopped Claude [지금 압축] → 칸 \"/compact \" · invoke 없음 · 풍선 닫힘",
  [(await fieldState()).value, (await callsOf("chat_tile_compact", g0)).length, (await callsOf("chat_tile_send", g0)).length, await popOf()], ["/compact ", 0, 0, null]);
await setField("");

// 작은 타일(560×400) — 메뉴 · 미터 · 풍선이 화면 안 · 친 글을 덮지 않는다
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await typeIn("/");
check("작은 타일 — 메뉴가 입력 칸 위 · 화면 안", await slashPlace(), { above: true, inside: true, scroll: true });
check("작은 타일 — 메뉴가 타일 몸 안(탭 띠 · 옆 타일 위로 넘지 않음) · 줄 셋 이상 · 안에서 구름", await slashInTile(), { inTile: true, above: true, rows3: true, scrolls: true });
await shot("g-small-menu-claude.png");
await press("Escape");
await setField("");
check("작은 타일 — 미터 · 인라인 [압축] 이 입력 칸 상자 안", (await meter())?.inBox, true);
await openPop();
check("작은 타일 — 풍선 화면 안", (await popOf())?.inside, true);
await shot("g-small-popover.png");
await press("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await closeCT(gs);

// S16 정확히 친 이름 — 흐린 줄이어도 그 줄이 고른 줄 · Enter 는 보내기 길이 막고 안내 · 다른 명령을 넣지 않는다
const EXACT_CMDS = {
  commands: [
    { name: "doctor", description: "Diagnose the install", hint: "", kind: "skill", aliases: [] },
    { name: "skill-doctor", description: "Check skills for problems", hint: "", kind: "skill", aliases: [] },
    { name: "update-config", description: "Edit settings.json for you", hint: "", kind: "skill", aliases: [] },
    { name: "clear", description: "Clear conversation history and free up context", hint: "", kind: "builtin", aliases: ["reset", "new"] },
    { name: "effort", description: "Set effort level", hint: "", kind: "builtin", aliases: [] },
    { name: "rename", description: "Rename the current conversation", hint: "", kind: "builtin", aliases: [] },
    { name: "do-thing", description: "x", hint: "", kind: "command", aliases: [] },
    ...Array.from({ length: 60 }, (_, i) => ({ name: `zz-skill-${String(i).padStart(2, "0")}`, description: "filler", hint: "", kind: "skill", aliases: [] })),
  ],
  terminal: ["doctor"],
};
gs = await openCT("claude", { permMode: null, cliMode: CMODE, commands: EXACT_CMDS });
GC = gs.chat.chatId;
g0 = await callCount();
for (const [typed, name] of [["doctor", "doctor"], ["config", "config"]]) {
  await setField("");
  await typeIn(`/${typed}`);
  gm = await slashMenu();
  check(`S16 /${typed} → 맨 위 · 고른 줄 ${name}(흐림) · 빈 결과 줄 없음`, [gm?.rows?.[0], gm?.sel, gm?.off?.includes(name), gm?.empty], [name, name, true, false]);
  await shot(`g-s16-exact-${typed}.png`);
  await press("Enter");
  check(`S16 /${typed} + Enter → 다른 명령을 넣지 않음 · 보내기 없음 · 안내 줄`, [(await fieldState()).value, (await callsOf("chat_tile_send", g0)).length, (await slashNoteOf())?.kind], [`/${typed}`, 0, "terminal"]);
}
await setField("");
await typeIn("/config");
await press("Tab");
check("S16 /config + Tab → 넣지 않고 안내만", [(await fieldState()).value, (await slashNoteOf())?.kind, (await callsOf("chat_tile_send", g0)).length], ["/config", "terminal", 0]);
await setField("");
await typeIn("/skill-doctor");
await press("Tab");
check("S16 /skill-doctor(고를 수 있는 정확 일치) + Tab → 그 이름을 넣는다", (await fieldState()).value, "/skill-doctor ");
await setField("");
await typeIn("/skill-doctor");
await press("Enter");
check("S16 /skill-doctor + Enter → 친 그대로 보낸다(다른 명령이 아니다)", (await callsOf("chat_tile_send", g0)).map((a) => a.text), ["/skill-doctor"]);
await emit({ t: "turnStarted", turn: "s16-send" }, GC);
await emit({ t: "turnEnded", turn: "s16-send", outcome: "ok", message: null }, GC);
await sleep(300);
await setField("");
await typeIn("/do");
gm = await slashMenu();
check("S16 /do(정확 일치 없음) → 무리 머리 되풀이 없음 · 첫 고를 수 있는 줄", [gm?.groups?.length === new Set(gm?.groups).size, gm?.off?.includes(gm?.sel)], [true, false]);
await setField("");
await typeIn("/permissions");
gm = await slashMenu();
check("S16 목록에 없는 고정 터미널 이름(/permissions) → 흐린 줄 · \"보내면 글로 갑니다\" 없음", [gm?.rows, gm?.off, gm?.empty], [["permissions"], ["permissions"], false]);
await setField("");
await typeIn("/");
gm = await slashMenu();
check("S16 Aynx 줄 설명은 Aynx 문구 — /clear · /effort · /rename", [gm?.descs?.clear, gm?.descs?.effort, gm?.descs?.rename], ["이 자리에 새 채팅", "응답 강도 고르기", "지난 대화 목록에서 이름 바꾸기"]);
// 셈은 7단계 갈래 표(`chat-tile-slash.ts`) 뒤의 값 · 로컬 Claude · Codex 의 `/album` 한 줄 포함(오케스트레이션 3단계)
check("S16 빈 질의 — 50줄 · 바닥에 \"N개 더\" 줄(고를 수 없음)", [gm?.rows?.length, gm?.more], [50, "25개 더 있습니다 — 더 쳐서 좁혀 보세요"]);
await ev(`(() => { const s = document.querySelector('[data-chat-tile-slash-menu] [role="listbox"]'); s.scrollTop = s.scrollHeight; return 1; })()`);
await sleep(200);
await shot("g-s16-more.png");
await press("Escape");
await setField("");
await closeCT(gs);

// S9 Codex 스킬 — `$name ` 넣기 · 보내기 skills:[name] · 글에서 지우면 skills:[]
gs = await openCT("codex", { permMode: null, cliMode: { mode: "readOnly", choices: CODEX_PERMS }, commands: CODEX_CMDS });
let GX = gs.chat.chatId;
await typeIn("/");
gm = await slashMenu();
check("S9 Codex 메뉴 — Aynx 줄(compact · approvals …) + 스킬 줄은 $name", [gm?.groups, gm?.rows?.includes("compact"), gm?.rows?.includes("approvals"), gm?.labels?.filter((l) => l.startsWith("$"))],
  [["aynx", "skill"], true, true, ["$heron-review", "$review-agent", "$tidy-imports"]]);
await shot("g-s9-menu-codex.png");
await typeIn("her");
await press("Enter");
check("S9 스킬 고름 → 칸 \"$heron-review \"", (await fieldState()).value, "$heron-review ");
await typeIn("src 를 봐 줘");
g0 = await callCount();
await press("Enter");
gsent = await callsOf("chat_tile_send", g0);
check("S9 보내기 → text 그대로 · skills:[heron-review]", gsent.map((a) => [a.text, a.skills]), [["$heron-review src 를 봐 줘", ["heron-review"]]]);
await emit({ t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: CONV }, GX);
await emit({ t: "turnStarted", turn: "x1" }, GX);
await emit({ t: "userAccepted", clientId: gsent[0]?.clientId ?? null, text: gsent[0]?.text }, GX);
await emit({ t: "turnEnded", turn: "x1", outcome: "ok", message: null }, GX);
await sleep(600);
await setField("/tidy");
await sleep(150);
await press("Enter");
await setField("그냥 글로 바꿈");
g0 = await callCount();
await press("Enter");
gsent = await callsOf("chat_tile_send", g0);
check("S9 고른 뒤 글에서 $name 을 지우면 skills:[]", gsent.map((a) => a.skills), [[]]);
await emit({ t: "turnStarted", turn: "x2" }, GX);
await emit({ t: "userAccepted", clientId: gsent[0]?.clientId ?? null, text: gsent[0]?.text }, GX);
await emit({ t: "turnEnded", turn: "x2", outcome: "ok", message: null }, GX);
await sleep(600);

// S10 Codex /compact — 메뉴 줄 · 쳐서 보내기 모두 chat_tile_compact · 보내기 없음
await setField("/compact");
await sleep(150);
g0 = await callCount();
await press("Enter");
gcomp = await callsOf("chat_tile_compact", g0);
check("S10 Codex /compact 줄 → chat_tile_compact{instructions:null} · 칸 비움 · 보내기 없음", [gcomp.map((a) => [keysOfG(a), a.chat === GX, a.instructions]), (await fieldState()).value, (await callsOf("chat_tile_send", g0)).length],
  [[[["chat", "epoch", "instructions"], true, null]], "", 0]);
await emit({ t: "turnStarted", turn: "x3" }, GX);
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, GX);
await emit({ t: "contextUsage", used: 4800, window: 272000, source: "tokenUsage" }, GX);
await emit({ t: "compaction", phase: "done", trigger: "manual", preTokens: 61000, postTokens: null }, GX);
await emit({ t: "turnEnded", turn: "x3", outcome: "ok", message: null }, GX);
await sleep(600);
await setField("/compact");
await press("Escape");
g0 = await callCount();
await press("Enter");
check("S10 쳐서 보낸 /compact(메뉴 닫힘) → chat_tile_compact · 보내기 없음", [(await callsOf("chat_tile_compact", g0)).length, (await callsOf("chat_tile_send", g0)).length], [1, 0]);
await emit({ t: "turnStarted", turn: "x4" }, GX);
await emit({ t: "turnEnded", turn: "x4", outcome: "ok", message: null }, GX);
await sleep(600);
check("S10 Codex 미터 — 2%(4.8k / 272k)", (await meter())?.text, "2%");
await openPop();
check("S10 Codex 풍선 — 지침 칸 없음 · 출처 CLI 가 알린 값 · 마지막 압축은 압축 전 수만", [(await popOf())?.instr, (await popOf())?.source, (await popOf())?.last], [false, "tokenUsage", "지난 압축 전 61k"]);
await shot("g-s10-popover-codex.png");
await press("Escape");
// /approvals → 권한 모드 메뉴 · /status → 풍선
await setField("/approvals");
await press("Enter");
check("S10 /approvals → 권한 모드 메뉴", await waitFor(`!!document.querySelector('[data-chat-tile-mode-menu]')`, 2000), true);
await press("Escape");
await setField("/status");
await press("Enter");
check("S10 /status → 컨텍스트 사용량 풍선", await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 2000), true);
await press("Escape");
await setField("/mcp");
await press("Enter");
// 7단계 — Codex `/mcp` 는 MCP 상태 풍선(보내지 않는다)
check("S10 Codex /mcp → MCP 풍선 · 보내기 없음", [await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 2000), (await callsOf("chat_tile_send", g0)).length], [true, 0]);
await press("Escape");
// S17 Codex 정확히 친 이름이 고른 줄 — 스킬($review-agent)을 넣지 않는다 · "글로 갑니다" 없음. 터미널 전용(init)은 흐린 줄 · 안내
await setField("");
await typeIn("/init");
gm = await slashMenu();
check("S17 Codex /init → 흐린 줄 맨 위 · 고른 줄 · 빈 결과 줄 없음", [gm?.rows?.[0], gm?.sel, gm?.off?.includes("init"), gm?.empty], ["init", "init", true, false]);
await press("Enter");
check("S17 Codex /init + Enter → 넣지 않음 · 보내기 없음 · 안내 줄", [(await fieldState()).value, (await callsOf("chat_tile_send", g0)).length, (await slashNoteOf())?.kind], ["/init", 0, "terminal"]);
await setField("");
await typeIn("/review");
gm = await slashMenu();
check("S17 Codex /review → Aynx 줄 맨 위 · 고른 줄 · 흐리지 않음 · 빈 결과 줄 없음", [gm?.rows?.[0], gm?.sel, gm?.off?.includes("review"), gm?.empty], ["review", "review", false, false]);
await shot("g-s17-codex-review.png");
await press("Enter");
check("S17 Codex /review + Enter → 스킬을 넣지 않고 검토 카드 · 보내기 없음", [(await fieldState()).value, (await callsOf("chat_tile_send", g0)).length, await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 2000)], ["", 0, true]);
await clickAt(`document.querySelector('${L} [data-chat-tile-review-cancel]')`);
await setField("");
await typeIn("/nope");
check("S17 Codex 모르는 /nope → 빈 결과 줄(정말 글로 간다)", (await slashMenu())?.empty, true);
await setField("");
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await typeIn("/");
check("작은 타일 — Codex 메뉴가 입력 칸 위 · 화면 안", await slashPlace(), { above: true, inside: true, scroll: true });
check("작은 타일 — Codex 메뉴가 타일 몸 안 · 줄 셋 이상", await slashInTile().then((x) => [x?.inTile, x?.above, x?.rows3]), [true, true, true]);
await shot("g-small-menu-codex.png");
await press("Escape");
await setField("");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await closeCT(gs);
await ev(`(window.__ctSnap = null, 1)`);
check("G 메인 PC 예외 0", errors.slice(), []);

// ═══ R. 되감기(6단계 — docs/log/2026-11-28-chat-tile-stage6-contract.md 7절 FE-B · 13절) ════════════════════════
errors.length = 0;
const rwFailed = (anchor, scope, error) => ({ ...pv(anchor, scope), phase: "failed", can: false, error });
const trCalls = (from) => callsOf("agent_conversation_transcript", from);
const rwBtns = () =>
  evj(`JSON.stringify([...document.querySelectorAll('${L} [data-chat-tile-rewind]')].map((b) => ({ a: b.dataset.chatTileRewind, user: !!b.closest('[data-item="user"]'), op: getComputedStyle(b).opacity, dis: b.getAttribute('aria-disabled'), label: b.getAttribute('aria-label') })))`);
const rwBtn = (a) => `document.querySelector('${L} [data-chat-tile-rewind="${a}"]')`;
const rwLine = (k) => ev(`document.querySelector('${L} [data-chat-tile-rewind-line="${k}"]')?.textContent.trim() ?? null`);
const hoverAt = async (expr) => {
  const r = await evj(`(() => { const e = ${expr}; if (!e) return 'null'; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }); })()`);
  if (r) await mouse("mouseMoved", r.x, r.y, { buttons: 0 });
  await sleep(350);
};
/** 단추 줄에 붙인 경고 — 낮은 카드에서만 보인다 */
const rwPin = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-rewind-card]'); const p = c?.querySelector('[data-chat-tile-rewind-pin]'); if (!p) return 'null'; const s = document.querySelector('${L} [data-viewer-body]');
    const P = p.getBoundingClientRect(), S = s.getBoundingClientRect(), C = c.getBoundingClientRect(); const conf = c.querySelector('[data-chat-tile-rewind-confirm]')?.getBoundingClientRect(); const dup = c.querySelector('[data-chat-tile-rewind-body] .line.pinned');
    return JSON.stringify({ key: p.dataset.chatTileRewindPin, text: p.textContent.trim(), shown: P.height > 0 && P.top >= Math.max(S.top, C.top) - 0.5 && P.bottom <= Math.min(S.bottom, C.bottom) + 0.5,
      nearBtn: !!conf && P.bottom <= conf.top + 0.5 && conf.top - P.bottom < 24, tight: c.hasAttribute('data-tight'), dupHidden: !dup || dup.getBoundingClientRect().height === 0 }); })()`);
/** 카드의 구르는 칸만 굴려 그 줄을 다 보이게 — `scrollIntoView` 는 대화 칸까지 굴려 단추 줄을 밀어낸다 */
const RW_MAIN_TO = `((m, el) => { const R = el.getBoundingClientRect(), M = m.getBoundingClientRect(); if (R.bottom > M.bottom) m.scrollTop += R.bottom - M.bottom; if (R.top < M.top) m.scrollTop -= M.top - R.top; })`;
/** 단추 줄 밑으로 깔리는 줄이 없는지 — 구르는 칸이 단추 줄 위에서 끝나고 · 범위 칸과 본문 마지막 줄을 굴려 다 보일 수 있다 · 처음엔 맨 위 */
const rwCover = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-rewind-card]'); if (!c) return 'null'; const m = c.querySelector('[data-chat-tile-rewind-main]'); const A = c.querySelector('[data-chat-tile-rewind-actions]').getBoundingClientRect();
    const M = m.getBoundingClientRect(); const atTop = m.scrollTop === 0; const t = c.querySelector('#' + c.getAttribute('aria-labelledby')); const q = c.querySelector('[data-chat-tile-rewind-quote]');
    const oneLine = (el) => !el || el.getBoundingClientRect().height <= (parseFloat(getComputedStyle(el).lineHeight) || 18) * 1.5;
    const reach = (el) => { ${RW_MAIN_TO}(m, el); const R = el.getBoundingClientRect(), M2 = m.getBoundingClientRect(), A2 = c.querySelector('[data-chat-tile-rewind-actions]').getBoundingClientRect();
      return R.height > 0 && R.top >= M2.top - 1 && R.bottom <= M2.bottom + 1 && R.bottom <= A2.top + 1; };
    const scopes = [...c.querySelectorAll('[data-chat-tile-rewind-scope]')].every(reach);
    const rows = [...c.querySelectorAll('[data-chat-tile-rewind-body] .line, [data-chat-tile-rewind-body] .error')].filter((x) => x.getBoundingClientRect().height > 0); const last = rows.length ? reach(rows[rows.length - 1]) : true;
    m.scrollTop = 0;
    return JSON.stringify({ tight: c.hasAttribute('data-tight'), atTop, mainAbove: M.bottom <= A.top + 0.5, oneLine: oneLine(t) && oneLine(q), scopes, last }); })()`);
const COVER_OK = { tight: true, atTop: true, mainAbove: true, oneLine: true, scopes: true, last: true };

gs = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
let RC = gs.chat.chatId;
check("R 기록이 선다(사람 말 셋)", await seedRecord(RC, claudeRec, { ...READY_C, conversationId: RVC }, 3), true);
let r0 = await callCount();

await hoverAt(CT_HEAD);
// S16 기록 사람 줄 — 기준점 있는 줄에만 [되감기] · 호버 전 숨김 · 호버하면 보임 · 에이전트 줄 · 기준점 없는 줄에는 없음
let rbtns = await rwBtns();
check("S16 단추는 기준점 있는 사람 줄 둘에만 · 호버 전 숨김 · 이름 = 기본 범위(파일과 대화)",
  [rbtns.map((b) => b.a), rbtns.every((b) => b.user), rbtns.map((b) => b.op), rbtns[0]?.label], [UA, true, ["0", "0"], "이 메시지 전으로 되감기"]);
await hoverAt(`[...document.querySelectorAll('${L} [data-item="user"]')][1]`);
check("S16 호버 → 그 줄 단추가 보인다 · 복사 단추 곁", [(await rwBtns())[1]?.op, await ev(`!!${rwBtn(UA[1])}.closest('[data-msg-copy="user"]')?.querySelector('.mcopy-btn')`)], ["1", true]);
await shot("r-s16-hover.png");

// S17 누름 → dryRun · 범위 both(Claude 기본) · 카드 loading · [실행] 없음 · 묻는 동안 포커스는 카드 자신(Enter 가 [취소]를 누르지 않게)
await clickAt(rwBtn(UA[1]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(300);
let rc = await rwCalls(r0);
check("S17 chat_tile_rewind 몸 = {chat, epoch, anchor, scope, dryRun} 만 · both · dryRun:true", [rc.map(rwShape), rc[0]?.chat === RC], [[[RW_KEYS, UA[1], "both", true]], true]);
let rcard = await rwCard();
check("S17 카드 loading · 머리 · 인용 첫 줄 · 범위 셋(라디오 · 파일과 대화) · [실행] 없음 · 포커스 카드",
  [rcard.phase, rcard.role, rcard.title, rcard.quote, rcard.lines, rcard.group, rcard.scopes, rcard.confirm, rcard.focus],
  ["loading", "group", "이 메시지 전으로 되감기", "「둘째 메시지 — README 도 고쳐 줘」", ["files.loading"], true, [["both", "true"], ["conversation", "false"], ["files", "false"]], null, "card"]);
check("S17 loading 줄 \"확인하는 중\"", await rwLine("files.loading"), "되돌릴 파일을 확인하는 중…");
await shot("r-s17-loading.png");

// S18 preview{both, 파일 둘, +12 −3} → 목록 둘 · 줄 · 위험 색 [실행] · 포커스는 [실행]으로(Enter 로 확정)
await emit(pv(UA[1], "both", { files: ["src/a.ts", "README.md"], insertions: 12, deletions: 3 }), RC);
await sleep(300);
rcard = await rwCard();
check("S18 both ready — 줄(count · onlyTracked · 대화 지움) · 파일 둘 · [파일과 대화 되감기] 위험 색 · 포커스 [실행]",
  [rcard.phase, rcard.lines, rcard.files, rcard.confirm, rcard.focus, rcard.error], ["ready", ["files.count", "files.onlyTracked", "convo.claude"], ["src/a.ts", "README.md"], { text: "파일과 대화 되감기", disabled: false, danger: true }, "confirm", null]);
check("S18 count 줄에 +12 −3", (await rwLine("files.count"))?.includes("(+12 −3)"), true);
await shot("r-s18-both-ready.png");

// 범위 바꾸기 — [파일만] → 미리 보기 다시 · 50 + N개 더 · 목록은 안에서 구른다
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="files"]')`);
rc = await rwCalls(r0);
rcard = await rwCard();
check("범위 [파일만] → 새 미리 보기(dryRun · files) · 카드 loading · [실행] 걷힘", [rc.slice(1).map(rwShape), rcard.phase, rcard.confirm, rcard.scopes.find(([, c]) => c === "true")?.[0]], [[[RW_KEYS, UA[1], "files", true]], "loading", null, "files"]);
const FIFTY = Array.from({ length: 50 }, (_, i) => `src/mod-${String(i).padStart(2, "0")}/index.ts`);
await emit(pv(UA[1], "files", { files: FIFTY, moreFiles: 7, insertions: 80, deletions: 20 }), RC);
await sleep(300);
rcard = await rwCard();
check("파일만 ready — 줄(count · keepConvo · onlyTracked) · 목록 50 · \"… 7개 더\" · [파일 되돌리기]",
  [rcard.lines, rcard.files.length, rcard.more, rcard.confirm?.text], [["files.count", "files.keepConvo", "files.onlyTracked"], 50, "… 7개 더", "파일 되돌리기"]);
check("파일 목록은 안에서 구른다(여덟 줄 남짓)", await ev(`(() => { const l = document.querySelector('${L} [data-chat-tile-rewind-files]'); return l.scrollHeight > l.clientHeight && l.clientHeight < 200; })()`), true);
await shot("r-more-files.png");
// 같은 범위를 다시 눌러도(미리 보기 있음) 묻지 않는다 · 화살표 키 = 라디오
let rn = (await rwCalls(r0)).length;
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="files"]')`);
check("같은 범위 다시 누름 — 새 미리 보기 없음", (await rwCalls(r0)).length, rn);
await ev(`document.querySelector('${L} [data-chat-tile-rewind-scope="files"]').focus()`);
await press("ArrowLeft");
rc = await rwCalls(r0);
check("라디오 ← → [대화만] · 미리 보기 다시 · 포커스가 따라간다", [rc.slice(rn).map(rwShape), (await rwCard()).focus], [[[RW_KEYS, UA[1], "conversation", true]], "scope:conversation"]);
await emit(pv(UA[1], "conversation"), RC);
await sleep(300);
rcard = await rwCard();
check("대화만 ready — 줄(대화 지움 · 파일 그대로) · [대화 되감기] · 목록 없음", [rcard.lines, rcard.confirm?.text, rcard.files], [["convo.claude", "convo.claudeFilesStay"], "대화 되감기", []]);
await shot("r-convo-only.png");
// 되돌릴 파일 없음 · 파일 기록 없음
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="files"]')`);
await emit(pv(UA[1], "files"), RC);
await sleep(300);
check("파일 0 — 줄(none · keepConvo)", (await rwCard()).lines, ["files.none", "files.keepConvo"]);
await shot("r-nothing-to-restore.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="both"]')`);
await emit(pv(UA[1], "both", { can: false, error: "No file checkpoint found for this message." }), RC);
await sleep(300);
rcard = await rwCard();
check("S20 can:false(체크포인트 없음) — noCheckpoint · [대화만] 안내 · [실행] 없음 · 오류 줄 없음", [rcard.lines, rcard.confirm, rcard.error, rcard.retry], [["files.noCheckpoint", "both.convoOnly"], null, null, null]);
check("S20 문구에 '체크포인트' 없음", await ev(`document.querySelector('${L} [data-chat-tile-rewind-card]').textContent.includes('체크포인트')`), false);
await shot("r-s20-no-checkpoint.png");
check("여기까지 실행(dryRun:false) 0 — [실행]을 누르지 않았다", (await rwCalls(r0)).filter((a) => a.dryRun === false).length, 0);

// S19 both [실행] → dryRun:false · applying(흐림 · 취소 막힘 · Esc 무시 · 단추 막힘) → done files → done conversation
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="conversation"]')`);
await emit(pv(UA[1], "conversation"), RC);
await sleep(200);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="both"]')`);
await emit(pv(UA[1], "both", { files: ["src/a.ts", "README.md"], insertions: 12, deletions: 3 }), RC);
await sleep(300);
rn = (await rwCalls(r0)).length;
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
rc = await rwCalls(r0);
rcard = await rwCard();
check("S19 [실행] → 한 번 · dryRun:false · both · applying · [실행] 흐림 · [취소] 막힘", [rc.slice(rn).map(rwShape), rcard.phase, rcard.confirm?.disabled, rcard.cancelOff], [[[RW_KEYS, UA[1], "both", false]], "applying", true, true]);
check("S19 실행 중 기록 줄 단추 aria-disabled", (await rwBtns()).map((b) => b.dis), ["true", "true"]);
await press("Escape");
check("S19 실행 중 Esc 는 닫지 않는다", (await rwCard())?.phase, "applying");
await shot("r-s19-applying.png");
const trBefore = (await trCalls(0)).length;
await setRecord(claudeRec.slice(0, 2));
await emit(rwDone(UA[1], "files", { skippedLinks: 0 }), RC);
await sleep(200);
check("S19 both — 파일 쪽 done 뒤에도 대화 쪽을 기다린다", (await rwCard())?.phase, "applying");
await emit(rwDone(UA[1], "conversation"), RC);
await waitFor(`!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await waitFor(`document.querySelectorAll('${L} [data-item="user"]').length === 1`, 4000);
await sleep(300);
let trAfter = await trCalls(0);
check("S19 카드 닫힘 · 흔적 both · 기록을 처음부터 다시 읽음(before:null) · 잘린 대화",
  [await rwCard(), await rwTraces(), trAfter.length > trBefore, trAfter.slice(trBefore).some((a) => a.before === null), await ev(`document.querySelectorAll('${L} [data-item="user"]').length`)],
  [null, [["both", "「둘째 메시지 — README 도 고쳐 줘」 전으로 파일과 대화를 되감았습니다", true]], true, true, 1]);
check("S22 빈 입력 칸에 되감은 글 · 보내지 않음 · 포커스 입력 칸", [(await fieldState()).value, (await fieldState()).focus, (await callsOf("chat_tile_send", r0)).length], [U2_TEXT, true, 0]);
await shot("r-s19-trace-prefill.png");
await setField("");

// 파일만 done → 흔적(파일 수 · 연결) · 기록 다시 읽기 없음 · 입력 칸 그대로
await hoverAt(`document.querySelector('${L} [data-item="user"]')`);
await clickAt(rwBtn(UA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
// 범위 고르기는 미리 보기가 온 뒤에만 받는다
await emit(pv(UA[0], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="files"]')`);
await emit(pv(UA[0], "files", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
const trF = (await trCalls(0)).length;
await emit(rwDone(UA[0], "files", { skippedLinks: 2 }), RC);
await waitFor(`!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(900);
check("파일만 done — 흔적 files(파일 1 · 연결 2) · 기록 다시 읽기 없음 · 입력 칸 빈 채",
  [(await rwTraces()).pop(), (await trCalls(0)).length, (await fieldState()).value],
  [["files", "파일 1개를 「첫 메시지 — src/a.ts 를 고쳐 줘」 전으로 되돌렸습니다 · 대화는 그대로입니다 (연결 2개는 되돌리지 못했습니다)", true], trF, ""]);
await shot("r-files-trace.png");

// both 반쪽 실패 — 파일은 되돌림 · 대화 거절 → 카드 남음 · 오류 · [다시 시도] · 흔적 files
await clickAt(rwBtn(UA[0]));
await emit(pv(UA[0], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
const tracesN = (await rwTraces()).length;
await emit(rwDone(UA[0], "files", { skippedLinks: 0 }), RC);
await emit(rwFailed(UA[0], "conversation", "stale_target"), RC);
await sleep(300);
rcard = await rwCard();
check("반쪽 실패 — 카드 ready · \"파일은 되돌렸지만 …\" · [실행] 없음 · [다시 시도] · 흔적 files 하나 더",
  [rcard?.phase, rcard?.error, rcard?.confirm, rcard?.retry, (await rwTraces()).length - tracesN, (await rwTraces()).pop()?.[0]],
  ["ready", "파일은 되돌렸지만 대화는 되감지 못했습니다 — CLI가 되감기를 거절했습니다 (CLI: stale_target)", null, "on", 1, "files"]);
await shot("r-partial-failure.png");
rn = (await rwCalls(r0)).length;
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-retry]')`);
check("[다시 시도] → 같은 범위 미리 보기", (await rwCalls(r0)).slice(rn).map(rwShape), [[RW_KEYS, UA[0], "both", true]]);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
check("[취소] → 카드 닫힘 · 포커스 입력 칸", [await rwCard(), (await fieldState()).focus], [null, true]);

// 글이 있는 입력 칸은 건드리지 않는다
await setField("내가 친 글");
await clickAt(rwBtn(UA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[0], "both", { files: [], insertions: 0, deletions: 0 }), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="conversation"]')`);
await emit(pv(UA[0], "conversation"), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
let trN = (await trCalls(0)).length;
await setRecord(claudeRec.slice(0, 2));
await emit(rwDone(UA[0], "conversation"), RC);
await waitFor(`!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(600);
check("S22 글이 있던 칸은 그대로 · 기록 다시 읽음 · 보내기 없음", [(await fieldState()).value, (await trCalls(0)).length > trN, (await callsOf("chat_tile_send", r0)).length], ["내가 친 글", true, 0]);

// S23 다른 창의 대화 되감기(이 창은 묻지 않음) → 흔적 convoOther · 기록 다시 · 입력 칸 그대로
trN = (await trCalls(0)).length;
await emit(rwDone(UA[0], "conversation"), RC);
await sleep(700);
check("S23 다른 창 done{conversation} → 흔적 convoOther · 기록 다시 · 칸 그대로 · 카드 없음",
  [(await rwTraces()).pop(), (await trCalls(0)).length > trN, (await fieldState()).value, await rwCard()],
  [["conversation", "다른 창에서 대화를 되감았습니다 · 파일은 그대로입니다", true], true, "내가 친 글", null]);
await setField("");
await setRecord(claudeRec);
await emit({ t: "turnStarted", turn: "r1" }, RC);
await emit({ t: "turnEnded", turn: "r1", outcome: "ok", message: null }, RC);
await waitFor(`document.querySelectorAll('${L} [data-item="user"]').length === 3`, 6000);

// S25 카드가 열린 채 턴이 서면 — 오류 줄 · [실행] 없음 · [다시 시도] 막힘 / S24 턴 중 단추 aria-disabled · 누름 무시
await clickAt(rwBtn(UA[1]));
await emit(pv(UA[1], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), RC);
await sleep(300);
await emit({ t: "turnStarted", turn: "r2" }, RC);
await sleep(300);
rcard = await rwCard();
check("S25 turnStarted → 오류 줄(턴) · [실행] 없음 · [다시 시도] 막힘", [rcard?.error, rcard?.confirm, rcard?.retry], ["턴이 끝난 뒤 다시 해 보세요", null, "off"]);
await shot("r-s25-turn-started.png");
rn = (await rwCalls(r0)).length;
rbtns = await rwBtns();
await clickAt(rwBtn(UA[0]));
check("S24 턴 중 — 단추 aria-disabled · title 안내 · 누름 → invoke 없음",
  [rbtns.map((b) => b.dis), await ev(`${rwBtn(UA[0])}.title`), (await rwCalls(r0)).length - rn], [["true", "true"], "턴이 끝난 뒤 되감을 수 있습니다", 0]);
await emit({ t: "turnEnded", turn: "r2", outcome: "ok", message: null }, RC);
await sleep(600);
check("턴 뒤 [다시 시도] 켜짐", (await rwCard())?.retry, "on");
// S28 Esc(카드에 포커스) → 닫힘 · invoke 없음 · 입력 칸으로
await ev(`document.querySelector('${L} [data-chat-tile-rewind-cancel]').focus()`);
rn = (await rwCalls(r0)).length;
await press("Escape");
check("S28 Esc → 카드 닫힘 · 서버에 보내지 않음 · 포커스 입력 칸", [await rwCard(), (await rwCalls(r0)).length - rn, (await fieldState()).focus], [null, 0, true]);

// op 거절 — [nothing-to-rewind] 문구 · [다시 시도]
await ev(`(window.__ctRewindFail = '[nothing-to-rewind] no turn has finished in this conversation yet', 1)`);
await clickAt(rwBtn(UA[1]));
await sleep(400);
rcard = await rwCard();
check("미리 보기 op 거절 → 카드 남음 · 이유 문구 · [다시 시도] · [실행] 없음", [rcard?.phase, rcard?.error, rcard?.retry, rcard?.confirm], ["ready", "아직 끝난 턴이 없어 되감을 것이 없습니다", "on", null]);
await shot("r-op-refused.png");
await ev(`(window.__ctRewindFail = null, 1)`);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-retry]')`);
await emit(pv(UA[1], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), RC);
await sleep(300);
check("[다시 시도] 뒤 미리 보기 → [실행] · 사라진 [다시 시도]의 포커스는 [취소]를 거쳐 [실행]으로", [(await rwCard())?.confirm?.text, (await rwCard())?.focus], ["파일과 대화 되감기", "confirm"]);

// 한 번에 하나 — 카드가 열린 채 모드 칩 → 카드 거둠 · 모드 메뉴
await clickAt(`document.querySelector('${L} [data-chat-tile-mode-chip]')`);
check("한 번에 하나 — 모드 메뉴가 열리면 카드는 닫힌다", [await waitFor(`!!document.querySelector('[data-chat-tile-mode-menu]')`, 2000), await rwCard()], [true, null]);
await press("Escape");

// S26 `/rewind` Enter → 보내지 않음 · 고르기 메뉴(최신 위 · 기준점 줄만) · ↓ Enter → 카드 · `/checkpoint` 도 · 줄 누름
rn = (await rwCalls(r0)).length;
await setField("/rewind");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
let pk = await rwPicker();
check("S26 /rewind → chat_tile_send 없음 · 칸 비움 · 메뉴 = 최신 위 · 기준점 줄만 · 첫 줄 고름 · 포커스 메뉴 · 입력 칸 위",
  [(await callsOf("chat_tile_send", r0)).length, (await fieldState()).value, pk?.rows, pk?.sel, pk?.focus, pk?.above, pk?.inside, pk?.quotes?.[0]],
  [0, "", [UA[1], UA[0]], UA[1], true, true, true, "둘째 메시지 — README 도 고쳐 줘"]);
await shot("r-s26-picker.png");
await press("ArrowDown");
check("S26 ↓ → 둘째 줄", (await rwPicker())?.sel, UA[0]);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
check("S26 Enter → 메뉴 닫힘 · 그 줄 카드(dryRun)", [await rwPicker(), (await rwCalls(r0)).slice(rn).map(rwShape), (await rwCard())?.quote], [null, [[RW_KEYS, UA[0], "both", true]], "「첫 메시지 — src/a.ts 를 고쳐 줘」"]);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await setField("/checkpoint");
await sleep(200);
await press("Enter");
check("S26 /checkpoint 도 고르기 메뉴", await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000), true);
rn = (await rwCalls(r0)).length;
await clickAt(`document.querySelector('[data-chat-tile-rewind-picker] [data-chat-tile-rewind-pick="${UA[1]}"]')`);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
check("S26 줄 누름(runOnMenu) → 카드 · 예외 없음", [(await rwCalls(r0)).slice(rn).map((a) => a.anchor), errors.slice()], [[UA[1]], []]);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await setField("/rewind");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
await press("Escape");
check("S26 메뉴 Esc → 닫힘 · 입력 칸으로 · invoke 없음", [await rwPicker(), (await fieldState()).focus], [null, true]);
await setField("/rewind");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
await clickAt(`document.querySelector('${L} [data-chat-tile-mode-chip]')`);
check("한 번에 하나 — 모드 칩 누름 → 고르기 메뉴 닫힘", [await rwPicker(), await waitFor(`!!document.querySelector('[data-chat-tile-mode-menu]')`, 2000)], [null, true]);
await press("Escape");
await setRecord([]);
await setField("/rewind");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
check("S26 되감을 말이 없으면 안내 줄", (await rwPicker())?.empty, "되감을 수 있는 메시지가 없습니다");
await shot("r-s26-picker-empty.png");
await press("Escape");
await setRecord(claudeRec);

// 작은 타일(560×400) — 카드는 대화 칸 높이까지 · 단추 줄 보임 · 목록만 안에서 구른다 · 입력 칸 보임
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await hoverAt(rwBtn(UA[1]));
await clickAt(rwBtn(UA[1]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(300);
check("작은 타일 loading — 단추 줄 밑에 깔린 줄 없음 · 범위 칸 · 마지막 줄 닿음 · 머리 한 줄", await rwCover(), COVER_OK);
await shot("r-small-tile-loading.png");
await emit(pv(UA[1], "both", { files: FIFTY, moreFiles: 3, insertions: 80, deletions: 20 }), RC);
await sleep(600);
check("작은 타일 ready(both) — 단추 줄 밑에 깔린 줄 없음 · 범위 칸 · 마지막 줄 닿음 · 맨 위에서 시작", await rwCover(), COVER_OK);
const smallFit = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-rewind-card]'); const s = document.querySelector('${L} [data-viewer-body]'); const a = c.querySelector('[data-chat-tile-rewind-actions]'); const w = document.querySelector('${L} [data-flip-composer] .wrap');
  const C = c.getBoundingClientRect(), S = s.getBoundingClientRect(), A = a.getBoundingClientRect(), W2 = w.getBoundingClientRect();
  return JSON.stringify({ body: c.querySelector('[data-chat-tile-rewind-body]').getBoundingClientRect().height > 40, fits: C.height <= Math.max(S.height, 140) + 0.5, actions: A.top >= S.top - 0.5 && A.bottom <= S.bottom + 0.5, composer: W2.bottom <= innerHeight + 0.5 && W2.top >= S.bottom - 0.5, noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("작은 타일 — 카드가 대화 칸 안 · 본문이 접히지 않음(카드가 구름 · 높이 하한 140 은 권한 카드와 같다) · 단추 줄 보임 · 입력 칸 보임 · 가로 넘침 없음", smallFit, { body: true, fits: true, actions: true, composer: true, noX: true });
await shot("r-small-tile.png");
const ONLY_TRACKED = "Claude의 편집 도구가 건드린 파일을 그때 내용으로 되돌립니다 — 그 뒤 누가 고쳤든 사라집니다";
check("작은 타일 both — [실행] 곁에 파일 경고(되돌릴 수 없는 쪽) · 구르지 않고 보임 · 본문의 같은 줄은 숨김",
  await rwPin(), { key: "files.onlyTracked", text: ONLY_TRACKED, shown: true, nearBtn: true, tight: true, dupHidden: true });
await ev(`(() => { const m = document.querySelector('${L} [data-chat-tile-rewind-main]'); m.scrollTop = 120; return 1; })()`);
await sleep(200);
check("작은 타일 — 본문을 굴려도 경고는 단추 곁에 남는다", (await rwPin())?.shown, true);
await shot("r-small-tile-scrolled.png");
// 범위 칸은 굴려서 실제로 누를 수 있다(단추 줄에 가리지 않는다)
await ev(`(${RW_MAIN_TO}(document.querySelector('${L} [data-chat-tile-rewind-main]'), document.querySelector('${L} [data-chat-tile-rewind-scope="conversation"]')), 1)`);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="conversation"]')`);
check("작은 타일 — 범위 칸 누름이 닿는다(conversation 미리 보기)", (await rwCalls(r0)).pop()?.scope, "conversation");
await emit(pv(UA[1], "conversation"), RC);
await sleep(400);
check("작은 타일 대화만 — 경고는 \"Claude는 그 부분을 잊습니다\"", [(await rwPin())?.key, (await rwPin())?.shown], ["convo.claude", true]);
// 사람이 굴린 자리는 범위를 바꿔도 그대로다 — 여기서는 맨 위를 보지 않는다
check("작은 타일 대화만 — 단추 줄 밑에 깔린 줄 없음", { ...(await rwCover()), atTop: true }, COVER_OK);
await shot("p-small-claude-convo-pin.png");
// 다시 할 수 없는 실패 — [실행]이 사라지면 포커스는 [취소]
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
await emit(rwFailed(UA[1], "conversation", "before_compact"), RC);
await sleep(400);
rcard = await rwCard();
check("작은 타일 before_compact — [취소]만 · 포커스 [취소] · 단추 줄 밑에 깔린 줄 없음",
  [rcard?.error, rcard?.confirm, rcard?.retry, rcard?.focus, await rwCover()], ["압축 전 메시지로는 되감을 수 없습니다", null, null, "cancel", COVER_OK]);
await shot("p-small-before-compact.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);

// 다시 해도 같은 실패 — 압축 전 기준점(서버가 읽은 낱말) · 없는 기준점 → [다시 시도] 없음 · 일반 실패에는 CLI 낱말
await hoverAt(rwBtn(UA[0]));
await clickAt(rwBtn(UA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[0], "both", { files: [], insertions: 0, deletions: 0 }), RC);
await sleep(300);
check("큰 타일 — 단추 곁 경고는 숨김(본문에 있다)", await ev(`document.querySelector('${L} [data-chat-tile-rewind-pin]')?.getBoundingClientRect().height ?? 0`), 0);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="conversation"]')`);
await emit(pv(UA[0], "conversation"), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
await emit(rwFailed(UA[0], "conversation", "before_compact"), RC);
await sleep(300);
rcard = await rwCard();
check("before_compact → \"압축 전 메시지로는 되감을 수 없습니다\" · [다시 시도] 없음 · [실행] 없음 · [취소] · 포커스 [취소]",
  [rcard?.error, rcard?.retry, rcard?.confirm, rcard?.cancelOff, rcard?.focus], ["압축 전 메시지로는 되감을 수 없습니다", null, null, false, "cancel"]);
await shot("p-before-compact.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await hoverAt(rwBtn(UA[0]));
await clickAt(rwBtn(UA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[0], "both", { files: [], insertions: 0, deletions: 0 }), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-scope="conversation"]')`);
await emit(pv(UA[0], "conversation"), RC);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
await emit(rwFailed(UA[0], "conversation", "target_not_found"), RC);
await sleep(300);
rcard = await rwCard();
check("target_not_found → 일반 실패 + CLI 낱말 · [다시 시도] 없음 · 포커스 [취소]", [rcard?.error, rcard?.retry, rcard?.focus], ["CLI가 되감기를 거절했습니다 (CLI: target_not_found)", null, "cancel"]);
await shot("p-not-retryable.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);

// 그림만 보낸 메시지 — 고르기 메뉴 · 카드 인용이 비지 않는다
const IMG_A = "30b5bc5c-33b6-47d1-802c-c06d0d28a933";
await setRecord([...claudeRec, rec("user", null, RT0 - 3000, { anchor: IMG_A, images: 1 }), rec("assistant", "그림을 봤습니다.", RT0 - 2000)]);
await setField("/rewind");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
pk = await rwPicker();
check("그림만 보낸 메시지 — 고르기 메뉴 줄 인용 = \"그림만 보낸 메시지\"", [pk?.rows?.[0], pk?.quotes?.[0]], [IMG_A, "그림만 보낸 메시지"]);
await shot("p-picker-image-only.png");
await clickAt(`document.querySelector('[data-chat-tile-rewind-picker] [data-chat-tile-rewind-pick="${IMG_A}"]')`);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
check("그림만 보낸 메시지 — 카드 인용", (await rwCard())?.quote, "「그림만 보낸 메시지」");
await shot("p-card-image-only.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await setRecord(claudeRec);
await closeCT(gs);

// S21 · S22 Codex — 대화만 · 범위 고르기 없음 · 턴 수 · 기록 기준 바뀐 파일 · "Codex는 파일을 되돌리지 않습니다" · done → 다시 읽기 · 빈 칸에 글
gs = await openCT("codex", { cli: "codex", permMode: null, cliMode: { mode: "readOnly", choices: CODEX_PERMS } });
let RX = gs.chat.chatId;
check("S21 Codex 기록이 선다", await seedRecord(RX, codexRec, { t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: RVC }, 2), true);
r0 = await callCount();
check("S21 Codex 단추 이름 = 대화 되감기", (await rwBtns()).map((b) => [b.a, b.label]), [[TA[0], "이 메시지 전으로 대화 되감기"], [TA[1], "이 메시지 전으로 대화 되감기"]]);
await hoverAt(`[...document.querySelectorAll('${L} [data-item="user"]')][1]`);
await clickAt(rwBtn(TA[1]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(200);
rcard = await rwCard();
check("S21 Codex → dryRun · conversation · 카드 loading · 범위 고르기 없음 · 머리 대화 되감기",
  [(await rwCalls(r0)).map(rwShape), rcard.phase, rcard.group, rcard.title, rcard.lines], [[[RW_KEYS, TA[1], "conversation", true]], "loading", false, "대화 되감기", ["convo.loading"]]);
await emit(pv(TA[1], "conversation", { turns: 2 }), RX);
await sleep(300);
rcard = await rwCard();
check("S21 Codex ready — count · forget · filesStay · filesHint + 목록(기록 기준) · codexFiles · [대화 되감기]",
  [rcard.lines, rcard.files, rcard.confirm?.text, rcard.confirm?.danger], [["convo.count", "convo.forget", "convo.filesStay", "convo.filesHint", "convo.codexFiles"], ["README.md"], "대화 되감기", true]);
check("S21 Codex 문구 — 턴 수 · git 안내(터미널 모양 약속 없음)", [await rwLine("convo.count"), await rwLine("convo.codexFiles"), await ev(`document.querySelector('${L} [data-chat-tile-rewind-card]').textContent.includes('터미널 모양')`)],
  ["이 메시지부터 턴 2개가 대화에서 빠집니다", "Codex는 파일을 되돌리지 않습니다 — 필요하면 git으로 되돌리세요", false]);
await shot("r-s21-codex-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
check("S22 Codex [실행] → dryRun:false", (await rwCalls(r0)).filter((a) => a.dryRun === false).map(rwShape), [[RW_KEYS, TA[1], "conversation", false]]);
trN = (await trCalls(0)).length;
await setRecord(codexRec.slice(0, 2));
await emit(rwDone(TA[1], "conversation", { turns: 2 }), RX);
await waitFor(`document.querySelectorAll('${L} [data-item="user"]').length === 1`, 4000);
await sleep(300);
check("S22 Codex done — 카드 닫힘 · 흔적 convo · 처음부터 다시(before:null) · 빈 칸에 글 · 보내기 없음",
  [await rwCard(), (await rwTraces()).pop(), (await trCalls(0)).slice(trN).some((a) => a.before === null), (await fieldState()).value, (await callsOf("chat_tile_send", r0)).length],
  [null, ["conversation", "「둘째 턴 — README 를 고쳐 줘」 전으로 대화를 되감았습니다 · 파일은 그대로입니다", true], true, "둘째 턴 — README 를 고쳐 줘", 0]);
await shot("r-s22-codex-after.png");
await setField("");

// 작은 Codex 타일(창 560×400 — 타일은 실측의 519×329 남짓) — [대화 되감기]가 보이면 "Codex는 빠진 내용을 잊습니다" 도 보인다
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await hoverAt(rwBtn(TA[0]));
await clickAt(rwBtn(TA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(300);
check("작은 Codex 카드 loading — 단추 줄 밑에 깔린 줄 없음", await rwCover(), COVER_OK);
await emit(pv(TA[0], "conversation", { turns: 1 }), RX);
await sleep(600);
check("작은 Codex 카드 ready — 단추 줄 밑에 깔린 줄 없음 · 마지막 줄 닿음", await rwCover(), COVER_OK);
check("작은 Codex 카드 — 단추 곁에 forget 경고 · 보임",
  await rwPin(), { key: "convo.forget", text: "Codex는 빠진 내용을 잊습니다 — 되감은 뒤에는 다시 불러올 수 없습니다", shown: true, nearBtn: true, tight: true, dupHidden: true });
await shot("p-small-codex-pin.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
await emit(rwFailed(TA[0], "conversation", "target_not_found"), RX);
await sleep(400);
rcard = await rwCard();
check("작은 Codex 카드 실패 — [실행] 없음 · 포커스 [취소] · 단추 줄 밑에 깔린 줄 없음", [rcard?.confirm, rcard?.focus, await rwCover()], [null, "cancel", COVER_OK]);
await shot("p-small-codex-failed.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await hoverAt(rwBtn(TA[0]));
await clickAt(rwBtn(TA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(TA[0], "conversation", { turns: 1 }), RX);
await sleep(400);
await send("Emulation.setDeviceMetricsOverride", { width: 255, height: 420, deviceScaleFactor: 1, mobile: false });
await sleep(600);
check("아주 좁은 Codex 카드(255) — 경고 보임 · 가로 넘침 없음", [(await rwPin())?.shown, await ev(`document.documentElement.scrollWidth <= innerWidth + 1`)], [true, true]);
await shot("p-tiny-codex-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await sleep(300);
await shot("p-tiny-codex-no-card.png");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);

// 빈 대화로 되감음 — 기록 줄이 없어도 흔적은 보인다(빈 안내 대신)
await hoverAt(rwBtn(TA[0]));
await clickAt(rwBtn(TA[0]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(TA[0], "conversation", { turns: 1 }), RX);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
await setRecord([]);
await emit(rwDone(TA[0], "conversation", { turns: 1 }), RX);
await waitFor(`document.querySelectorAll('${L} [data-item="user"]').length === 0`, 4000);
await sleep(500);
check("빈 대화 — 흔적 줄이 보인다 · 빈 안내 없음",
  [(await rwTraces()).pop(), await ev(`!!document.querySelector('${L} [data-viewer-empty]')`)],
  [["conversation", "「첫 턴 — 계획을 세워 줘」 전으로 대화를 되감았습니다 · 파일은 그대로입니다", true], false]);
await shot("p-empty-convo-trace.png");
await setField("");

// 압축 끝 줄은 다음 턴 뒤에도 남는다(이 창이 본 것만 · 메모리뿐)
await setRecord(codexRec.slice(0, 2));
await emit({ t: "turnStarted", turn: "c1" }, RX);
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, RX);
await emit({ t: "compaction", phase: "done", trigger: "manual", preTokens: 36241, postTokens: 8335 }, RX);
await emit({ t: "turnEnded", turn: "c1", outcome: "ok", message: null }, RX);
await sleep(400);
await emit({ t: "turnStarted", turn: "c2" }, RX);
await emit({ t: "contextUsage", used: 9100, window: 200000, source: "turn" }, RX);
await emit({ t: "turnEnded", turn: "c2", outcome: "ok", message: null }, RX);
await sleep(900);
check("다음 턴 뒤 — 꼬리 알림은 걷혀도 압축 줄 하나가 기록 쪽에 남고 · 그 턴에 잰 크기가 \"뒤\" 로 붙는다",
  await evj(`JSON.stringify({ trace: [...document.querySelectorAll('${L} [data-chat-tile-compact-trace]')].map((e) => [e.textContent.trim(), !!e.closest('[data-item="note"]')]), tail: document.querySelectorAll('${L} [data-chat-tile-notice="compacted"]').length })`),
  { trace: [["컨텍스트 압축됨 · 36.2k → 9.1k 토큰", true]], tail: 0 });
check("기록 쪽 압축 줄도 압축 아이콘(compress)", await ev(`(document.querySelector('${L} [data-chat-tile-compact-trace] svg path')?.getAttribute('d') ?? '').startsWith('M5 14q-.425')`), true);
await shot("p-compact-kept.png");
// 긴 대화 — 최신 쪽만 받은 동안 그보다 앞선 압축 줄은 맨 위에 쌓이지 않고, 앞쪽을 받으면 제자리에 선다
{
  const now = await ev("Date.now()");
  const line = (text, at) => ({ role: "assistant", text, truncated: false, images: 0, tool: null, at });
  const setPage = (items, cursor) => ev(`(window.__transcript = ${JSON.stringify({ items, cursor })}, 1)`);
  const kinds = () => evj(`JSON.stringify([...document.querySelectorAll('${L} [data-viewer-items] > li')].map((e) => e.querySelector('[data-chat-tile-compact-trace]') ? '|' : e.textContent.trim().slice(0, 3)).filter((x) => ['|', '앞 글', '뒤 글', '새 글'].includes(x)))`);
  await setPage([line("새 글 하나", now + 1000), line("새 글 둘", now + 2000)], 5);
  await emit({ t: "turnStarted", turn: "c3" }, RX);
  await emit({ t: "turnEnded", turn: "c3", outcome: "ok", message: null }, RX);
  await waitFor(`!!document.querySelector('${L} [data-viewer-older]')`, 4000);
  await sleep(300);
  check("최신 쪽만 받은 대화 — 받지 않은 앞쪽의 압축 줄을 맨 위에 쌓지 않는다", await kinds(), ["새 글", "새 글"]);
  await shot("p-compact-older.png");
  await setPage([line("앞 글", now - 3600_000), line("뒤 글", now - 1)], null);
  await clickAt(`document.querySelector('${L} [data-viewer-older]')`);
  await waitFor(`!document.querySelector('${L} [data-viewer-older]')`, 4000);
  await sleep(300);
  const all = await kinds();
  check("앞쪽을 받으면 압축 줄이 앞 글 뒤에 하나 선다", [all.filter((x) => x === "|").length, all[0], all.slice(-2)], [1, "앞 글", ["새 글", "새 글"]]);
}
// S27 Codex /undo 는 이제 그 CLI 의 명령이 아니다(13-2) — 터미널 전용 줄 없음 · 글로 간다
await setField("/undo");
await sleep(200);
gm = await slashMenu();
check("S27 Codex /undo — 메뉴에 undo 줄 없음 · 터미널 안내 없음(글로 간다)", [gm?.rows?.includes("undo") ?? false, gm?.empty, await slashNoteOf()], [false, true, null]);
await setField("");
await closeCT(gs);
await ev(`(window.__ctSnap = null, 1)`);
check("R 메인 PC 예외 0", errors.slice(), []);

// S14 원격 창 — 메뉴 · 압축 동작(ALLOW) · 그 자리 새 채팅 줄도 있다(replaceChat 거울 요청)
setLabel("remote-h-1");
setSubGen(1);
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__ctSnap = ${JSON.stringify({ cliMode: CMODE, commands: CLAUDE_CMDS, context: { used: 880000, window: 1000000, source: "turn" } })}, 1)`);
await gMirror(G_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-context]')`, 8000);
await emit(READY_C, CHAT);
await sleep(400);
await typeIn("/");
gm = await slashMenu();
check("S14 원격 — 메뉴 열림 · clear(그 자리 새 채팅) 줄 있음", [gm !== null, gm?.rows?.includes("clear"), gm?.rows?.includes("model")], [true, true, true]);
await shot("g-s14-remote-menu.png");
await press("Escape");
await setField("/clear");
g0 = await callCount();
await press("Enter");
check("S14 원격 — 쳐서 보낸 /clear 는 chat_tile_send 로 보내지 않는다", (await callsOf("chat_tile_send", g0)).length, 0);
await setField("");
await openPop();
await clickAt(`document.querySelector('[data-chat-tile-context-popover] [data-chat-tile-compact]')`);
gcomp = await callsOf("chat_tile_compact", g0);
check("S14 원격 — 팝오버 [지금 압축] → chat_tile_compact", gcomp.map((a) => [a.chat, a.instructions]), [[CHAT, null]]);
await emit({ t: "turnStarted", turn: null }, CHAT);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, CHAT);
await sleep(500);
check("S14 원격 예외 0", errors.slice(), []);

// S29 원격 창 — 단추 · 카드 · 실행 동작(ALLOW) · 명세는 쓰지 않는다
const specR = await chatSpec();
check("S29 원격 — 기록이 선다", await seedRecord(CHAT, claudeRec, READY_C, 3), true);
r0 = await callCount();
await clickAt(rwBtn(UA[1]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[1], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), CHAT);
await sleep(300);
await shot("r-s29-remote-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-confirm]')`);
await emit(rwDone(UA[1], "files", { skippedLinks: 0 }), CHAT);
await emit(rwDone(UA[1], "conversation"), CHAT);
await waitFor(`!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(300);
check("S29 원격 — 미리 보기 → 실행 → 흔적 · 명세 그대로",
  [(await rwCalls(r0)).map((a) => [a.anchor, a.scope, a.dryRun]), (await rwTraces()).pop()?.[0], JSON.stringify(await chatSpec()) === JSON.stringify(specR)],
  [[[UA[1], "both", true], [UA[1], "both", false]], "both", true]);
await setField("");
check("S29 원격 예외 0", errors.slice(), []);
// S15 폰 폭 400 — 메뉴 · 풍선 화면 안 · 미터 short · 예외 0
await bootPage({ remote: true, width: 400, height: 844, mobile: true });
errors.length = 0;
await ev(`(window.__ctSnap = ${JSON.stringify({ cliMode: CMODE, commands: CLAUDE_CMDS, context: { used: 880000, window: 1000000, source: "turn" } })}, 1)`);
await gMirror(G_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-context]')`, 8000);
await emit(READY_C, CHAT);
await sleep(500);
check("S15 폰 — 미터 short(88%) · 인라인 [압축] 없음(풍선에서만) · 입력 칸 상자 안", await meter().then((m) => [m?.text, m?.inline, m?.inBox]), ["88%", null, true]);
await shot("g-s15-phone-meter.png");
await typeIn("/");
check("S15 폰 — 메뉴가 입력 칸 위 · 화면 안 · 가로 넘침 없음", await slashPlace(), { above: true, inside: true, scroll: true });
check("S15 폰 — 줄 높이가 누르기 좋게(≥ 44px)", await ev(`Math.min(...[...document.querySelectorAll('[data-chat-tile-slash-menu] [role="option"]')].slice(0, 5).map((r) => r.getBoundingClientRect().height)) >= 44`), true);
await shot("g-s15-phone-menu.png");
await typeIn("comp");
await clickAt(`document.querySelector('[data-chat-tile-slash-menu] [data-chat-tile-slash="compact"]')`);
check("S15 폰 — 줄을 누르면 넣기(\"/compact \")", (await fieldState()).value, "/compact ");
await setField("");
await openPop();
check("S15 폰 — 풍선 화면 안", (await popOf())?.inside, true);
await shot("g-s15-phone-popover.png");
await press("Escape");
await ev(`(window.__ctSnap = null, 1)`);
check("S15 폰 예외 0", errors.slice(), []);

// S30 폰 폭 400 — 단추는 늘 보임 · 카드 · 고르기 메뉴가 화면 안 · 누르기 좋은 크기 · 파일 목록 다섯 줄 높이 · 예외 0
check("S30 폰 — 기록이 선다", await seedRecord(CHAT, claudeRec, READY_C, 3), true);
check("S30 폰 — [되감기] 단추가 호버 없이 보인다", (await rwBtns()).map((b) => b.op), ["1", "1"]);
await clickAt(rwBtn(UA[1]));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[1], "both", { files: FIFTY.slice(0, 20), insertions: 40, deletions: 9 }), CHAT);
await sleep(500);
const phoneRw = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-rewind-card]'); const C = c.getBoundingClientRect(); const l = c.querySelector('[data-chat-tile-rewind-files]');
  const lh = parseFloat(getComputedStyle(l).lineHeight) || 18; const btns = [...c.querySelectorAll('[data-chat-tile-rewind-actions] button')].map((b) => b.getBoundingClientRect().height);
  const sc = [...c.querySelectorAll('[data-chat-tile-rewind-scope]')].map((b) => b.getBoundingClientRect());
  return JSON.stringify({ inside: C.left >= -0.5 && C.right <= innerWidth + 0.5 && C.top >= -0.5 && C.bottom <= innerHeight + 0.5, list5: l.clientHeight <= 5 * lh + 16, scrolls: l.scrollHeight > l.clientHeight,
    btns: btns.every((h) => h >= 40), scopes: sc.every((r) => r.height >= 36 && r.right <= C.right + 0.5), noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("S30 폰 — 카드 화면 안 · 목록 다섯 줄 · 안에서 구름 · 단추 ≥ 40 · 범위 칸 ≥ 36 · 가로 넘침 없음", phoneRw, { inside: true, list5: true, scrolls: true, btns: true, scopes: true, noX: true });
const phoneCover = await rwCover();
check("S30 폰 — 단추 줄 밑에 깔린 줄 없음 · 범위 칸 · 마지막 줄 닿음", phoneCover && { ...phoneCover, tight: true, oneLine: true }, COVER_OK);
await shot("r-s30-phone-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-rewind-cancel]')`);
await setField("/rewind");
await sleep(250);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
pk = await rwPicker();
check("S30 폰 — 고르기 메뉴 화면 안 · 입력 칸 위 · 줄 ≥ 44px", [pk?.inside, pk?.above, (pk?.minH ?? 0) >= 44, pk?.rows], [true, true, true, [UA[1], UA[0]]]);
await shot("r-s30-phone-picker.png");
await press("Escape");
await setField("");
check("S30 폰 예외 0", errors.slice(), []);

done();
