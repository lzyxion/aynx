// 헤드리스 검증 — **채팅 모양 AI 타일 · Esc**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// E(Esc): 열린 것 닫기 → 턴 정지(글 유지 · 카드 결정 op 없음) · 쉬는 중 한 번 = 글 지우기 · 빈 칸 두 번 = 되감기 고르기 → ↑↓ Enter → 카드 →
// 미리 보기 뒤 [실행] 포커스 · Enter = 실행 · Esc 닫기 · 느린 두 번 · IME 조합은 무시 · 전역 팔레트 먼저 · Codex · 원격 창 · [중지] 말풍선 (Esc).
// E13: Ctrl+F 타일 안 찾기(띠가 열린 Esc 는 띠만 닫음) · 코드 블록 [복사] [터미널에 넣기] · 본문 우클릭 타일 메뉴 · AI 에게 묻기 → 입력 칸 채우기(보내기 op 없음).
//
//   node scripts/dev/run-harness.mjs chat-tile-esc-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, mouse, clickAt, check, importApp, CHAT, bootPage, callsOf, callCount, emit, L, STOP,
  openModeMenu, cardUp, resolve, setRecord, press, FIELD, setField, typeIn, fieldState, openCT, closeCT, CMODE, CLAUDE_CMDS, READY_C, UA, TA,
  claudeRec, codexRec, RVC, pv, rwDone, rwCalls, rwCard, rwTraces, rwPicker, seedRecord, RW_KEYS, rwShape, CXMODE, gMirror, G_PANE, setLabel,
  setSubGen, done, rightClickAt, chatSpec
} from "./chat-tile-kit.mjs";

