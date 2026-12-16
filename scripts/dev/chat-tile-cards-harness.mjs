// 헤드리스 검증 — **채팅 모양 AI 타일 · 권한 모드 칩 · 카드 · 카드 키 · 마지막 고르기**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// 권한 모드 · 카드(docs/log/2026-11-28-chat-tile-stage3-contract.md 7절 E1–E13): ㉛ 모드 칩 · 메뉴 → set_perm_mode{chat, epoch, mode} ㉜ auto 줄
// ㉝ 칩 밖 모드 = 표지뿐 ㉞ 판 거절 ㉟ 늘 허용 셋째 단추(결정 낱말만) ㊱ 단추 둘 ㊲ 계획 카드 ㊳ 질문 카드 ㊴ 작은 타일 ㊵ Codex 칩 ㊶ 패치 diff · Codex 질문
// ㊷ Codex 계획 덩어리.
// F(턴이 끝난 뒤): F1 답한 Claude 계획이 꼬리 · 기록 둘 다에서 본 글 · 결과로 남는다 · F1b 기록만이면 믿을 본문 없이 경로 · 결과 ·
// F2 Codex 계획 덩어리 · 안내 줄(Plan 일 때 마지막 하나) · F3 새 파일 diff · F4 늘 허용 흔적 · F6 긴 규칙 단추 · F7 질문 안내 · 낮은 타일.
// CK(카드 키 A안): 권한 Ctrl+1/2/3(늘 허용 단추가 있을 때만 3) · 되풀이 · 맨 숫자는 글자 · 숫자패드 · 대기 카드 둘이면 아래만 · 메뉴 · 타일 밖 포커스는 안 받음 ·
// 질문 Ctrl+숫자 고름 · Ctrl+Enter [다음] · [답하기] · 계획 Ctrl+1/2 · 번호는 받는 카드에만 · 밝은 테마 · 작은 타일.
// CB(번호 배지 B2): 평소 안 보임 · Ctrl 0.15초 뒤 보임 · 밀림 0 · 잘림 없음 · 떼면/blur/포커스 나감이면 사라짐 · 빠른 Ctrl+C 는 한 번도 안 보임 ·
// 안 보일 때 Ctrl+2 그대로 · 타일 밖 포커스면 안 뜸 · 권한 · 질문 · 계획 × 어두운 · 밝은 테마 그림(cb-*.png).
// LS(마지막 고르기 — 스텁 `chat_tile_last` 는 기본 빈 표): 새 Claude 타일 = 기억한 모델 · 강도 · auto · 새 Codex 타일 = Full Access · 협업 모드는 싣지 않음.
// AM(띄우기 전 Auto): 띄우기 전 메뉴 넷 · 고르면 set_perm_mode{auto} · CLI 가 auto 없이 알리면 칩 Ask · 메뉴 셋 · `localStorage` 에 기억 없음.
//
//   node scripts/dev/run-harness.mjs chat-tile-cards-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, key, clickAt, check, W, bootPage, callsOf, callCount, emit, chatSpec, L, clearField, permCard,
  actionsSeen, quietShot, CODEX_PERMS, COLLAB, COLLAB_CMD, openChatTile, modeChip, openModeMenu, keysOf, cardButtons, cardUp, resolve,
  SESSION_LABEL, menuIn, ctrlKey, hintsOf, ctrlDown, ctrlUp, badgesOf, cardShot, PATCH, PATCH_CMD, setRecord, nowMs, tool, rec, setSubGen, done
} from "./chat-tile-kit.mjs";
let spec, c0, pc;

// ═══ E. 권한 모드 칩 · 늘 허용 · 계획 · 질문 · 패치(3단계) ═══════════════════════════════════
// 한 판으로 돌던 때 A 절의 리로드가 남긴 값(사건의 subGen) 그대로
setSubGen(2);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const CLAUDE3 = ["default", "acceptEdits", "plan"];
const codexChip = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-codex-chip]'); return b ? JSON.stringify({ mode: b.dataset.chatTileModeChip, collab: b.dataset.collab, perm: b.dataset.perm, foreign: b.dataset.foreign, text: b.textContent.trim(), title: b.title, aria: b.getAttribute('aria-label'), warm: b.classList.contains('warm'), hint: b.classList.contains('warm-hint'), disabled: b.disabled }) : 'null'; })()`);
const collabSegs = () => evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-codex-menu] [data-chat-tile-collab]')].map((b) => [b.dataset.chatTileCollab, b.getAttribute('aria-checked'), b.getAttribute('aria-disabled')]))`);
const menuRows = () => evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-mode-menu] button[data-chat-tile-mode]')].map((b) => b.dataset.chatTileMode))`);
const doneText = (id) => ev(`document.querySelector('${L} [data-chat-tile-perm="${id}"]')?.textContent.trim() ?? null`);

// ㉛ E1 Claude — 스냅숏 cliMode 가 칩 글자 · 메뉴는 고를 수 있는 셋 · 고르면 set_perm_mode{chat, epoch, mode} 그대로
spec = await openChatTile("claude", { permMode: null, cliMode: { mode: "default", choices: CLAUDE3 } });
const CE = spec.chat.chatId;
check("㉛ E1 칩 = CLI 가 알린 모드(Ask · 중성 면)", await modeChip(), { mode: "default", foreign: "false", text: "Ask", accent: false, disabled: false });
check("㉛ E1 칩은 [+] 오른쪽 · 입력 칸 아랫줄 왼쪽", await ev(`(() => { const p = document.querySelector('${L} [data-chat-tile-plus]').getBoundingClientRect(); const c = document.querySelector('${L} [data-chat-tile-mode-chip]').getBoundingClientRect(); return c.left >= p.right && Math.abs((c.top + c.bottom) / 2 - (p.top + p.bottom) / 2) < 3; })()`), true);
check("㉛ E1 메뉴가 열린다", await openModeMenu(), true);
check("㉛ E1 메뉴 줄 = 셋(auto · bypass · 묻지 않기 없음) · 지금 것 체크", [await menuRows(), await ev(`document.querySelector('[data-chat-tile-mode-menu] [aria-checked="true"]')?.dataset.chatTileMode ?? null`),
  await ev(`!document.querySelector('[data-chat-tile-mode="bypassPermissions"], [data-chat-tile-mode="dontAsk"], [data-chat-tile-mode="auto"]')`)], [CLAUDE3, "default", true]);
check("㉛ E1 메뉴 설명 = 짧은 한 문장(사이드 채팅과 같다 · 꼬리 없음)", await evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-mode-menu] [data-chat-tile-mode] .cmm-desc')].map((d) => d.textContent.trim()))`),
  ["편집 · 명령마다 묻습니다", "파일 편집은 묻지 않습니다", "계획만 세우고 파일을 바꾸지 않습니다"]);
await shot("e1-mode-menu-claude.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-mode-menu] [data-chat-tile-mode="acceptEdits"]')`);
await sleep(300);
let modeCalls = await callsOf("chat_tile_set_perm_mode", c0);
check("㉛ E1 [Edits] = chat_tile_set_perm_mode — 열쇠 정확히 chat · epoch · mode", modeCalls.map((a) => [keysOf(a), a.chat === CE, typeof a.epoch, a.mode]), [[["chat", "epoch", "mode"], true, "number", "acceptEdits"]]);
check("㉛ E1 고른 뒤 메뉴 닫힘 · 입력 칸에 포커스(BODY 로 잃지 않는다)", [await ev(`!document.querySelector('[data-chat-tile-mode-menu]')`), await ev(`document.activeElement?.hasAttribute('data-flip-input') ?? false`)], [true, true]);
await emit({ t: "cliMode", mode: "acceptEdits", choices: CLAUDE3, chosen: "acceptEdits" }, CE);
await sleep(300);
spec = await chatSpec();
check("㉛ E1 사건 cliMode → 칩 Edits(강조 면) · 메인 PC 명세 permMode", [await modeChip(), spec.chat.permMode], [{ mode: "acceptEdits", foreign: "false", text: "Edits", accent: true, disabled: false }, "acceptEdits"]);
await shot("e1-mode-chip-accept.png");

// ㉜ E2 CLI 가 auto 를 알리면 넷째 줄
await emit({ t: "cliMode", mode: "acceptEdits", choices: [...CLAUDE3, "auto"], chosen: "acceptEdits" }, CE);
await sleep(200);
await openModeMenu();
check("㉜ E2 choices 에 auto → 넷째 줄 Auto", await menuRows(), [...CLAUDE3, "auto"]);
await key("Escape");
check("㉜ E2 Esc → 메뉴 닫힘 · 칩에 포커스", [await ev(`!document.querySelector('[data-chat-tile-mode-menu]')`), await ev(`document.activeElement?.hasAttribute('data-chat-tile-mode-chip') ?? false`)], [true, true]);

// ㉝ E3 사용자 설정의 bypass — 읽기 전용 표지 · 고르는 줄 없음 · 눌러도 invoke 없음
await emit({ t: "cliMode", mode: "bypassPermissions", choices: CLAUDE3 }, CE);
await sleep(200);
check("㉝ E3 칩 = Bypass (사용자 설정) · 경고 표지", await modeChip(), { mode: "bypassPermissions", foreign: "true", text: "Bypass (사용자 설정)", accent: false, disabled: false });
await openModeMenu();
const foreignRow = await evj(`(() => { const m = document.querySelector('[data-chat-tile-mode-menu]'); const f = m.firstElementChild; return JSON.stringify({ first: f?.dataset.chatTileModeForeign ?? null, disabled: f?.getAttribute('aria-disabled'), button: f?.tagName === 'BUTTON', text: f?.textContent.includes('사용자 설정') }); })()`);
check("㉝ E3 메뉴 첫 줄 = 고를 수 없는 표지(aria-disabled · 단추 아님) · 고르는 줄은 셋 그대로", [foreignRow, await menuRows()], [{ first: "bypassPermissions", disabled: "true", button: false, text: true }, CLAUDE3]);
await shot("e3-mode-foreign.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-mode-foreign]')`);
await sleep(300);
check("㉝ E3 표지 줄을 눌러도 set_perm_mode 없음", (await callsOf("chat_tile_set_perm_mode", c0)).length, 0);
await key("Escape");
await emit({ t: "cliMode", mode: "default", choices: CLAUDE3, chosen: "default" }, CE);

// ㉞ E12 판 거절 → 오류 줄 · 칩이 흐린 채 남지 않는다
await ev(`(window.__ctModeFail = '[server-outdated] 세션 서버가 이전 판이라 채팅 타일의 권한 모드를 쓸 수 없습니다', 1)`);
await openModeMenu();
await clickAt(`document.querySelector('[data-chat-tile-mode-menu] [data-chat-tile-mode="plan"]')`);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-error]')`, 3000);
check("㉞ E12 [server-outdated] → 오류 줄 문구 · 칩 다시 누를 수 있음", [await ev(`document.querySelector('${L} [data-chat-tile-error]')?.textContent.trim()`), (await modeChip()).disabled],
  ["세션 서버가 이전 판입니다 — 설정 › 세션 서버에서 [다시 시작] 하세요", false]);
await quietShot("e12-mode-outdated.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-error] .banner-x')`);
await ev(`(window.__ctModeFail = null, 1)`);

// ㉟ E5 늘 허용 셋째 단추 — 글자가 실제 효과 · 누르면 결정 낱말만(열쇠 여섯)
await emit({ t: "turnStarted", turn: "e5" }, CE);
const EDIT_IN = { file_path: "C:/src/proj/src/a.ts", old_string: "a", new_string: "b" };
await emit({ t: "permission", requestId: "s-mode", kind: "tool", title: "Edit", detail: "", toolName: "Edit", input: EDIT_IN, sessionAllow: { kind: "mode", detail: "acceptEdits" } }, CE);
await cardUp("s-mode");
check("㉟ E5 kind mode — 단추 셋 · 셋째 = 편집 자동 허용 · 카드 안", await cardButtons("s-mode"), { buttons: ["허용", "거절", SESSION_LABEL.mode], inside: true, scroll: true });
check("㉟ E5 셋째 단추 툴팁 = CLI 자신의 규칙", await ev(`document.querySelector('[data-chat-tile-perm-session="mode"]').title.includes('설정 파일에 쓰지 않고')`), true);
await shot("e5-session-mode.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-perm-session="mode"]')`);
await sleep(300);
let dec = await callsOf("chat_tile_decide", c0);
check("㉟ E5 누름 = chat_tile_decide{allowSession} — 열쇠 여섯 · 글 · 답 없음",
  dec.map((a) => [keysOf(a), a.chat === CE, a.requestId, a.decision, a.message, a.answers]), [[["answers", "chat", "decision", "epoch", "message", "requestId"], true, "s-mode", "allowSession", null, null]]);
await resolve("s-mode", "allow", CE);
await sleep(300);
check("㉟ E5 끝난 줄 = 허용함 · 이 대화에서 늘", (await doneText("s-mode"))?.includes("허용함 · 이 대화에서 늘"), true);
await emit({ t: "permission", requestId: "s-rules", kind: "command", title: "Bash", detail: "npm test", toolName: "Bash", input: { command: "npm test -- --run", description: "run tests" }, sessionAllow: { kind: "rules", detail: "Bash(npm test:*)" } }, CE);
await cardUp("s-rules");
check("㉟ E5 kind rules — 셋째 = 규칙 글", await cardButtons("s-rules"), { buttons: ["허용", "거절", SESSION_LABEL.rules], inside: true, scroll: true });
await shot("e5-session-rules.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="s-rules"] [data-chat-tile-deny]')`);
await resolve("s-rules", "deny", CE);
await emit({ t: "permission", requestId: "s-dirs", kind: "tool", title: "Read", detail: "", toolName: "Read", input: { file_path: "C:\\src\\other\\x.txt" }, sessionAllow: { kind: "dirs", detail: "C:\\src\\other" } }, CE);
await cardUp("s-dirs");
check("㉟ E5 kind dirs — 셋째 = 이 폴더", await cardButtons("s-dirs"), { buttons: ["허용", "거절", SESSION_LABEL.dirs], inside: true, scroll: true });
await shot("e5-session-dirs.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="s-dirs"] [data-chat-tile-allow]')`);
await resolve("s-dirs", "allow", CE);
await sleep(300);
check("㉟ E5 [허용] 은 그냥 허용함", (await doneText("s-dirs"))?.endsWith("허용함"), true);
// ㊱ E6 늘 허용 요약이 없는 카드 — 단추 둘
await emit({ t: "permission", requestId: "s-none", kind: "tool", title: "Edit", detail: "", toolName: "Edit", input: EDIT_IN }, CE);
await cardUp("s-none");
check("㊱ E6 sessionAllow 없음 → 단추 둘", (await cardButtons("s-none")).buttons, ["허용", "거절"]);
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="s-none"] [data-chat-tile-deny]')`);
await resolve("s-none", "deny", CE);

// ㊲ E7 계획 카드 — 마크다운 · 파일 경로 · 승인 = allow · 고칠 점 + 계속 = deny{message}
const PLAN = "## 정리 계획\n\n1. `src/a.ts` 를 나눈다\n2. 시험을 더한다\n\n```ts\nexport const x = 1;\n```";
const PLAN_PATH = "C:\\Users\\h\\.claude\\plans\\tidy-heron.md";
await emit({ t: "permission", requestId: "pl1", kind: "tool", title: "ExitPlanMode", detail: PLAN, toolName: "ExitPlanMode", input: { plan: PLAN, planFilePath: PLAN_PATH } }, CE);
await cardUp("pl1");
const planCard = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-plan-card="pl1"]'); if (!c) return 'null'; const p = c.querySelector('[data-chat-tile-plan]');
  return JSON.stringify({ h2: p?.querySelector('h2')?.textContent.trim() ?? null, ol: p?.querySelectorAll('ol li').length ?? 0, code: !!p?.querySelector('pre, code'), file: c.querySelector('[data-chat-tile-plan-file]')?.textContent.includes('tidy-heron.md') ?? false,
    feedback: !!c.querySelector('[data-chat-tile-plan-feedback]'), buttons: [...c.querySelectorAll('[data-chat-tile-perm-actions] button')].map((b) => b.textContent.trim()), perm: !!c.querySelector('[data-chat-tile-allow]') }); })()`);
check("㊲ E7 계획 카드 — 제목(h2) · 목록 · 코드 · 파일 경로 · 고칠 점 칸 · [계획 승인] [계속 계획]", planCard,
  { h2: "정리 계획", ol: 2, code: true, file: true, feedback: true, buttons: ["계획 승인", "계속 계획"], perm: false });
await shot("e7-plan-card.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-plan-approve]')`);
await sleep(300);
check("㊲ E7 [계획 승인] = decide{allow} · 글 없음", (await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision, a.message, a.answers]), [["pl1", "allow", null, null]]);
await resolve("pl1", "allow", CE);
await sleep(300);
check("㊲ E7 끝난 줄 = 계획 승인함", (await doneText("pl1"))?.includes("계획 승인함"), true);
await emit({ t: "permission", requestId: "pl2", kind: "tool", title: "ExitPlanMode", detail: PLAN, toolName: "ExitPlanMode", input: { plan: PLAN } }, CE);
await cardUp("pl2");
await ev(`document.querySelector('${L} [data-chat-tile-plan-feedback]').focus()`);
await send("Input.insertText", { text: "x" });
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-plan-keep]')`);
await sleep(300);
check("㊲ E7 고칠 점 'x' + [계속 계획] = decide{deny, message:'x'} · 파일 줄 없음(경로 없음)",
  [(await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision, a.message]), await ev(`!document.querySelector('${L} [data-chat-tile-plan-card="pl2"] [data-chat-tile-plan-file]')`)], [[["pl2", "deny", "x"]], true]);
await resolve("pl2", "deny", CE);
await sleep(300);
check("㊲ E7 끝난 줄 = 계속 계획함", (await doneText("pl2"))?.includes("계속 계획함"), true);