// ═══ E. 채팅 타일 Esc ═══════════════════
setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const EVK = { keyDown: "keyDown", keyUp: "keyUp" };
/** 쉼 없이 Esc 하나(press 는 220ms 쉰다) */
const escNow = async () => {
  await send("Input.dispatchKeyEvent", { type: EVK.keyDown, code: "Escape", key: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await send("Input.dispatchKeyEvent", { type: EVK.keyUp, code: "Escape", key: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
};
/** 글자 사건까지 싣는 Enter — 포커스 단추는 이것으로만 눌린다(실제 자판과 같다 · `press` 는 keyDown 뿐) */
const enterReal = async () => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", code: "Enter", key: "Enter", text: "\r", unmodifiedText: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", code: "Enter", key: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await sleep(250);
};
const escTwice = async (gap = 60) => {
  await escNow();
  await sleep(gap);
  await escNow();
  await sleep(450);
};
const interrupts = (from) => callsOf("chat_tile_interrupt", from);
const pickerUp = () => ev(`!!document.querySelector('[data-chat-tile-rewind-picker]')`);
/** 합성 키 사건 — IME 조합 흉내(CDP 로는 isComposing 을 못 싣는다) · 같은 JS 차례에 이어서 */
const synthEsc = (opts) =>
  ev(`(() => { const el = ${FIELD}; el.focus(); for (const o of ${JSON.stringify(opts)}) { if (o.compEnd) el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '한' }));
    else el.dispatchEvent(new KeyboardEvent('keydown', { key: o.key ?? 'Escape', code: 'Escape', keyCode: o.keyCode ?? 27, isComposing: !!o.composing, bubbles: true, cancelable: true })); } return 1; })()`);

let es = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
let EC = es.chat.chatId;
check("E 기록이 선다(사람 말 셋)", await seedRecord(EC, claudeRec, { ...READY_C, conversationId: RVC }, 3), true);
await setField("");
let e0 = await callCount();

// E1 쉬는 중 · 빈 칸 — Esc 한 번은 아무 일 없음 · 두 번 = 되감기 고르기(포커스 목록 · 최신 위)
await escNow();
await sleep(650);
check("E1 Esc 한 번 → 고르기 없음 · op 없음", [await pickerUp(), (await rwCalls(e0)).length, (await interrupts(e0)).length], [false, 0, 0]);
await ev(`${FIELD}.focus()`);
await escTwice();
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
let epk = await rwPicker();
check("E1 Esc Esc → 고르기 목록(/rewind 와 같은 것) · 포커스 목록 · 첫 줄 최신 · 보내기 · 되감기 op 없음",
  [epk?.rows, epk?.sel, epk?.focus, (await callsOf("chat_tile_send", e0)).length, (await rwCalls(e0)).length, (await interrupts(e0)).length], [[UA[1], UA[0]], UA[1], true, 0, 0, 0]);
await shot("esc-rewind-picker.png");

// E2 ↓ ↑ · Enter → 카드(미리 보기 묻기) · 묻는 동안 Enter 는 아무 일 없음 · 미리 보기가 오면 [실행]에 포커스 · Enter = 실행 op
await press("ArrowDown");
check("E2 ↓ → 둘째 줄", (await rwPicker())?.sel, UA[0]);
await press("ArrowUp");
check("E2 ↑ → 첫 줄", (await rwPicker())?.sel, UA[1]);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await sleep(200);
let ecard = await rwCard();
check("E2 Enter → 목록 닫힘 · 카드 loading · dryRun 하나 · 포커스 카드", [await pickerUp(), ecard?.phase, (await rwCalls(e0)).map(rwShape), ecard?.focus], [false, "loading", [[RW_KEYS, UA[1], "both", true]], "card"]);
await enterReal();
check("E2 묻는 동안 Enter → 카드 그대로 · 실행 op 없음", [(await rwCard())?.phase, (await rwCalls(e0)).filter((a) => a.dryRun === false).length], ["loading", 0]);
await emit(pv(UA[1], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), EC);
await sleep(400);
ecard = await rwCard();
check("E2 미리 보기 → [실행] 위험 색 · 포커스 [실행]", [ecard?.phase, ecard?.confirm?.text, ecard?.focus], ["ready", "파일과 대화 되감기", "confirm"]);
await shot("esc-rewind-card.png");
await enterReal();
check("E2 Enter → 실행 op 하나(dryRun:false · 미리 본 범위)", (await rwCalls(e0)).filter((a) => a.dryRun === false).map(rwShape), [[RW_KEYS, UA[1], "both", false]]);
await setRecord(claudeRec.slice(0, 2));
await emit(rwDone(UA[1], "files", { skippedLinks: 0 }), EC);
await emit(rwDone(UA[1], "conversation"), EC);
await waitFor(`!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 4000);
await setRecord(claudeRec);
await emit({ t: "turnStarted", turn: "e1" }, EC);
await emit({ t: "turnEnded", turn: "e1", outcome: "ok", message: null }, EC);
await waitFor(`document.querySelectorAll('${L} [data-item="user"]').length === 3`, 6000);
await sleep(300);
check("E2 되감은 뒤 — 카드 닫힘 · 흔적", [await rwCard(), (await rwTraces()).pop()?.[0]], [null, "both"]);

// E3 Esc 로 목록 · 카드 닫힘 — 닫은 Esc 는 두 번 누름의 첫 번째가 아니다
await setField("");
await sleep(700);
await escTwice();
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
e0 = await callCount();
await escNow();
await sleep(120);
await escNow();
await sleep(500);
check("E3 목록에서 Esc → 닫힘 · 곧바로 한 번 더 Esc 는 다시 열지 않는다 · 포커스 입력 칸", [await pickerUp(), (await fieldState()).focus], [false, true]);
await sleep(700);
await escTwice();
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[1], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), EC);
await sleep(400);
e0 = await callCount();
await escNow();
await sleep(120);
await escNow();
await sleep(500);
check("E3 카드에서 Esc → 닫힘 · 실행 op 없음 · 곧바로 Esc 는 목록을 열지 않는다 · 포커스 입력 칸",
  [await rwCard(), (await rwCalls(e0)).length, await pickerUp(), (await fieldState()).focus], [null, 0, false, true]);

// E4 글을 지운 직후의 Esc 는 빈 칸에서 누른 첫 Esc
await sleep(700);
await setField("쓰던 글");
e0 = await callCount();
await escNow();
check("E4 글이 있는 칸에서 Esc 한 번 → 글 비움 · 포커스 입력 칸 · 고르기와 되감기 호출 없음",
  [await fieldState(), await pickerUp(), (await rwCalls(e0)).length], [{ value: "", caret: 0, focus: true }, false, 0]);
await escNow();
await sleep(700);
check("E4 곧바로 Esc 한 번 더 → 되감기 고르기 없음", await pickerUp(), false);

// E5 느린 두 번(간격 밖)은 무시
await escNow();
await sleep(800);
await escNow();
await sleep(400);
check("E5 느린 두 번(800ms) → 고르기 없음", await pickerUp(), false);
await sleep(700);

// E6 조합 중 · 조합 끝 직후의 Esc 는 세지 않는다. 같은 합성 경로의 보통 Esc 두 번은 되감기를 연다.
await synthEsc([{ composing: true }, { composing: true }]);
await sleep(300);
check("E6 조합 중 Esc 둘(isComposing) → 고르기 없음", await pickerUp(), false);
await synthEsc([{ keyCode: 229 }, { keyCode: 229 }]);
await sleep(300);
check("E6 keyCode 229 Esc 둘 → 고르기 없음", await pickerUp(), false);
await synthEsc([{ compEnd: true }, {}, {}]);
await sleep(300);
check("E6 조합 끝 직후 Esc 둘 → 고르기 없음", await pickerUp(), false);
await sleep(700);
await synthEsc([{}, {}]);
check("E6 대조 — 같은 합성 길의 보통 Esc 둘 → 고르기 열림", await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000), true);
await press("Escape");
await sleep(700);

// E7 열린 메뉴 · 풍선은 Esc 가 닫기만(정지 없음) — 쉬는 중 모델 메뉴
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
check("E7 모델 메뉴 열림", await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000), true);
e0 = await callCount();
await escNow();
await sleep(120);
await escNow();
await sleep(500);
check("E7 모델 메뉴 Esc → 닫힘 · 곧바로 Esc 는 고르기를 열지 않는다", [await ev(`!document.querySelector('[data-flip-model-menu]')`), await pickerUp()], [true, false]);
await sleep(700);

// E8 답하는 중 — 모드 메뉴 · 백그라운드 목록 · `/` 메뉴를 먼저 닫는다. 그다음 Esc 는 정지 한 번(연타해도 한 번)
await emit({ t: "turnStarted", turn: "e8" }, EC);
await emit({ t: "textDelta", item: "e8t", text: "답하는 중…" }, EC);
await emit({ t: "backgroundTasks", tasks: [{ id: "eb1", kind: "shell", description: "npm run dev", startedAt: Date.now() }] }, EC);
await sleep(500);
check("E8 [중지] 말풍선에 (Esc)", await ev(`(() => { const b = document.querySelector('${L} ${STOP}'); return b ? (b.getAttribute('title') || b.getAttribute('data-tip')) : null; })()`), "중단 (Esc)");
e0 = await callCount();
check("E8 모드 메뉴 열림", await openModeMenu(), true);
await press("Escape");
check("E8 모드 메뉴 Esc → 닫힘 · 정지 없음", [await ev(`!document.querySelector('[data-chat-tile-mode-menu]')`), (await interrupts(e0)).length], [true, 0]);
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
check("E8 백그라운드 목록 열림", await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 2000), true);
await press("Escape");
check("E8 백그라운드 목록 Esc → 닫힘 · 정지 없음", [await ev(`!document.querySelector('[data-chat-tile-bg-popover]')`), (await interrupts(e0)).length], [true, 0]);
// 포커스가 입력 칸에 있는 채로 풍선만 열린 때(칩을 누른 뒤 입력 칸으로) — 몸이 닫는다
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 2000);
await ev(`${FIELD}.focus()`);
await press("Escape");
check("E8 입력 칸 포커스 · 풍선 열림 Esc → 풍선만 닫힘 · 정지 없음", [await ev(`!document.querySelector('[data-chat-tile-bg-popover]')`), (await interrupts(e0)).length], [true, 0]);
await typeIn("/");
check("E8 `/` 메뉴 열림", await waitFor(`!!document.querySelector('[data-chat-tile-slash-menu]')`, 2000), true);
await press("Escape");
check("E8 `/` 메뉴 Esc → 닫힘 · 정지 없음 · 글 그대로", [await ev(`!document.querySelector('[data-chat-tile-slash-menu]')`), (await interrupts(e0)).length, (await fieldState()).value], [true, 0, "/"]);
await escNow();
check("E8 메뉴 닫은 다음 Esc → 정지 한 번 · 글 그대로", [(await interrupts(e0)).length, (await fieldState()).value], [1, "/"]);
await escNow();
await escNow();
await sleep(500);
check("E8 답하는 중 Esc ×3 → interrupt 하나{chat, epoch} · 되감기 없음", [(await interrupts(e0)).map((a) => [a.chat === EC, typeof a.epoch]), await pickerUp(), (await rwCalls(e0)).length], [[[true, "number"]], false, 0]);
await sleep(1100);
await escNow();
await sleep(300);
check("E8 간격(1 s) 뒤 Esc → 한 번 더 · ■ 와 같은 기준", (await interrupts(e0)).length, 2);
await setField("");
await emit({ t: "turnEnded", turn: "e8", outcome: "interrupted", message: null }, EC);
await emit({ t: "backgroundTasks", tasks: [] }, EC);
await sleep(300);
await escNow();
await sleep(150);
await escNow();
await sleep(400);
check("E8 정지 뒤 쉬는 중 — 곧바로 Esc Esc 는 정지 간격 안이라도 되감기(정지 Esc 는 이미 세지 않았다)", await pickerUp(), true);
await press("Escape");
await sleep(700);

// E9 카드 대기 중 — 쓰던 글과 카드는 그대로, 입력 칸 · 카드 단추에서 Esc 는 정지만 보낸다.
await emit({ t: "turnStarted", turn: "e9" }, EC);
await emit({ t: "permission", requestId: "e9-p", kind: "command", title: "npm test", detail: "npm test", toolName: "Bash", input: { command: "npm test" } }, EC);
await cardUp("e9-p");
e0 = await callCount();
await setField("카드를 기다리는 동안 쓴 글");
await press("Escape");
check("E9 카드 대기 · 첫 Esc → interrupt 하나 · decide 0 · 글과 카드 그대로", [(await interrupts(e0)).length, (await callsOf("chat_tile_decide", e0)).length,
  (await fieldState()).value, await ev(`!!document.querySelector('${L} [data-chat-tile-perm="e9-p"] [data-chat-tile-allow]')`)], [1, 0, "카드를 기다리는 동안 쓴 글", true]);
await sleep(1100);
await ev(`document.querySelector('${L} [data-chat-tile-perm="e9-p"] [data-chat-tile-allow]').focus()`);
await press("Escape");
check("E9 카드의 [허용]에 포커스 · Esc → interrupt 하나 더 · decide 0", [(await interrupts(e0)).length, (await callsOf("chat_tile_decide", e0)).length], [2, 0]);
// 말풍선 캡처 — 앱 툴팁 층(진짜 포인터 호버)
await setField("");
const stopAt = await evj(`(() => { const b = document.querySelector('${L} ${STOP}'); const R = b.getBoundingClientRect(); return JSON.stringify({ x: Math.round(R.left + R.width / 2), y: Math.round(R.top + R.height / 2) }); })()`);
await mouse("mouseMoved", stopAt.x - 30, stopAt.y, { buttons: 0 });
await mouse("mouseMoved", stopAt.x, stopAt.y, { buttons: 0 });
await sleep(1400);
check("E9 [중지] 호버 → 앱 말풍선 '중단' + Esc 키 칩", await ev(`(() => { const t = document.querySelector('.tip.on'); return t ? [t.textContent.replace(/\\s+/g, ' ').trim(), !!t.querySelector('kbd.keycap')] : null; })()`).then((v) => v && v[0].startsWith("중단") && v[1]), true);
await shot("esc-stop-tooltip.png");
await mouse("mouseMoved", 5, 5, { buttons: 0 });
await resolve("e9-p", "deny", EC);
await emit({ t: "turnEnded", turn: "e9", outcome: "interrupted", message: null }, EC);
await sleep(500);
check("E 콘솔 오류 0", errors.slice(), []);

// E10 전역 층(팔레트)이 떠 있으면 Esc 는 그쪽 — 답하는 중이어도 정지하지 않는다
await emit({ t: "turnStarted", turn: "e10" }, EC);
await sleep(300);
e0 = await callCount();
await ev(`${FIELD}.focus()`);
await ev(`(async () => (await ${importApp("app/overlays.svelte.ts")}).openPalette())()`);
await waitFor(`!!document.querySelector('.palette')`, 3000);
await press("Escape");
check("E10 팔레트 Esc → 팔레트 닫힘 · 정지 없음", [await ev(`!document.querySelector('.palette')`), (await interrupts(e0)).length], [true, 0]);
await emit({ t: "turnEnded", turn: "e10", outcome: "ok", message: null }, EC);
await sleep(400);

// E13 타일 안 찾기 · 코드 블록 단추 · 본문 우클릭 · AI 에게 묻기
const ctrlF = async () => {
  const base = { code: "KeyF", key: "f", modifiers: 2, windowsVirtualKeyCode: 70, nativeVirtualKeyCode: 70 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(350);
};
const FIND = `document.querySelector('${L} [data-find-bar]')`;
const hlMax = () => ev(`(() => { let n = 0; for (const h of CSS.highlights.values()) n = Math.max(n, h.size); return n; })()`);
await setField("");
await ctrlF();
check("E13 Ctrl+F → 타일 안 찾기 띠 · 포커스 띠", [await ev(`!!${FIND}`), await ev(`!!${FIND}?.contains(document.activeElement)`)], [true, true]);
await send("Input.insertText", { text: "고쳤습니다" });
await sleep(500);
check("E13 찾기 → 강조 둘 · 셈 글", [await hlMax(), await ev(`${FIND}?.querySelector('.find-count')?.textContent.trim() ?? null`)], [2, "1 / 2"]);
await shot("esc-find.png");
await emit({ t: "turnStarted", turn: "e13" }, EC);
await sleep(300);
e0 = await callCount();
await escNow();
await sleep(300);
check("E13 답하는 중 · 띠 안 Esc → 띠만 닫힘 · 정지 없음", [await ev(`!${FIND}`), (await interrupts(e0)).length], [true, 0]);
await ctrlF();
await ev(`${FIELD}.focus()`);
await escNow();
await sleep(300);
check("E13 띠가 열린 채 입력 칸 Esc → 띠만 닫힘 · 정지 없음 · 포커스 입력 칸", [await ev(`!${FIND}`), (await interrupts(e0)).length, (await fieldState()).focus], [true, 0, true]);
await escNow();
await sleep(300);
check("E13 띠가 닫힌 뒤 Esc → 정지 하나", (await interrupts(e0)).length, 1);
await emit({ t: "textDelta", item: "e13t", text: "이렇게 하세요:\n\n```sh\nnpm test\n```\n\n끝." }, EC);
await sleep(500);
check("E13 답 속 코드 블록 → [복사] · [터미널에 넣기]", await ev(`(() => { const b = document.querySelector('${L} [data-code-block]'); return !!b?.querySelector('[data-code-copy]') && !!b?.querySelector('[data-code-term]'); })()`), true);
await shot("esc-code-block.png");
await emit({ t: "turnEnded", turn: "e13", outcome: "interrupted", message: null }, EC);
await sleep(800);
await rightClickAt(`document.querySelector('${L} [data-item="assistant"]')`);
await waitFor(`!!document.querySelector('[data-action="select-all"]')`, 3000);
check("E13 본문 우클릭 → 타일 메뉴(모두 선택 · 닫기 — 분할 · 붙여넣기 · 화면 지우기 · 출력 없음)",
  await evj(`JSON.stringify([...document.querySelectorAll('[role="menu"] [data-action], [role="menu"] [data-flyout]')].map((b) => b.dataset.action ?? b.dataset.flyout))`).then((a) => [a.includes("select-all"), a.includes("close"), a.some((x) => ["paste", "clear-screen", "copy-output", "save-scrollback"].includes(x))]),
  [true, true, false]);
await shot("esc-body-menu.png");
await clickAt(`document.querySelector('[data-action="select-all"]')`);
check("E13 [모두 선택] → 메뉴 닫힘 · 대화 본문의 글이 골라짐", [await ev(`!document.querySelector('[data-action="select-all"]')`),
  await ev(`(() => { const s = getSelection(); const b = document.querySelector('${L} [data-viewer-body]'); return s.toString().includes('README 도 고쳤습니다') && !!b && b.contains(s.getRangeAt(0).commonAncestorContainer); })()`)], [true, true]);
await ev(`getSelection().removeAllRanges()`);
await rightClickAt(FIELD);
await sleep(300);
check("E13 입력 칸 우클릭 → 타일 메뉴 없음", await ev(`!document.querySelector('[data-action="select-all"]')`), true);
const ASK = importApp("app/ask-ai.svelte.ts");
const spec13 = await chatSpec();
check("E13 AI 에게 묻기 목록에 채팅 타일", await evj(`(async () => JSON.stringify((await ${ASK}).askTiles().map((x) => [x.paneId, x.ai])))()`), [[spec13.id, "claude"]]);
await setField("쓰던 글");
await ev(`document.activeElement.blur()`);
e0 = await callCount();
await ev(`(async () => { (await ${ASK}).askAiWithText('e13-src', '블록 글', '요약', { x: 100, y: 100, align: 'left' }, false); return 1; })()`);
await waitFor(`${FIELD}.value !== '쓰던 글'`, 3000);
await sleep(300);
check("E13 AI 에게 묻기 → 입력 칸 뒤에 잇기 · 포커스 입력 칸 · 보내기 op 없음", [await fieldState(), (await callsOf("chat_tile_send", e0)).length],
  [{ value: "쓰던 글\n블록 글", caret: 9, focus: true }, 0]);
await setField("");
check("E13 콘솔 오류 0", errors.slice(), []);

// E11 Codex 타일 — 같은 동작(Esc Esc → 고르기 · Enter → 카드 · 미리 보기 뒤 [실행] 포커스 · 답하는 중 Esc = 정지)
await closeCT(es);
es = await openCT("codex", { cli: "codex", permMode: null, cliMode: CXMODE });
let EX = es.chat.chatId;
check("E11 Codex 기록이 선다", await seedRecord(EX, codexRec, { t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: RVC }, 2), true);
await setField("");
e0 = await callCount();
await escTwice();
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
check("E11 Codex Esc Esc → 고르기(최신 위) · 포커스 목록", [(await rwPicker())?.rows, (await rwPicker())?.focus], [[TA[1], TA[0]], true]);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(TA[1], "conversation", { turns: 2 }), EX);
await sleep(400);
check("E11 Codex 카드 → dryRun conversation · 포커스 [대화 되감기]", [(await rwCalls(e0)).map(rwShape), (await rwCard())?.focus], [[[RW_KEYS, TA[1], "conversation", true]], "confirm"]);
await press("Escape");
check("E11 Codex 카드 Esc → 닫힘 · 실행 op 없음", [await rwCard(), (await rwCalls(e0)).filter((a) => a.dryRun === false).length], [null, 0]);
await emit({ t: "turnStarted", turn: "x1" }, EX);
await sleep(300);
e0 = await callCount();
await ev(`${FIELD}.focus()`);
await escNow();
await escNow();
await sleep(400);
check("E11 Codex 답하는 중 Esc Esc → interrupt 하나 · 되감기 없음", [(await interrupts(e0)).map((a) => a.chat === EX), await pickerUp()], [[true], false]);
await emit({ t: "turnEnded", turn: "x1", outcome: "interrupted", message: null }, EX);
await sleep(300);
check("E11 콘솔 오류 0", errors.slice(), []);

// E12 원격 창 — 같은 동작(정지 · 되감기 모두 원격 창에 허용된 사람 op)
setLabel("remote-h-1");
setSubGen(1);
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__ctSnap = ${JSON.stringify({ cliMode: CMODE, commands: CLAUDE_CMDS })}, 1)`);
await gMirror(G_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
check("E12 원격 — 기록이 선다", await seedRecord(CHAT, claudeRec, READY_C, 3), true);
await setField("");
e0 = await callCount();
await escTwice();
await waitFor(`!!document.querySelector('[data-chat-tile-rewind-picker]')`, 3000);
check("E12 원격 Esc Esc → 고르기 · 포커스 목록", [(await rwPicker())?.sel, (await rwPicker())?.focus], [UA[1], true]);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await emit(pv(UA[1], "both", { files: ["src/a.ts"], insertions: 1, deletions: 1 }), CHAT);
await sleep(400);
check("E12 원격 미리 보기 → 포커스 [실행]", (await rwCard())?.focus, "confirm");
await enterReal();
check("E12 원격 Enter → 실행 op 하나", (await rwCalls(e0)).map((a) => [a.anchor, a.scope, a.dryRun]), [[UA[1], "both", true], [UA[1], "both", false]]);
await emit(rwDone(UA[1], "files", { skippedLinks: 0 }), CHAT);
await emit(rwDone(UA[1], "conversation"), CHAT);
await waitFor(`!document.querySelector('${L} [data-chat-tile-rewind-card]')`, 3000);
await setField("");
await emit({ t: "turnStarted", turn: "rm1" }, CHAT);
await sleep(300);
e0 = await callCount();
await ev(`${FIELD}.focus()`);
await escNow();
await escNow();
await sleep(400);
check("E12 원격 답하는 중 Esc Esc → interrupt 하나 · 말풍선 (Esc)", [(await interrupts(e0)).map((a) => a.chat === CHAT), await ev(`(() => { const b = document.querySelector('${L} ${STOP}'); return b ? (b.getAttribute('title') || b.getAttribute('data-tip')) : null; })()`)],
  [[true], "중단 (Esc)"]);
await emit({ t: "turnEnded", turn: "rm1", outcome: "interrupted", message: null }, CHAT);
await sleep(300);
await ev(`(window.__ctSnap = null, 1)`);
check("E12 원격 콘솔 오류 0", errors.slice(), []);

// E14 답 속 목록 — 번호 아래 글머리표(번호는 한 ol 로 이어짐) · 번호 항목 아래 울타리 코드(항목 안 코드 블록 · 언어 글자가 항목 글에 섞이지 않음)
setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
es = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
EC = es.chat.chatId;
// 마크다운의 백틱은 여기서 짓는다 — 주입 스크립트 글에는 백틱을 쓰지 않는다
const BT3 = String.fromCharCode(96).repeat(3);
const MD_A = "단계:\n\n1. 준비\n   - 첫째\n   - 둘째\n2. 실행\n   - 셋째";
const MD_B = ["서버에서 마무리할 2단계", "", "1. 설정 추가:", "   " + BT3 + "bash", "   echo 'X=1' >> .env", "   " + BT3,
  "2. 첫 스캔 실행:", "   " + BT3 + "bash", "   docker exec app sync --dry-run", "   docker exec app sync", "   " + BT3, "", "끝."].join("\n");
await emit(READY_C, EC);
await emit({ t: "turnStarted", turn: "e14" }, EC);
await emit({ t: "textDelta", item: "e14t", text: MD_A + "\n\n" + MD_B.split("\n").slice(0, 9).join("\n") }, EC);
await sleep(500);
const MDQ = `[...document.querySelectorAll('${L} [data-item="assistant"]')].pop()`;
check("E14 흐르는 중 · 목록 안 울타리가 열림 → 그 항목 안에 코드(단추 없음) · 언어 글자 섞이지 않음",
  await evj(`(() => { const ols = [...document.querySelectorAll('${L} [data-item="assistant"] [data-markdown] > ol.md-list')]; const li = ols[ols.length - 1]?.lastElementChild;
    const c = li?.cloneNode(true); c?.querySelectorAll('.li-blocks').forEach((x) => x.remove());
    return JSON.stringify([ols.length, !!li?.querySelector(':scope > .li-blocks pre'), !!li?.querySelector('[data-code-term]'), c?.textContent.trim() ?? null]); })()`),
  [2, true, false, "첫 스캔 실행:"]);
await emit({ t: "textDelta", item: "e14t", text: "\n" + MD_B.split("\n").slice(9).join("\n") }, EC);
// 턴을 끝내기 전에 읽는다 — 스텁의 기록에는 이 답이 없어 턴 끝의 다시 읽기에 줄이 사라진다
await sleep(800);
const e14 = await evj(`(() => { const md = ${MDQ}?.querySelector('[data-markdown]'); const ols = md ? [...md.querySelectorAll(':scope > ol.md-list')] : [];
  const own = (li) => { const c = li.cloneNode(true); c.querySelectorAll(':scope > .li-blocks, :scope > .md-list').forEach((x) => x.remove()); return c.textContent.trim(); };
  const a = ols[0], b = ols[1];
  return JSON.stringify({
    n: ols.length,
    a: a ? [...a.children].map((li) => [li.tagName, own(li), li.querySelector(':scope > .md-list')?.tagName ?? null, li.querySelectorAll(':scope > .md-list > li').length]) : null,
    b: b ? [...b.children].map((li) => [own(li), !!li.querySelector(':scope > .li-blocks [data-code-block] [data-code-copy]'), !!li.querySelector(':scope > .li-blocks [data-code-block] [data-code-term]'),
      li.querySelector(':scope > .li-blocks pre')?.textContent.includes('docker exec app sync') ?? false]) : null,
    tail: md?.lastElementChild?.tagName + ':' + (md?.lastElementChild?.textContent.trim() ?? ''),
  }); })()`);
check("E14 (a) 번호 아래 글머리표 — 번호 항목 둘이 한 ol · 안쪽은 ul", [e14?.n, e14?.a], [2, [["LI", "준비", "UL", 2], ["LI", "실행", "UL", 1]]]);
check("E14 (b) 번호 항목 안 코드 블록 · [복사] · [터미널에 넣기] · 항목 글에 'bash' 없음 · 뒤 문단은 맨 위 층",
  [e14?.b, e14?.tail], [[["설정 추가:", true, true, false], ["첫 스캔 실행:", true, true, true]], "P:끝."]);
await ev(`(${MDQ})?.scrollIntoView({ block: 'center' }), 1`);
await sleep(300);
await shot("esc-md-list-code.png");
await emit({ t: "turnEnded", turn: "e14", outcome: "ok", message: null }, EC);
await sleep(300);
check("E14 콘솔 오류 0", errors.slice(), []);

done();