// ㊳ E8 질문 카드 — 둘(하나 · 여럿) · 단계 · [답하기] 흐림 → 둘 고름 → decide{answer, answers}
const QS = [
  { question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "warm" }, { label: "Green", description: "cool" }] },
  { question: "Which sizes?", header: "Size", multiSelect: true, options: [{ label: "S" }, { label: "M" }, { label: "L" }] },
];
await emit({ t: "permission", requestId: "qa1", kind: "tool", title: "AskUserQuestion", detail: "Which color? / Which sizes?", toolName: "AskUserQuestion", input: { questions: QS } }, CE);
await cardUp("qa1");
const qCard = () => evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-q-card="qa1"]'); if (!c) return 'null'; const a = c.querySelector('[data-chat-tile-q-answer]');
  return JSON.stringify({ count: c.querySelector('[data-chat-tile-q-count]')?.textContent.trim() ?? null, q: c.querySelector('[data-chat-tile-question]')?.dataset.chatTileQuestion ?? null,
    roles: [...c.querySelectorAll('[data-chat-tile-q-option]')].map((o) => o.getAttribute('role')), other: !!c.querySelector('[data-chat-tile-q-other]'), answer: a ? a.disabled : null }); })()`);
check("㊳ E8 질문 카드 — 1 / 2 · 첫 질문 하나 고르기(radio) · 직접 쓰기 · [답하기] 흐림", await qCard(), { count: "1 / 2", q: "Which color?", roles: ["radio", "radio"], other: true, answer: true });
await shot("e8-question-single.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-q-option="Red"]')`);
await clickAt(`document.querySelector('${L} [data-chat-tile-q-next]')`);
check("㊳ E8 둘째 질문 = 여럿 고르기(checkbox) · 아직 흐림", await qCard(), { count: "2 / 2", q: "Which sizes?", roles: ["checkbox", "checkbox", "checkbox"], other: true, answer: true });
check("㊳ E8 빠진 질문 안내", await ev(`document.querySelector('${L} [data-chat-tile-q-missing]')?.textContent.trim() ?? null`), "2번 질문에 답해 주세요");
await clickAt(`document.querySelector('${L} [data-chat-tile-q-option="S"]')`);
await clickAt(`document.querySelector('${L} [data-chat-tile-q-option="L"]')`);
check("㊳ E8 둘 다 고름 → [답하기] 켜짐 · 체크 상태", [(await qCard()).answer, await ev(`[...document.querySelectorAll('${L} [data-chat-tile-q-option][aria-checked="true"]')].map((o) => o.dataset.chatTileQOption).join(',')`)], [false, "S,L"]);
await shot("e8-question-multi.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-q-answer]')`);
await sleep(300);
check("㊳ E8 [답하기] = decide{answer, answers 질문 글 열쇠} · 글 없음",
  (await callsOf("chat_tile_decide", c0)).map((a) => [keysOf(a).length, a.requestId, a.decision, a.answers, a.message]), [[6, "qa1", "answer", { "Which color?": "Red", "Which sizes?": "S, L" }, null]]);
await resolve("qa1", "allow", CE);
await sleep(300);
check("㊳ E8 끝난 줄 = 답함", (await doneText("qa1"))?.includes("답함"), true);
// 직접 쓰기 — Enter 는 숨은 입력 칸의 보내기로 새지 않는다
await emit({ t: "permission", requestId: "qa2", kind: "tool", title: "AskUserQuestion", detail: "Name?", toolName: "AskUserQuestion", input: { questions: [{ question: "Name?", header: "Name", multiSelect: false, options: [{ label: "heron" }] }] } }, CE);
await cardUp("qa2");
await ev(`document.querySelector('${L} [data-chat-tile-q-card="qa2"] [data-chat-tile-q-other]').focus()`);
await send("Input.insertText", { text: "egret" });
c0 = await callCount();
await key("Enter");
check("㊳ E8 직접 쓰기 Enter → 보내기 · 결정 없음 · 카드 그대로", [(await callsOf("chat_tile_send", c0)).length, (await callsOf("chat_tile_decide", c0)).length, await ev(`!!document.querySelector('${L} [data-chat-tile-q-card="qa2"] [data-chat-tile-q-answer]')`)], [0, 0, true]);
await shot("e8-question-other.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-q-card="qa2"] [data-chat-tile-q-answer]')`);
await sleep(300);
check("㊳ E8 직접 쓴 답 = answers{Name?: egret}", (await callsOf("chat_tile_decide", c0)).map((a) => [a.decision, a.answers]), [["answer", { "Name?": "egret" }]]);
await resolve("qa2", "allow", CE);
await emit({ t: "permission", requestId: "qa3", kind: "tool", title: "AskUserQuestion", detail: "?", toolName: "AskUserQuestion", input: { questions: [{ question: "Go?", multiSelect: false, options: [{ label: "yes" }] }] } }, CE);
await cardUp("qa3");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-q-card="qa3"] [data-chat-tile-q-decline]')`);
await sleep(300);
check("㊳ E8 [답하지 않기] = decide{deny}", (await callsOf("chat_tile_decide", c0)).map((a) => [a.decision, a.answers]), [["deny", null]]);
await resolve("qa3", "deny", CE);
await sleep(300);
check("㊳ E8 끝난 줄 = 답하지 않음", (await doneText("qa3"))?.includes("답하지 않음"), true);

// ㊴ 작은 타일(560×400) — 늘 허용 · 계획 · 질문 카드의 단추 줄이 보이고 긴 몫만 구른다
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
const LONG_PLAN = "## 긴 계획\n\n" + Array.from({ length: 40 }, (_, i) => `${i + 1}. 단계 ${i + 1} — 파일을 고친다`).join("\n");
const smallCases = [
  ["sm-rules", { t: "permission", requestId: "sm-rules", kind: "command", title: "Bash", detail: "", toolName: "Bash", input: { command: Array.from({ length: 30 }, (_, i) => `echo ${i}`).join("\n") }, sessionAllow: { kind: "rules", detail: "Bash(echo:*), Bash(npm run check:*)" } }, "e-small-session.png"],
  ["sm-plan", { t: "permission", requestId: "sm-plan", kind: "tool", title: "ExitPlanMode", detail: LONG_PLAN, toolName: "ExitPlanMode", input: { plan: LONG_PLAN, planFilePath: PLAN_PATH } }, "e-small-plan.png"],
  ["sm-q", { t: "permission", requestId: "sm-q", kind: "tool", title: "AskUserQuestion", detail: "", toolName: "AskUserQuestion",
    input: { questions: [{ question: "Which one of these many options?", header: "Pick", multiSelect: false, options: Array.from({ length: 8 }, (_, i) => ({ label: `option ${i + 1}`, description: "a description line for this option" })) }, QS[1]] } }, "e-small-question.png"],
];
for (const [id, e, png] of smallCases) {
  await emit(e, CE);
  await cardUp(id);
  await sleep(400);
  check(`㊴ 작은 타일 ${id} — 단추 줄 보임 · 카드가 대화 칸 안 · 긴 몫이 구른다`, await actionsSeen(id), { actions: true, fits: true, bodyScrolls: true });
  check(`㊴ 작은 타일 ${id} — 단추가 카드 안 · 가로 넘침 없음`, await cardButtons(id).then((x) => [x.inside, x.scroll]), [true, true]);
  await shot(png);
  await clickAt(`document.querySelector('${L} [data-chat-tile-perm="${id}"] ${id === "sm-q" ? "[data-chat-tile-q-decline]" : id === "sm-plan" ? "[data-chat-tile-plan-keep]" : "[data-chat-tile-deny]"}')`);
  check(`㊴ 작은 타일 ${id} — 바로 누를 수 있다(deny)`, (await callsOf("chat_tile_decide")).some((a) => a.requestId === id && a.decision === "deny"), true);
  await resolve(id, "deny", CE);
  await sleep(200);
}
// 작은 타일의 모드 메뉴 — 화면 안
await emit({ t: "turnEnded", turn: "e5", outcome: "ok", message: null }, CE);
await sleep(600);
await openModeMenu();
check("㊴ 작은 타일 — 모드 메뉴가 화면 안", await menuIn(), { inside: true, rows: 3 });
await shot("e-small-mode-menu.png");
await key("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);

// CK 카드 키(A안) — 가장 최근 대기 카드 하나만 · 권한 Ctrl+1/2/3 · 질문 Ctrl+숫자 · Ctrl+Enter · 계획 Ctrl+1/2 · 번호 표시는 받는 카드에만
const decided = async (from) => (await callsOf("chat_tile_decide", from)).map((a) => [a.requestId, a.decision, a.message, a.answers]);
const fieldValue = () => ev(`document.querySelector('${L} [data-flip-input]').value`);
const focusField = () => ev(`(document.querySelector('${L} [data-flip-input]').focus(), 1)`);
const CK_EDIT = (rid, extra = {}) => ({ t: "permission", requestId: rid, kind: "tool", title: "Edit", detail: "", toolName: "Edit", input: EDIT_IN, ...extra });

await emit({ t: "turnStarted", turn: "ck" }, CE);

// CB 번호 배지(B2) — 이 면에 포커스가 있고 Ctrl 을 0.15초 넘게 누르는 동안만 · 단추 안은 밀리지 않는다
const themeNow = await ev(`document.documentElement.dataset.theme ?? ''`);
const setTheme = (v) => ev(`(${JSON.stringify(v)} ? (document.documentElement.dataset.theme = ${JSON.stringify(v)}) : delete document.documentElement.dataset.theme, 1)`);
/** Ctrl 을 누른 모습 — 지금 테마(어두운) · 밝은 테마에서 배지가 다 보이고 잘리지 않는지 + 그림. 포커스는 면 안이어야 한다 */
const badgeShots = async (id, name) => {
  for (const [theme, label] of [[themeNow, "dark"], ["light", "light"]]) {
    await setTheme(theme);
    await sleep(200);
    await ctrlDown();
    await sleep(350);
    const b = await badgesOf(id);
    check(`CB ${name} ${label} — Ctrl 을 누르면 배지가 다 보이고 잘리지 않는다`, [b.shown, b.op.every((o) => o === "1"), b.clipped], [true, true, []]);
    await cardShot(id, `cb-${name}-${label}.png`);
    await ctrlUp();
    await sleep(200);
  }
  await setTheme(themeNow);
};
const watchShown = () =>
  ev(`(() => { const f = document.querySelector('${L} [data-chat-tile-face]'); window.__cbSeen = false; window.__cbObs?.disconnect();
    window.__cbObs = new MutationObserver(() => { if (f.hasAttribute('data-card-keys-shown')) window.__cbSeen = true; }); window.__cbObs.observe(f, { attributes: true, attributeFilter: ['data-card-keys-shown'] }); return 1; })()`);
await emit(CK_EDIT("cb1", { sessionAllow: { kind: "mode", detail: "acceptEdits" } }), CE);
await cardUp("cb1");
await focusField();
const cb0 = await badgesOf("cb1");
check("CB 평소 — 배지 셋이 있지만 안 보인다(opacity 0) · 얼굴에 표시 없음", [cb0.shown, cb0.op], [false, ["0", "0", "0"]]);
await ctrlDown();
await sleep(60);
const cbEarly = await badgesOf("cb1");
await sleep(290);
const cbOn = await badgesOf("cb1");
check("CB Ctrl 0.06초 = 아직 안 뜸 · 0.35초 = 뜸(opacity 1) · 잘림 없음", [cbEarly.shown, cbOn.shown, cbOn.op, cbOn.clipped], [false, true, ["1", "1", "1"], []]);
check("CB 뜰 때 단추 상자 · 단추 글자 자리가 평소와 같다(밀림 0)", cbOn.layout, cb0.layout);
await ctrlUp();
const cbOff = await badgesOf("cb1");
await sleep(200);
const cbGone = await badgesOf("cb1");
check("CB 떼면 바로 사라진다 · 자리 그대로", [cbOff.shown, cbGone.op, cbGone.layout], [false, ["0", "0", "0"], cb0.layout]);
await ctrlDown();
await sleep(350);
const beforeBlur = (await badgesOf("cb1")).shown;
await ev(`(window.dispatchEvent(new Event('blur')), 1)`);
await sleep(50);
const afterBlur = (await badgesOf("cb1")).shown;
await ctrlDown({ autoRepeat: true });
await sleep(350);
check("CB Ctrl 을 누른 채 창 blur → 사라짐 · 돌아와 Ctrl 되풀이가 와도 다시 뜨지 않음", [beforeBlur, afterBlur, (await badgesOf("cb1")).shown], [true, false, false]);
await ctrlUp();
await ctrlDown();
await sleep(350);
await ev(`(Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }), document.dispatchEvent(new Event('visibilitychange')), delete document.hidden, 1)`);
await sleep(50);
check("CB 문서가 숨으면 사라짐", (await badgesOf("cb1")).shown, false);
await ctrlUp();
await ctrlDown();
await sleep(350);
await ev(`(() => { const i = document.createElement('input'); i.id = 'cb-out'; document.body.append(i); i.focus(); return 1; })()`);
await sleep(50);
const afterOut = (await badgesOf("cb1")).shown;
await ctrlUp();
await ctrlDown();
await sleep(350);
const outside = (await badgesOf("cb1")).shown;
await ctrlUp();
await ev(`(document.getElementById('cb-out')?.remove(), 1)`);
check("CB 포커스가 타일 밖으로 나가면 사라짐 · 타일 밖 칸에서 누른 Ctrl 은 뜨지 않음", [afterOut, outside], [false, false]);
await focusField();
await badgeShots("cb1", "perm");
await watchShown();
const KEY_C = { code: "KeyC", key: "c", modifiers: 2, windowsVirtualKeyCode: 67, nativeVirtualKeyCode: 67 };
await ctrlDown();
await sleep(30);
await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...KEY_C });
await send("Input.dispatchKeyEvent", { type: "keyUp", ...KEY_C });
await ctrlUp();
await sleep(100);
await ctrlDown();
await sleep(30);
await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...KEY_C });
await sleep(500);
await send("Input.dispatchKeyEvent", { type: "keyUp", ...KEY_C });
await sleep(100);
await ctrlUp();
check("CB 빠른 Ctrl+C · 길게 누른 Ctrl+C — 배지가 한 번도 뜨지 않음", await ev(`window.__cbSeen`), false);
c0 = await callCount();
await ctrlDown();
await sleep(30);
await ctrlKey("Digit2");
await ctrlUp();
check("CB 번호가 안 보이는 채(0.15초 전) Ctrl+2 = decide{deny} 그대로 · 배지 한 번도 안 뜸", [await decided(c0), await ev(`window.__cbSeen`)], [[["cb1", "deny", null, null]], false]);
await ev(`(window.__cbObs?.disconnect(), 1)`);
await resolve("cb1", "deny", CE);
await sleep(300);

await emit(CK_EDIT("ck1"), CE);
await cardUp("ck1");
check("CK 권한 카드 — 번호 1 · 2(배지 · aria-keyshortcuts) · 단추 글은 그대로", [await hintsOf("ck1"), (await cardButtons("ck1")).buttons], [["1", "2"], ["허용", "거절"]]);
await focusField();
await send("Input.insertText", { text: "쓰던 글" });
await shot("ck-perm-card.png");
c0 = await callCount();
await ctrlKey("Digit1");
check("CK 권한 Ctrl+1 = decide{allow} 하나 · 입력 칸 글 그대로 · 보내기 0", [await decided(c0), await fieldValue(), (await callsOf("chat_tile_send", c0)).length], [[["ck1", "allow", null, null]], "쓰던 글", 0]);
await resolve("ck1", "allow", CE);
await sleep(300);
check("CK 끝난 카드에는 번호 없음", await hintsOf("ck1"), []);

await emit(CK_EDIT("ck2"), CE);
await cardUp("ck2");
await focusField();
c0 = await callCount();
await ctrlKey("Digit3");
await ctrlKey("Digit1", { autoRepeat: true });
check("CK 늘 허용 단추가 없으면 Ctrl+3 은 아무 일 없음 · 누르고 있는 Ctrl+1(되풀이)도 결정 없음", await decided(c0), []);
for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, code: "Digit1", key: "1", ...(type === "keyDown" ? { text: "1" } : {}), windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 });
await sleep(250);
check("CK 맨 숫자 1 은 입력 칸에 글자로 들어갈 뿐", [await decided(c0), await fieldValue()], [[], "쓰던 글1"]);
await ctrlKey("Numpad2");
check("CK 숫자패드 Ctrl+2 = decide{deny} · 글 그대로", [await decided(c0), await fieldValue()], [[["ck2", "deny", null, null]], "쓰던 글1"]);
await resolve("ck2", "deny", CE);
await sleep(300);

await emit(CK_EDIT("ck3", { sessionAllow: { kind: "mode", detail: "acceptEdits" } }), CE);
await cardUp("ck3");
check("CK 늘 허용 단추가 있으면 번호 셋", await hintsOf("ck3"), ["1", "2", "3"]);
await shot("ck-perm-session.png");
await focusField();
c0 = await callCount();
await ctrlKey("Digit3");
check("CK Ctrl+3 = decide{allowSession}", await decided(c0), [["ck3", "allowSession", null, null]]);
await resolve("ck3", "allow", CE);
await sleep(300);
check("CK Ctrl+3 으로 답한 끝난 줄 = 허용함 · 이 대화에서 늘(단추와 같은 길)", (await doneText("ck3"))?.includes("허용함 · 이 대화에서 늘"), true);

// 대기 카드 둘 — 아래(가장 최근) 카드만 받는다 · 그것을 답하면 위 카드로 넘어간다
await emit(CK_EDIT("ck4a"), CE);
await emit(CK_EDIT("ck4b"), CE);
await cardUp("ck4b");
check("CK 대기 카드 둘 — 번호는 아래 카드에만", [await hintsOf("ck4a"), await hintsOf("ck4b")], [[], ["1", "2"]]);
await shot("ck-two-cards.png");
await focusField();
c0 = await callCount();
await ctrlKey("Digit1");
check("CK 대기 카드 둘 — Ctrl+1 은 아래 카드만 허용", await decided(c0), [["ck4b", "allow", null, null]]);
await resolve("ck4b", "allow", CE);
await sleep(300);
check("CK 아래 카드가 끝나면 위 카드가 번호를 받는다", await hintsOf("ck4a"), ["1", "2"]);
// 메뉴가 떠 있거나 포커스가 타일 밖이면 받지 않는다
await openModeMenu();
c0 = await callCount();
await ctrlKey("Digit1");
check("CK 모드 메뉴가 열린 동안 Ctrl+1 은 결정 없음", await decided(c0), []);
await key("Escape");
await ev(`(document.activeElement?.blur(), 1)`);
await sleep(200);
await ctrlKey("Digit1");
check("CK 포커스가 타일 밖이면 Ctrl+1 은 결정 없음", await decided(c0), []);
await focusField();
await ctrlKey("Digit2");
check("CK 위 카드 Ctrl+2 = deny", await decided(c0), [["ck4a", "deny", null, null]]);
await resolve("ck4a", "deny", CE);
await sleep(300);
await clearField();

// 질문 카드 — Ctrl+1 고름 · Ctrl+Enter [다음] · 덜 찬 Ctrl+Enter 는 아무 일 없음 · 여러 개 고르기는 켜고 끄기 · 선택지 수보다 큰 번호 없음
await emit({ t: "permission", requestId: "ckq", kind: "tool", title: "AskUserQuestion", detail: "", toolName: "AskUserQuestion", input: { questions: QS } }, CE);
await cardUp("ckq");
const ckq = () => evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-q-card="ckq"]'); if (!c) return 'null';
  return JSON.stringify({ count: c.querySelector('[data-chat-tile-q-count]')?.textContent.trim() ?? null, on: [...c.querySelectorAll('[data-chat-tile-q-option][aria-checked="true"]')].map((o) => o.dataset.chatTileQOption).join(',') }); })()`);
check("CK 질문 카드 — 선택지 번호 · [다음] ↵ ([답하지 않기] · [이전] · [답하기] 없음)", await hintsOf("ckq"), ["1", "2", "↵"]);
await focusField();
await badgeShots("ckq", "question");
// 뜬 뒤의 숫자 키 — 키는 그대로 먹고 배지는 뜬 채
await ctrlDown();
await sleep(350);
await ctrlKey("Digit2");
check("CB 뜬 뒤 Ctrl+2 = Green 고름 · 배지 그대로 뜬 채", [(await ckq()).on, (await badgesOf("ckq")).shown], ["Green", true]);
await ctrlUp();
c0 = await callCount();
await ctrlKey("Digit1");
check("CK 질문 Ctrl+1 = Red 고름(결정 없음)", [await ckq(), await decided(c0)], [{ count: "1 / 2", on: "Red" }, []]);
await shot("ck-question.png");
await ctrlKey("Enter");
check("CK 질문 Ctrl+Enter = [다음] · 번호는 둘째 질문 셋 + [답하기] ↵", [await ckq(), await hintsOf("ckq")], [{ count: "2 / 2", on: "" }, ["1", "2", "3", "↵"]]);
await ctrlKey("Enter");
await ctrlKey("Digit5");
check("CK 덜 찬 Ctrl+Enter · 선택지보다 큰 Ctrl+5 — 아무 일 없음", [await ckq(), await decided(c0)], [{ count: "2 / 2", on: "" }, []]);
await ctrlKey("Digit1");
await ctrlKey("Numpad3");
await ctrlKey("Digit1");
await ctrlKey("Digit1");
check("CK 여러 개 고르기 — Ctrl+1 · 숫자패드 3 · Ctrl+1 두 번(끄고 켬) = S,L", (await ckq()).on, "S,L");
await ctrlKey("NumpadEnter");
check("CK 마지막 질문 Ctrl+Enter = decide{answer} — 단추와 같은 답", await decided(c0), [["ckq", "answer", null, { "Which color?": "Red", "Which sizes?": "S, L" }]]);
await resolve("ckq", "allow", CE);
await sleep(300);

// 계획 카드 — Ctrl+1 승인 · Ctrl+2 계속 계획(고칠 점 칸의 글과 함께) · 번호는 뜻을 따라 2 · 1 순서로 보인다
await emit({ t: "permission", requestId: "ckp1", kind: "tool", title: "ExitPlanMode", detail: PLAN, toolName: "ExitPlanMode", input: { plan: PLAN, planFilePath: PLAN_PATH } }, CE);
await cardUp("ckp1");
check("CK 계획 카드 — 번호 [계획 승인] 1 · [계속 계획] 2(승인이 왼쪽)", await hintsOf("ckp1"), ["1", "2"]);
await shot("ck-plan-card.png");
await focusField();
await badgeShots("ckp1", "plan");
c0 = await callCount();
await ctrlKey("Digit1");
check("CK 계획 Ctrl+1 = decide{allow} · 글 없음", await decided(c0), [["ckp1", "allow", null, null]]);
await resolve("ckp1", "allow", CE);
await emit({ t: "permission", requestId: "ckp2", kind: "tool", title: "ExitPlanMode", detail: PLAN, toolName: "ExitPlanMode", input: { plan: PLAN } }, CE);
await cardUp("ckp2");
await ev(`document.querySelector('${L} [data-chat-tile-plan-card="ckp2"] [data-chat-tile-plan-feedback]').focus()`);
await send("Input.insertText", { text: "y" });
c0 = await callCount();
await ctrlKey("Digit2");
check("CK 계획 Ctrl+2(고칠 점 칸에서) = decide{deny, message:'y'}", await decided(c0), [["ckp2", "deny", "y", null]]);
await resolve("ckp2", "deny", CE);
await sleep(300);

// 밝은 테마 · 작은 타일(560×400) — 가장 긴 늘 허용 단추 · 낮은 질문 카드의 번호가 잘리지 않는다
const themeWas = await ev(`document.documentElement.dataset.theme ?? ''`);
await ev(`(document.documentElement.dataset.theme = 'light', 1)`);
await emit(CK_EDIT("ckl", { sessionAllow: { kind: "rules", detail: "Bash(npm test:*)" } }), CE);
await cardUp("ckl");
await shot("ck-perm-session-light.png");
await focusField();
await ctrlKey("Digit2");
await resolve("ckl", "deny", CE);
await ev(`(${JSON.stringify(themeWas)} ? (document.documentElement.dataset.theme = ${JSON.stringify(themeWas)}) : delete document.documentElement.dataset.theme, 1)`);
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
const btnFits = (id) =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="${id}"]'); return JSON.stringify([...c.querySelectorAll('[data-key-hint]')].map((b) => { const B = b.getBoundingClientRect(); const s = getComputedStyle(b, '::before');
    return b.scrollWidth <= b.clientWidth + 1 && B.width >= parseFloat(s.width) + 20; })); })()`);
await emit(CK_EDIT("cks", { sessionAllow: { kind: "rules", detail: "Bash(echo:*), Bash(npm run check:*)" } }), CE);
await cardUp("cks");
await sleep(400);
check("CK 작은 타일 — 늘 허용 카드 번호 셋 · 단추가 카드 안 · 단추 글이 넘치지 않는다", [await hintsOf("cks"), (await cardButtons("cks")).inside, await btnFits("cks")], [["1", "2", "3"], true, [true, true, true]]);
await shot("ck-small-session.png");
await focusField();
await ctrlKey("Digit2");
await resolve("cks", "deny", CE);
await emit({ t: "permission", requestId: "cksq", kind: "tool", title: "AskUserQuestion", detail: "", toolName: "AskUserQuestion",
  input: { questions: [{ question: "Which one of these many options?", header: "Pick", multiSelect: false, options: Array.from({ length: 11 }, (_, i) => ({ label: `option ${i + 1}`, description: "a description line for this option" })) }] } }, CE);
await cardUp("cksq");
await sleep(400);
const tightQ = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-q-card="cksq"]'); const o = c.querySelector('[data-chat-tile-q-option="option 1"]'); const O = o.getBoundingClientRect(); const a = getComputedStyle(o, '::before');
  return JSON.stringify({ tight: c.hasAttribute('data-tight'), oneLine: O.height < 30, fits: o.scrollWidth <= o.clientWidth + 1, hint: parseFloat(a.width) >= 15.5 }); })()`);
check("CK 낮은 질문 카드(data-tight) — 선택지 한 줄 · 번호 배지 · 10번째부터 번호 없음", [tightQ, (await hintsOf("cksq")).length], [{ tight: true, oneLine: true, fits: true, hint: true }, 10]);
await shot("ck-small-question.png");
await focusField();
await ctrlDown();
await sleep(350);
check("CB 낮은 질문 카드 — 배지가 몸(overflow)에 잘리지 않는다", (await badgesOf("cksq")).clipped, []);
await cardShot("cksq", "cb-small-question-dark.png");
await ctrlUp();
c0 = await callCount();
await ctrlKey("Digit9");
await ctrlKey("Enter");
check("CK 낮은 질문 카드 — Ctrl+9 = 아홉째 고름 → Ctrl+Enter = 답", await decided(c0), [["cksq", "answer", null, { "Which one of these many options?": "option 9" }]]);
await resolve("cksq", "allow", CE);
await emit({ t: "turnEnded", turn: "ck", outcome: "ok", message: null }, CE);
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
check("CK 예외 0", errors.slice(), []);

await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);

// ㊵ E4 Codex — 칩 하나(Plan 이면 Plan · 아니면 권한 이름) · 풍선 하나에 작업 모드 둘 + 실행 권한 넷 · 축마다 따로 · 고른 뒤에도 열림
spec = await openChatTile("codex", { permMode: null, cliMode: { mode: "readOnly", choices: CODEX_PERMS }, cliCollab: { mode: "default", choices: COLLAB } });
const CX = spec.chat.chatId;
const NEXT = "다음 메시지부터 적용됩니다";
const cxChipOf = (collab, perm, text, warm, hint) => ({ mode: collab === "plan" ? "plan" : perm, collab, perm, foreign: "false", text, title: `${collab === "plan" ? "Plan" : "Default"} · ${({ auto: "Ask", autoReview: "Auto", fullAccess: "Full Access", readOnly: "Read Only" })[perm]} · ${NEXT}`,
  aria: `작업 모드 ${collab === "plan" ? "Plan" : "Default"}, 실행 권한 ${({ auto: "Ask", autoReview: "Auto", fullAccess: "Full Access", readOnly: "Read Only" })[perm]} — 바꾸기`, warm, hint, disabled: false });
check("㊵ E4 Codex 칩 = Read Only · 말풍선 · aria 에 두 축", await codexChip(), cxChipOf("default", "readOnly", "Read Only", false, false));
check("㊵ E4 Codex 칩은 하나 · Claude 칩 없음", await ev(`document.querySelectorAll('${L} [data-chat-tile-mode-chip]').length === 1 && !!document.querySelector('${L} [data-chat-tile-codex-chip]')`), true);
await openModeMenu();
check("㊵ E4 Codex 풍선 — dialog · 작업 모드 둘(Default 고름) · 권한 넷(영어 이름 · 짧은 설명)", [
  await ev(`document.querySelector('[data-chat-tile-codex-menu]')?.getAttribute('role') ?? null`),
  await collabSegs(),
  await menuRows(),
  await ev(`[...document.querySelectorAll('[data-chat-tile-codex-menu] [data-chat-tile-mode] .cxm-word')].map((w) => w.textContent.trim()).join(' · ')`),
  await evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-codex-menu] [data-chat-tile-mode] .cxm-desc')].map((d) => d.textContent.replace(/\\s+/g, ' ').trim()))`),
  await ev(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-mode][aria-checked="true"]')?.dataset.chatTileMode ?? null`)],
  ["dialog", [["default", "true", null], ["plan", "false", null]], CODEX_PERMS, "Ask · Auto · Full Access · Read Only",
    ["폴더 밖 쓰기 · 네트워크 · 위험한 명령은 실행 전에 묻습니다", "승인이 필요한 요청은 자동 검토가 대신 판단합니다", "묻지 않고 폴더 밖 · 네트워크까지 실행합니다", "읽기 · 조회만 하고, 변경은 승인을 요청합니다"], "readOnly"]);
await shot("e4-mode-menu-codex.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-mode="auto"]')`);
await sleep(300);
check("㊵ E4 [Ask] = set_perm_mode{mode:auto} 만 · 풍선 그대로", [(await callsOf("chat_tile_set_perm_mode", c0)).map((a) => [keysOf(a), a.chat === CX, a.mode]), (await callsOf(COLLAB_CMD, c0)).length, await ev(`!!document.querySelector('[data-chat-tile-codex-menu]')`)],
  [[[["chat", "epoch", "mode"], true, "auto"]], 0, true]);
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-collab="plan"]')`);
await sleep(300);
check("㊵ E4 [Plan] = set_collab_mode{mode:plan} 만 · 권한은 그대로 · 풍선 그대로", [(await callsOf(COLLAB_CMD, c0)).map((a) => [keysOf(a), a.chat === CX, a.mode]), (await callsOf("chat_tile_set_perm_mode", c0)).length, await ev(`!!document.querySelector('[data-chat-tile-codex-menu]')`)],
  [[[["chat", "epoch", "mode"], true, "plan"]], 0, true]);
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-mode="fullAccess"]')`);
await waitFor(`!!document.querySelector('[data-confirm-dialog] [data-confirm-choice="Ok"]')`, 2000);
check("㊵ E4 위험 확인 전에는 권한을 바꾸지 않는다", (await callsOf("chat_tile_set_perm_mode", c0)).length, 0);
await clickAt(`document.querySelector('[data-confirm-dialog] [data-confirm-choice="Ok"]')`);
await sleep(300);
check("㊵ E4 이어서 [Full Access] = set_perm_mode{mode:fullAccess}", (await callsOf("chat_tile_set_perm_mode", c0)).map((a) => a.mode), ["fullAccess"]);
await emit({ t: "cliCollab", mode: "plan", choices: COLLAB, chosen: "plan" }, CX);
await emit({ t: "cliMode", mode: "fullAccess", choices: CODEX_PERMS, chosen: "fullAccess" }, CX);
await sleep(300);
check("㊵ E4 Plan + Full Access → 칩 글은 Plan · 테두리 표지 · 말풍선 · aria 에 Full Access", await codexChip(), cxChipOf("plan", "fullAccess", "Plan", false, true));
await shot("e4-codex-plan-full.png");
check("㊵ E4 확인 뒤 풍선 닫힘 · 칩에 포커스", [await ev(`!document.querySelector('[data-chat-tile-codex-menu]')`), await ev(`document.activeElement?.hasAttribute('data-chat-tile-codex-chip') ?? false`)], [true, true]);
await emit({ t: "cliCollab", mode: "default", choices: COLLAB, chosen: "default" }, CX);
await sleep(300);
check("㊵ E4 Default + Full Access → 칩 Full Access(채운 강조 면)", await codexChip(), cxChipOf("default", "fullAccess", "Full Access", true, false));
await shot("e4-codex-full.png");
// 키보드 — 칩에서 ↑ 로 열고 방향키는 포커스만(고르기 없음) · 바깥 누름으로 닫힘
await ev(`(document.querySelector('${L} [data-chat-tile-codex-chip]').focus(), 1)`);
c0 = await callCount();
await key("ArrowUp");
await waitFor(`!!document.querySelector('[data-chat-tile-codex-menu]')`, 2000);
await sleep(200);
check("㊵ E4 ↑ → 풍선 · 고른 작업 모드에 포커스", await ev(`document.activeElement?.dataset.chatTileCollab ?? null`), "default");
await key("ArrowRight");
await sleep(150);
check("㊵ E4 → 는 포커스만 옮긴다(고르기 0)", [await ev(`document.activeElement?.dataset.chatTileCollab ?? null`), (await callsOf(COLLAB_CMD, c0)).length, (await callsOf("chat_tile_set_perm_mode", c0)).length], ["plan", 0, 0]);
await clickAt(`document.querySelector('${L} [data-flip-input]')`);
await sleep(200);
check("㊵ E4 바깥 누름 → 닫힘", await ev(`!document.querySelector('[data-chat-tile-codex-menu]')`), true);
// Plan 을 알리지 않은 Codex — Plan 칸은 흐리고 눌러도 보내지 않는다
await emit({ t: "cliCollab", mode: "default", choices: ["default"], chosen: "default" }, CX);
await sleep(200);
await openModeMenu();
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-collab="plan"]')`);
await sleep(200);
check("㊵ E4 Plan 못 씀 → 흐린 칸 · 안내 · 보내기 0", [await collabSegs(), await ev(`!!document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-plan-off]')`), (await callsOf(COLLAB_CMD, c0)).length],
  [[["default", "true", null], ["plan", "false", "true"]], true, 0]);
await key("Escape");
await emit({ t: "cliCollab", mode: "default", choices: COLLAB, chosen: "default" }, CX);
await emit({ t: "cliMode", mode: "custom", choices: CODEX_PERMS }, CX);
await sleep(200);
check("㊵ E4 Codex custom → Custom (사용자 설정) 표지", [(await codexChip()).text, (await codexChip()).foreign], ["Custom (사용자 설정)", "true"]);
await openModeMenu();
check("㊵ E4 custom 풍선 — 표지 줄 + 고르는 줄 넷 · 체크 없음", [await ev(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-mode-foreign]')?.dataset.chatTileModeForeign ?? null`), await menuRows(),
  await ev(`!document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-mode][aria-checked="true"]')`)], ["custom", CODEX_PERMS, true]);
await shot("e4-mode-foreign-codex.png");
await key("Escape");
await emit({ t: "cliMode", mode: "auto", choices: CODEX_PERMS, chosen: "auto" }, CX);

// ㊶ E9 Codex apply_patch 명령 카드 — diff 가 위 · 실제 명령 전체가 밑 · 늘 허용 없음
await emit({ t: "turnStarted", turn: "e9" }, CX);
await emit({ t: "permission", requestId: "pp1", kind: "command", title: "apply_patch", detail: "", toolName: "commandExecution",
  input: { command: PATCH_CMD, cwd: "C:\\src\\proj", reason: "파일을 고칩니다", patch: PATCH, patchKind: "applyPatch", files: ["src/a.ts"] } }, CX);
await cardUp("pp1");
const patchCard = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="pp1"]'); const d = c.querySelector('[data-chat-tile-perm-patch]'); const p = c.querySelector('[data-chat-tile-perm-command]');
  return JSON.stringify({ files: c.querySelector('[data-chat-tile-perm-patch-files]')?.textContent.trim() ?? null, rows: [...(d?.querySelectorAll('.row') ?? [])].filter((r) => r.dataset.op === '+' || r.dataset.op === '-').map((r) => r.dataset.op + r.querySelector('.txt').textContent),
    label: c.querySelector('[data-chat-tile-perm-patch-command]')?.textContent.trim() ?? null, below: !!(d && p && (d.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING)), command: p?.textContent ?? null,
    buttons: [...c.querySelectorAll('[data-chat-tile-perm-actions] button')].map((b) => b.textContent.trim()) }); })()`);
check("㊶ E9 apply_patch 카드 — 파일 · diff 줄 · '실제 명령' 이름표 · 명령 전체가 diff 밑 · 단추 둘", patchCard,
  { files: "src/a.ts", rows: ["-const old = 1;", "+const neu = 2;"], label: "실제 명령", below: true, command: PATCH_CMD, buttons: ["허용", "거절"] });
await shot("e9-patch-command.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="pp1"] [data-chat-tile-allow]')`);
await resolve("pp1", "allow", CX);
await emit({ t: "permission", requestId: "pp2", kind: "fileChange", title: "src/b.ts", detail: "", toolName: "fileChange",
  input: { files: ["src/b.ts"], patch: "--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1,2 +1,2 @@\n keep\n-gone\n+came", patchKind: "unified", reason: "rename" } }, CX);
await cardUp("pp2");
pc = await permCard("pp2");
check("㊶ E9 fileChange(unified) 카드 — diff 줄 · 명령 이름표 없음", [pc.kind, pc.diff.filter((r) => /^[-+ ]/.test(r)), await ev(`!document.querySelector('${L} [data-chat-tile-perm="pp2"] [data-chat-tile-perm-patch-command]')`)],
  ["patch", [" keep", "-gone", "+came"], true]);
await shot("e9-patch-filechange.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="pp2"] [data-chat-tile-deny]')`);
await resolve("pp2", "deny", CX);
// Codex 명령의 늘 허용 = 같은 명령만
await emit({ t: "permission", requestId: "pc1", kind: "command", title: "npm test", detail: "", toolName: "commandExecution", input: { command: "npm test", cwd: "C:\\src\\proj" }, sessionAllow: { kind: "command", detail: "npm test" } }, CX);
await cardUp("pc1");
check("㊶ E5 Codex kind command — 셋째 = 같은 명령은 늘", (await cardButtons("pc1")).buttons, ["허용", "거절", SESSION_LABEL.command]);
await shot("e5-session-command.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-perm-session="command"]')`);
await sleep(300);
check("㊶ E5 Codex 늘 허용 = decide{allowSession} 결정 낱말만", (await callsOf("chat_tile_decide", c0)).map((a) => [keysOf(a).length, a.decision, a.message, a.answers]), [[6, "allowSession", null, null]]);
await resolve("pc1", "allow", CX);
// Codex 질문 — 하나 고르기만 · 직접 쓰기는 isOther 일 때만 · 답 열쇠는 질문 글(서버가 id 로 바꾼다)
await emit({ t: "permission", requestId: "cq1", kind: "tool", title: "request_user_input", detail: "Which env?", toolName: "request_user_input",
  input: { questions: [{ id: "env", header: "Env", question: "Which env?", isOther: true, isSecret: false, options: [{ label: "dev", description: "local" }, { label: "prod", description: "live" }] },
    { id: "go", header: "Go", question: "Proceed?", isOther: false, isSecret: false, options: [{ label: "yes" }, { label: "no" }] }] } }, CX);
await cardUp("cq1");
check("㊶ Codex 질문 — 첫 질문 직접 쓰기 있음(isOther) · radio", [await ev(`!!document.querySelector('${L} [data-chat-tile-q-card="cq1"] [data-chat-tile-q-other]')`),
  await ev(`[...document.querySelectorAll('${L} [data-chat-tile-q-card="cq1"] [data-chat-tile-q-option]')].map((o) => o.getAttribute('role')).join(',')`)], [true, "radio,radio"]);
await ev(`document.querySelector('${L} [data-chat-tile-q-card="cq1"] [data-chat-tile-q-other]').focus()`);
await send("Input.insertText", { text: "staging" });
await shot("e8-codex-question.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-q-next]')`);
check("㊶ Codex 둘째 질문 — isOther 거짓 → 직접 쓰기 없음", await ev(`!document.querySelector('${L} [data-chat-tile-q-card="cq1"] [data-chat-tile-q-other]')`), true);
await clickAt(`document.querySelector('${L} [data-chat-tile-q-option="no"]')`);
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-q-card="cq1"] [data-chat-tile-q-answer]')`);
await sleep(300);
check("㊶ Codex 질문 [답하기] = answers{질문 글: 답}", (await callsOf("chat_tile_decide", c0)).map((a) => [a.decision, a.answers]), [["answer", { "Which env?": "staging", "Proceed?": "no" }]]);
await resolve("cq1", "allow", CX);

// ㊷ E10 Codex 계획 글 덩어리 — 단추 없음 · 끝나면 안내 줄
await emit({ t: "textDelta", item: "i1#plan", text: "## 계획\n\n1. 첫 단계\n" }, CX);
await sleep(300);
const planBlock = () => evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-plan-block]'); return b ? JSON.stringify({ streaming: b.dataset.streaming, h2: b.querySelector('h2')?.textContent.trim() ?? null, buttons: b.querySelectorAll('button').length, hint: !!b.querySelector('[data-chat-tile-plan-hint]'), assistant: [...document.querySelectorAll('${L} [data-item="assistant"]')].some((x) => x.textContent.includes('첫 단계')) }) : 'null'; })()`);
check("㊷ E10 plan delta → 계획 덩어리(흐르는 중 · 안내 없음 · 보통 답 말풍선 아님)", await planBlock(), { streaming: "true", h2: "계획", buttons: 0, hint: false, assistant: false });
await emit({ t: "text", item: "i1#plan", text: "## 계획\n\n1. 첫 단계\n2. 둘째 단계" }, CX);
await sleep(300);
check("㊷ E10 plan 끝 · 모드가 Plan 이 아님 → 안내 줄 없음", await planBlock(), { streaming: "false", h2: "계획", buttons: 0, hint: false, assistant: false });
await emit({ t: "cliCollab", mode: "plan", choices: COLLAB, chosen: "plan" }, CX);
await sleep(300);
check("㊷ E10 작업 모드 Plan → 안내 줄 · 단추 없음", await planBlock(), { streaming: "false", h2: "계획", buttons: 0, hint: true, assistant: false });
await shot("e10-codex-plan-block.png");
await emit({ t: "turnEnded", turn: "e9", outcome: "ok", message: null }, CX);
await sleep(600);
check("E 예외 0", errors.slice(), []);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);
await ev(`(window.__ctSnap = null, 1)`);

// ═══ F. 턴이 끝난 뒤 — 답한 계획 · 늘 허용 흔적 · Codex 계획 · 새 파일 diff · 긴 규칙 · 질문 안내 ═══════════════════
errors.length = 0;
/** 계획 덩어리 읽기 — 꼬리 · 기록 둘 다 */
const planBlocks = () =>
  evj(`JSON.stringify([...document.querySelectorAll('${L} [data-chat-tile-plan-block]')].map((b) => ({ h2: b.querySelector('h2')?.textContent.trim() ?? null, body: b.dataset.hasBody,
    outcome: b.dataset.chatTilePlanOutcome, file: b.querySelector('[data-chat-tile-plan-file]')?.textContent.includes('const-heron.md') ?? false,
    feedback: b.querySelector('[data-chat-tile-plan-feedback-done]')?.textContent.trim() ?? null, hint: !!b.querySelector('[data-chat-tile-plan-hint]'), record: !!b.closest('[data-item="card"]') })))`);

// F1 Claude — 고친 계획을 승인한 턴: 꼬리의 끝난 카드도 · 기록으로 바뀐 뒤에도 사람이 본 글 · 결과가 그 자리에 남는다
spec = await openChatTile("claude", { permMode: "plan", cliMode: { mode: "plan", choices: CLAUDE3 } });
const CF = spec.chat.chatId;
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: "3a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d" }, CF);
const F0 = await nowMs();
await emit({ t: "turnStarted", turn: "f1" }, CF);
const PLAN_C = "## const c 추가\n\n1. `const c = 0;` 를 넣는다";
const PLAN_D = "## const d 추가\n\n1. `const d = 0;` 를 넣는다";
const PF = "C:\\Users\\h\\.claude\\plans\\const-heron.md";
await emit({ t: "permission", requestId: "f-p1", kind: "tool", title: "ExitPlanMode", detail: PLAN_C, toolName: "ExitPlanMode", input: { plan: PLAN_C, planFilePath: PF } }, CF);
await cardUp("f-p1");
await ev(`document.querySelector('${L} [data-chat-tile-plan-card="f-p1"] [data-chat-tile-plan-feedback]').focus()`);
await send("Input.insertText", { text: "c 대신 d 로" });
await clickAt(`document.querySelector('${L} [data-chat-tile-plan-card="f-p1"] [data-chat-tile-plan-keep]')`);
await resolve("f-p1", "deny", CF);
await sleep(300);
const F1 = await nowMs();
await sleep(30);
await emit({ t: "permission", requestId: "f-p2", kind: "tool", title: "ExitPlanMode", detail: PLAN_D, toolName: "ExitPlanMode", input: { plan: PLAN_D, planFilePath: PF } }, CF);
await cardUp("f-p2");
await clickAt(`document.querySelector('${L} [data-chat-tile-plan-card="f-p2"] [data-chat-tile-plan-approve]')`);
await resolve("f-p2", "allow", CF);
await sleep(300);
const liveBlocks = [
  { h2: "const c 추가", body: "true", outcome: "kept", file: true, feedback: "고칠 점c 대신 d 로", hint: false, record: false },
  { h2: "const d 추가", body: "true", outcome: "approved", file: true, feedback: null, hint: false, record: false },
];
check("F1 꼬리 — 답한 계획 둘이 그 자리에 계획 덩어리(본 글 · 결과 · 고칠 점)", await planBlocks(), liveBlocks);
// F6 · F4 폴더 밖 읽기의 늘 허용 — 단추 글은 줄이고(끝을 남김) 툴팁은 원래 규칙 · 누른 흔적은 턴 뒤에도
const RULE = "Read(//c/Users/h/AppData/Roaming/aynx-dev/attachments/0ad9a153eab8fe73eb597ca3a5088ff88a99719acb25a0cd93c1e869616b9ac2/**)";
const F2 = await nowMs();
await emit({ t: "permission", requestId: "f-s1", kind: "tool", title: "Read", detail: "", toolName: "Read", input: { file_path: "C:\\Users\\h\\AppData\\Roaming\\aynx-dev\\attachments\\0ad9\\memo.txt" }, sessionAllow: { kind: "rules", detail: RULE } }, CF);
await cardUp("f-s1");
const sessBtn = await evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-perm-session="rules"]'); const r = b.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(b).lineHeight) || 18;
  return JSON.stringify({ text: b.textContent.trim(), title: (b.title || b.dataset.tip || '').split('\\n')[0], lines: Math.round((r.height - 8) / lh) }); })()`);
check("F6 긴 규칙 — 단추 글은 줄임(16진 이름 · 가운데) · 끝(/**)은 남김 · 한두 줄 · 툴팁은 원래 규칙",
  [sessBtn.text.includes("0ad9a153…") && !sessBtn.text.includes("0ad9a153eab8") && sessBtn.text.includes("/**)"), sessBtn.lines <= 2, sessBtn.title.includes(RULE)], [true, true, true]);
await shot("f6-session-rule-short.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-perm-session="rules"]')`);
await sleep(300);
check("F6 누르면 결정 낱말만 — 규칙 글은 싣지 않는다", (await callsOf("chat_tile_decide", c0)).map((a) => [a.decision, a.message, JSON.stringify(a).includes("attachments")]), [["allowSession", null, false]]);
await resolve("f-s1", "allow", CF);
await sleep(300);
check("F4 꼬리에 카드가 있는 동안은 흔적 줄을 겹쳐 그리지 않는다", await ev(`document.querySelectorAll('${L} [data-chat-tile-trace]').length`), 0);
// 기록 — CLI 기록의 계획 줄은 본문을 모르거나(첫 호출 input:{}) 낡은 입력(앞 계획)을 실었다
const F3 = await nowMs();
await setRecord([
  rec("user", "main.ts 에 const c 를 넣는 계획을 세워 줘", F0),
  rec("tool", null, F0 + 1, { tool: tool("ExitPlanMode", null, "c 대신 d 로", { error: true, denied: true }), plan: { file: PF, outcome: "kept", feedback: "c 대신 d 로" } }),
  rec("tool", null, F1 + 1, { tool: tool("ExitPlanMode", '{"plan":"## const c 추가 (낡은 입력)"}', "User has approved your plan."), plan: { file: PF, outcome: "approved" } }),
  rec("tool", null, F2 + 1, { tool: tool("Read", '{"file_path":"memo.txt"}', "attach-test") }),
  rec("assistant", "`main.ts` 에 `const d = 0;` 을 넣었습니다.", F3),
]);
await emit({ t: "turnEnded", turn: "f1", outcome: "ok", message: null }, CF);
await waitFor(`document.querySelectorAll('${L} [data-item="card"] [data-chat-tile-plan-block]').length === 2`, 6000);
await sleep(400);
check("F1 턴 뒤(기록) — 계획 둘이 같은 자리에 사람이 본 글 · 결과 · 고칠 점으로", await planBlocks(),
  liveBlocks.map((b) => ({ ...b, record: true })));
check("F1 턴 뒤 — 낡은 입력 글 · ExitPlanMode 도구 줄이 보이지 않는다", [await ev(`document.querySelector('${L}').textContent.includes('낡은 입력')`), await ev(`document.querySelectorAll('${L} [data-tool="ExitPlanMode"]').length`)], [false, 0]);
const trace = await evj(`(() => { const t = document.querySelector('${L} [data-chat-tile-trace]'); return t ? JSON.stringify({ kind: t.dataset.chatTileTrace, text: t.textContent.trim(), title: t.title, inNote: !!t.closest('[data-item="note"]') }) : 'null'; })()`);
check("F4 턴 뒤 — 늘 허용 흔적 한 줄(무엇을 · 줄인 글 · 툴팁 원래 규칙)", [trace.kind, trace.text.startsWith("이 대화에서 늘 허용함:"), trace.text.includes("/**)"), trace.title.includes(RULE), trace.inNote], ["rules", true, true, true, true]);
await shot("f1-plan-after-turn.png");
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);

// F1b 기록만 있는 대화(다시 연 타일) — 믿을 본문이 없으면 경로 · 결과만 · 흔적은 지어내지 않는다
spec = await openChatTile("claude", { permMode: null, cliMode: { mode: "default", choices: CLAUDE3 } });
const CF2 = spec.chat.chatId;
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: "4b2c3d4e-5f60-4b7c-8d9e-0f1a2b3c4d5e" }, CF2);
const G0 = await nowMs();
await setRecord([
  rec("user", "계획", G0 - 5000),
  rec("tool", null, G0 - 4000, { tool: tool("ExitPlanMode", null, "c 대신 d 로", { error: true, denied: true }), plan: { file: PF, outcome: "kept", feedback: "c 대신 d 로" } }),
  rec("tool", null, G0 - 3000, { tool: tool("ExitPlanMode", '{"plan":"## 낡은 입력"}', "User has approved your plan."), plan: { body: "## 승인된 계획\n\n1. d", file: PF, outcome: "approved" } }),
  rec("tool", null, G0 - 2000, { tool: tool("Read", '{"file_path":"memo.txt"}', "x") }),
]);
await emit({ t: "turnStarted", turn: "g1" }, CF2);
await emit({ t: "turnEnded", turn: "g1", outcome: "ok", message: null }, CF2);
await waitFor(`document.querySelectorAll('${L} [data-item="card"] [data-chat-tile-plan-block]').length === 2`, 6000);
await sleep(300);
check("F1b 기록만 — 본문 없는 계획은 경로 · 결과 · 고칠 점만 · 승인 본문은 기록의 승인 글 · 낡은 입력 없음 · 흔적 없음",
  [await planBlocks(), await ev(`document.querySelector('${L}').textContent.includes('낡은 입력')`), await ev(`document.querySelectorAll('${L} [data-chat-tile-trace]').length`)],
  [[{ h2: null, body: "false", outcome: "kept", file: true, feedback: "고칠 점c 대신 d 로", hint: false, record: true },
    { h2: "승인된 계획", body: "true", outcome: "approved", file: true, feedback: null, hint: false, record: true }], false, 0]);
await shot("f1b-plan-record-only.png");
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);

// F2 Codex 계획 — 턴 뒤 · 기록에서도 계획 덩어리 · 안내 줄은 지금 Plan 일 때 마지막 덩어리에만
spec = await openChatTile("codex", { permMode: null, cliMode: { mode: "auto", choices: CODEX_PERMS }, cliCollab: { mode: "plan", choices: COLLAB } });
const CXF = spec.chat.chatId;
await emit({ t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6.2-astra", models: [], efforts: {}, conversationId: "01a21e84-57cc-76a1-8a1a-a12687c1e036" }, CXF);
const H0 = await nowMs();
await emit({ t: "turnStarted", turn: "h1" }, CXF);
await emit({ t: "textDelta", item: "h1#plan", text: "## 둘째 계획\n\n1. 맨 아래에 넣는다" }, CXF);
await emit({ t: "text", item: "h1#plan", text: "## 둘째 계획\n\n1. 맨 아래에 넣는다" }, CXF);
await sleep(300);
check("F2 꼬리 — 계획 덩어리 · Plan 이라 안내 줄", await planBlocks(), [{ h2: "둘째 계획", body: "true", outcome: "", file: false, feedback: null, hint: true, record: false }]);
await setRecord([
  rec("user", "계획 세워", H0 - 9000),
  rec("assistant", "## 첫 계획\n\n1. 맨 위에 넣는다", H0 - 8000, { plan: {} }),
  rec("user", "다시", H0 - 1000),
  rec("assistant", "## 둘째 계획\n\n1. 맨 아래에 넣는다", H0 + 10, { plan: {} }),
]);
await emit({ t: "turnEnded", turn: "h1", outcome: "ok", message: null }, CXF);
await waitFor(`document.querySelectorAll('${L} [data-item="card"] [data-chat-tile-plan-block]').length === 2`, 6000);
await sleep(600);
const codexAfter = [
  { h2: "첫 계획", body: "true", outcome: "", file: false, feedback: null, hint: false, record: true },
  { h2: "둘째 계획", body: "true", outcome: "", file: false, feedback: null, hint: true, record: true },
];
check("F2 턴 뒤(기록) — 보통 답 말풍선이 아니라 계획 덩어리 · 안내 줄은 마지막 덩어리 하나", [await planBlocks(), await ev(`[...document.querySelectorAll('${L} [data-item="assistant"]')].some((x) => x.textContent.includes('계획'))`)], [codexAfter, false]);
await shot("f2-codex-plan-after-turn.png");
await emit({ t: "cliCollab", mode: "default", choices: COLLAB, chosen: "default" }, CXF);
await sleep(300);
check("F2 작업 모드를 Default 로 → 안내 줄 없음(덩어리는 그대로)", (await planBlocks()).map((b) => [b.h2, b.hint]), [["첫 계획", false], ["둘째 계획", false]]);

// F3 Codex 새 파일 승인 카드 — 모든 줄 + · 경로는 머리에 한 번 · 긴 줄은 감싼다(가로 스크롤 없음)
const NEW_PATH = "C:\\Users\\h\\AppData\\Local\\Temp\\proj\\x2.txt";
const LONG_LINE = "two " + "long-content-".repeat(30);
await emit({ t: "turnStarted", turn: "h2" }, CXF);
await emit({ t: "permission", requestId: "f-new", kind: "fileChange", title: NEW_PATH, detail: "", toolName: "fileChange",
  input: { files: [NEW_PATH], patch: `@@ -0,0 +1,2 @@\n+two\n+${LONG_LINE}\n`, patchKind: "unified" } }, CXF);
await cardUp("f-new");
const newCard = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-perm="f-new"]'); const d = c.querySelector('[data-chat-tile-perm-diff]');
  const rows = [...d.querySelectorAll('.row')];
  return JSON.stringify({ files: c.querySelector('[data-chat-tile-perm-patch-files]')?.textContent.trim() ?? null, ops: rows.map((r) => r.dataset.op),
    pathRow: rows.some((r) => r.textContent.includes('x2.txt')), hscroll: d.scrollWidth > d.clientWidth + 1, wrapped: rows[2].getBoundingClientRect().height > rows[1].getBoundingClientRect().height * 1.5,
    green: getComputedStyle(rows[1]).backgroundColor !== 'rgba(0, 0, 0, 0)' }); })()`);
check("F3 새 파일 — 머리에 경로 한 번 · 줄은 hunk 뒤 모두 + · 경로 줄 없음 · 가로 스크롤 없음 · 긴 줄 감쌈 · 더한 줄 색",
  newCard, { files: NEW_PATH, ops: ["hunk", "+", "+"], pathRow: false, hscroll: false, wrapped: true, green: true });
await shot("f3-codex-new-file.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="f-new"] [data-chat-tile-deny]')`);
await resolve("f-new", "deny", CXF);
await emit({ t: "turnEnded", turn: "h2", outcome: "ok", message: null }, CXF);
await sleep(600);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);

// F7 질문 카드 — 하나뿐인 질문도 왜 [답하기]가 흐린지 · 낮은 타일에서 선택지가 더 보인다
spec = await openChatTile("claude", { permMode: null, cliMode: { mode: "default", choices: CLAUDE3 } });
const CQ = spec.chat.chatId;
const Q4 = { question: "동, 서, 남, 북 중 하나를 골라 주세요.", header: "방향 선택", multiSelect: false,
  options: ["동", "서", "남", "북"].map((label) => ({ label, description: `${label}쪽 방향입니다 — 한 줄 설명이 조금 길게 이어집니다` })) };
await emit({ t: "turnStarted", turn: "q1" }, CQ);
await emit({ t: "permission", requestId: "f-q1", kind: "tool", title: "AskUserQuestion", detail: Q4.question, toolName: "AskUserQuestion", input: { questions: [Q4] } }, CQ);
await cardUp("f-q1");
const qState = () => evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-q-card="f-q1"]'); return JSON.stringify({ missing: c.querySelector('[data-chat-tile-q-missing]')?.textContent.trim() ?? null, answer: c.querySelector('[data-chat-tile-q-answer]').disabled }); })()`);
check("F7a 하나뿐인 질문 — 고르기 전 [답하기] 흐림 + 이유 줄", await qState(), { missing: "1번 질문에 답해 주세요", answer: true });
await clickAt(`document.querySelector('${L} [data-chat-tile-q-option="북"]')`);
check("F7a 고르면 이유 줄 걷힘 · [답하기] 켜짐", await qState(), { missing: null, answer: false });
// 낮은 타일 — 위아래로 나눈 타일의 높이(창 400)
await send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(700);
const qSmall = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-q-card="f-q1"]'); const b = c.querySelector('[data-chat-tile-perm-body]').getBoundingClientRect();
  const seen = [...c.querySelectorAll('[data-chat-tile-q-option]')].filter((o) => { const r = o.getBoundingClientRect(); return r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5; }).length;
  const body = c.querySelector('[data-chat-tile-perm-body]');
  return JSON.stringify({ tight: c.hasAttribute('data-tight'), seen, scrolls: body.scrollHeight > body.clientHeight + 1 }); })()`);
// 입력 칸이 남아 카드 높이가 준다 — 보이는 선택지는 둘 · 나머지는 카드 몸을 굴려 닿는다
check("F7b 낮은 타일 — 촘촘한 꼴 · 선택지 둘 이상 보임 · 나머지는 카드 몸이 구름 · 단추 줄 보임", [qSmall.tight, qSmall.seen >= 2, qSmall.scrolls, (await actionsSeen("f-q1")).actions], [true, true, true, true]);
await shot("f7-question-small.png");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await clickAt(`document.querySelector('${L} [data-chat-tile-q-card="f-q1"] [data-chat-tile-q-decline]')`);
await resolve("f-q1", "deny", CQ);
await emit({ t: "turnEnded", turn: "q1", outcome: "ok", message: null }, CQ);
await sleep(500);
check("F 예외 0", errors.slice(), []);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);
await ev(`(window.__ctSnap = null, 1)`);

// ═══ LS. 마지막 고르기 — 새 타일은 서버 기억(`chat_tile_last`)의 모델 · 강도 · 권한 모드로 선다 · 협업 모드는 싣지 않는다
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__ctLast = { claude: { model: 'opus', effort: 'high', permMode: 'auto' }, codex: { model: '', effort: '', permMode: 'fullAccess' } }, 1)`);
c0 = await callCount();
spec = await openChatTile("claude", null);
check("LS 새 Claude 타일 — 명세 · open 에 마지막 모델 · 강도 · 권한 모드(auto)",
  [spec?.chat?.model, spec?.chat?.effort, spec?.chat?.permMode, (await callsOf("chat_tile_open", c0)).filter((a) => a.chat === spec?.chat?.chatId).map((a) => [a.model, a.effort, a.permMode])],
  ["opus", "high", "auto", [["opus", "high", "auto"]]]);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);
c0 = await callCount();
spec = await openChatTile("codex", null);
check("LS 새 Codex 타일 — Full Access 를 싣고 협업 모드는 없음",
  [spec?.chat?.permMode, "collabMode" in (spec?.chat ?? {}), (await callsOf("chat_tile_open", c0)).filter((a) => a.chat === spec?.chat?.chatId).map((a) => [a.model, a.effort, a.permMode, a.collabMode])],
  ["fullAccess", false, [["", null, "fullAccess", null]]]);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);
await ev(`(window.__ctLast = null, 1)`);
check("LS 콘솔 오류 0", errors.slice(), []);

// ═══ AM. 띄우기 전 Claude 메뉴는 늘 넷(Auto 맨 끝) · 미지원으로 뜨면 CLI 가 알린 모드 · choices 를 따른다 · 기기에 기억을 쓰지 않는다
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const storageKeys = () => evj(`JSON.stringify(Object.keys(localStorage).filter((k) => /autoSeen/i.test(k)))`);
spec = await openChatTile("claude", { permMode: null, cliMode: null });
const AM = spec.chat.chatId;
await openModeMenu();
check("AM1 띄우기 전 메뉴 = 넷(Auto 맨 끝) · bypass · 묻지 않기 없음", [await menuRows(), await ev(`!document.querySelector('[data-chat-tile-mode="bypassPermissions"], [data-chat-tile-mode="dontAsk"]')`)],
  [[...CLAUDE3, "auto"], true]);
await shot("am-before-launch.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-mode-menu] [data-chat-tile-mode="auto"]')`);
await sleep(300);
check("AM2 [Auto] = chat_tile_set_perm_mode{mode:auto} · 칩 Auto",
  [(await callsOf("chat_tile_set_perm_mode", c0)).map((a) => [a.chat === AM, a.mode]), (await modeChip()).text], [[[true, "auto"]], "Auto"]);
// 미지원으로 뜸 — CLI 가 auto 없이 default 를 알린다
await emit({ t: "cliMode", mode: "default", choices: CLAUDE3, chosen: "default" }, AM);
await sleep(300);
await openModeMenu();
check("AM3 CLI 가 auto 없이 알림 → 칩 Ask · 메뉴 셋", [(await modeChip()).text, await menuRows()], ["Ask", CLAUDE3]);
await key("Escape");
check("AM4 localStorage 에 autoSeen 열쇠 없음", await storageKeys(), []);
await ev(`(async () => { const w = await ${W}; w.closePaneIn(${JSON.stringify(spec.tab)}, ${JSON.stringify(spec.id)}); })()`);
await sleep(500);
check("AM 콘솔 오류 0", errors.slice(), []);

done();
