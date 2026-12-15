// 헤드리스 검증 — **채팅 모양 AI 타일 · CLI 바꾸기 · CLI 기본 · 설정 읽기**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// X(CLI 바꾸기 X1–X7): 모델 메뉴 맨 위 CLI 줄 · 누르면 확인 없이 바로 바꿈(빈 대화 · 대화 · 첨부가 있어도 — 머리 · 탭 제목 · 옛 항목 close · 쓰던 글 옮김 · 첨부는 안 옮김) ·
// 지금 CLI 누름은 아무 일 없음 · 일하는 중은 칩이 잠겨 메뉴가 닫힘 · 작은 타일 · 좁은 창 · 원격 창 · 폰에도 CLI 줄이 선다.
// Y(CLI 기본 Y1–Y11): 띄우기 전 Default · 뜬 뒤 흐린 실제 이름 · 흐린 강도 낱말 · 이름표 · 메뉴 Default 줄 덧붙임 · 고르면 밝은 글 · 고른 뒤 알림 무시 ·
// 산 프로세스의 Default 는 서버 거절 · 리로드(스냅숏) · CLI 끝 · Claude(강도 없음) · 작은 타일 · 좁은 창 · 폰.
// Z(설정 읽기 Z1–Z9): 띄우기 전 Default 되돌리기(값만 비움 · 다음 보내기가 띄움) · Claude 메뉴를 열면 설정 읽기 한 번 · 답 전 다시 열어도 하나 ·
// 답이 강도 머리 · 강도 낱말을 채움 · 실패는 오류 글 없이 · 일하는 중 잠김 · 고른 모델이면 묻지 않음 · Codex 는 묻지 않음 · 원격 창.
// D(기억한 CLI 기본): 띄우기 전 · 끝난 뒤 · CLI 바꾼 직후에도 같은 흐린 모양.
// CLI 바꾸기는 같은 타일(pane id)에서 몸만 다시 선다 — 타일 상자 · 머리줄 DOM 그대로 · 등장 애니메이션 없음.
//
//   node scripts/dev/run-harness.mjs chat-tile-models-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, clickAt, check, importApp, W, CONV, CHAT, bootPage, callsOf, callCount, emit, chatSpec, L,
  CT_HEAD, markFrame, frameKept, frameAnims, pickFiles, pushMirror, MIRROR_PANE, press, setField, typeIn, fieldState, openCT, closeCT, CMODE,
  CLAUDE_CMDS, CODEX_CMDS, tierMenu, TIERS, CXMODE, headOf, setLabel, setSubGen, done, reloadSnap
} from "./chat-tile-kit.mjs";

// ═══ X. 한 타일에서 CLI 바꾸기 — 그 자리에 다른 CLI 의 새 대화(모델 메뉴 맨 위 CLI 줄) ═══════════════════════════════
setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const TITLES = importApp("app/titles.svelte.ts");
const tabTitleNow = () => ev(`(async () => { const w = await ${W}; const ti = await ${TITLES}; return ti.displayTabTitle(w.activeTab()); })()`);
/** 머리줄 이름 자리 — 대화 제목이 없으면 CLI 이름이고 '채팅' 글자는 없다(터미널 모양 AI 타일과 같은 이름) */
const headNamed = (head, name) => head === name && !head.includes("채팅");
const CHIP = `document.querySelector('${L} [data-chat-model-chip]')`;
const openModelMenu = async () => {
  await clickAt(CHIP);
  return waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
};
const cliMenu = () =>
  evj(`(() => { const m = document.querySelector('[data-flip-model-menu]'); if (!m) return 'null'; const row = m.querySelector('[data-flip-cli-row]'); const M = m.getBoundingClientRect();
    const segs = [...m.querySelectorAll('[data-flip-cli]')];
    const inM = (e) => { const R = e.getBoundingClientRect(); return R.left >= M.left - 0.5 && R.right <= M.right + 0.5 && R.top >= M.top - 0.5 && R.bottom <= M.bottom + 0.5; };
    return JSON.stringify({ row: !!row, first: !!row && m.firstElementChild === row, segs: segs.map((s) => s.dataset.flipCli), on: segs.filter((s) => s.getAttribute('aria-checked') === 'true').map((s) => s.dataset.flipCli),
      logos: segs.length > 0 && segs.every((s) => !!s.querySelector('svg')), names: segs.map((s) => s.textContent.trim()), models: m.querySelectorAll('[data-flip-model]').length > 0,
      inside: M.left >= -0.5 && M.right <= innerWidth + 0.5 && M.top >= -0.5 && M.bottom <= innerHeight + 0.5, segsIn: segs.every(inM), noX: document.documentElement.scrollWidth <= innerWidth + 1,
      segH: Math.round(segs[0]?.getBoundingClientRect().height ?? 0), clipped: segs.filter((s) => { const n = s.querySelector('.seg-name'); return !!n && n.scrollWidth > n.clientWidth; }).map((s) => s.dataset.flipCli) }); })()`);
const clickCli = (id) => clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-cli="${id}"]')`);
/** 갈아 끼우기를 기다린다 — 옛 항목 close · 새 항목 subscribe(open 뒤) */
const waitSwap = async (oldChat, from) => {
  await waitFor(`window.__calls.slice(${from}).some(([c, a]) => c === 'chat_tile_close' && a.chat === ${JSON.stringify(oldChat)})`, 5000);
  await waitFor(`window.__calls.slice(${from}).filter(([c, a]) => c === 'chat_tile_subscribe' && a.chat !== ${JSON.stringify(oldChat)}).length >= 2`, 5000);
  await sleep(500);
  return chatSpec();
};

// X1 메뉴 맨 위 CLI 줄 — 사이드 채팅 모델 풍선과 같은 세그먼트 · 로고 · 지금 CLI 고름 · 아래는 그대로
let xs = await openCT("claude", null);
let XC = xs.chat.chatId;
check("X1 (준비) Claude 채팅 잎 · 탭 제목 · 머리", [xs.chat.cli, (await tabTitleNow())?.includes("Claude Code"), headNamed(await headOf(xs.id), "Claude Code")], ["claude", true, true]);
await setField("쓰던 글 그대로");
check("X1 모델 메뉴 열림", await openModelMenu(), true);
let xm = await cliMenu();
check("X1 CLI 줄 — 맨 위 · Claude Code | Codex · 로고 · 지금 CLI 고름 · 모델 줄은 아래 그대로",
  [xm?.row, xm?.first, xm?.segs, xm?.names, xm?.logos, xm?.on, xm?.models, xm?.inside, xm?.segsIn, xm?.clipped],
  [true, true, ["claude", "codex"], ["Claude Code", "Codex"], true, ["claude"], true, true, true, []]);
await shot("x1-cli-row.png");
// ←→ 는 옮기기만 — 고르지 않는다
await ev(`document.querySelector('[data-flip-model-menu] [data-flip-cli="claude"]').focus()`);
let x0 = await callCount();
await press("ArrowRight");
check("X1 → 는 포커스만 Codex 로 · 잎 그대로 · close 없음", [await ev(`document.activeElement?.dataset.flipCli ?? null`), (await chatSpec())?.chat?.chatId === XC, (await callsOf("chat_tile_close", x0)).length], ["codex", true, 0]);
await ev(`document.querySelector('[data-flip-model-menu] [data-flip-cli="claude"]').focus()`);

// X2 빈 대화 — 누르면 바로 바꾼다
await markFrame();
x0 = await callCount();
await clickCli("codex");
const swapAnims = await frameAnims();
let xn = await waitSwap(XC, x0);
check("X2 같은 타일(pane id) · 틀 · 머리줄 DOM 그대로 · 등장 애니메이션 없음", [xn?.id === xs.id, ...(await frameKept()), swapAnims], [true, true, true, 0]);
check("X2 빈 대화 → 바로 Codex 새 잎 · 같은 자리 · 폴더만 물려줌 · model/effort 빈 값 · conv/permMode/tier 없음",
  [xn?.chat?.cli, xn?.chat?.chatId !== XC, xn?.tab === xs.tab, xn?.chat?.model, xn?.chat?.effort, xn?.chat?.cwd === xs.chat.cwd, ["conv", "permMode", "tier"].filter((k) => k in (xn?.chat ?? {}))],
  ["codex", true, true, "", "", true, []]);
check("X2 옛 항목 close · 새 항목은 open{fresh, codex}(CLI 를 띄우지 않음) · 보내기 없음",
  [(await callsOf("chat_tile_close", x0)).map((a) => a.chat === XC), (await callsOf("chat_tile_open", x0)).map((a) => [a.chat === xn?.chat?.chatId, a.cli, a.mode?.kind]), (await callsOf("chat_tile_send", x0)).length],
  [[true], [[true, "codex", "fresh"]], 0]);
check("X2 머리 · 탭 제목이 Codex 를 따른다 · 메뉴 닫힘", [headNamed(await headOf(xn?.id), "Codex"), (await tabTitleNow())?.includes("Codex"), await ev(`!document.querySelector('[data-flip-model-menu]')`)], [true, true, true]);
check("X2 쓰던 글이 새 잎 입력 칸으로 · 포커스도", await fieldState().then((f) => [f.value, f.focus]), ["쓰던 글 그대로", true]);
await shot("x2-switched-codex.png");
xs = xn;
XC = xs.chat.chatId;

// X5 일하는 중 — 칩이 잠기고 열린 메뉴는 닫힌다(CLI 줄에 닿을 길이 없다)
await setField("");
check("X5 (준비) 메뉴 열림", await openModelMenu(), true);
await emit({ t: "ready", cli: "codex", version: "0.80.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: null }, XC);
await emit({ t: "turnStarted", turn: "x5" }, XC);
await sleep(400);
check("X5 턴이 서면 메뉴 닫힘 · 칩 잠김", [await ev(`!document.querySelector('[data-flip-model-menu]')`), await ev(`${CHIP}?.getAttribute('aria-disabled')`)], [true, "true"]);
await clickAt(CHIP);
await sleep(300);
check("X5 잠긴 칩을 눌러도 메뉴 없음 · 잎 그대로", [await ev(`!document.querySelector('[data-flip-model-menu]')`), (await chatSpec())?.chat?.chatId === XC], [true, true]);
await shot("x5-working-locked.png");
await emit({ t: "turnEnded", turn: "x5", outcome: "ok", message: null }, XC);
await sleep(400);

// X3 대화 · 첨부가 있어도 누르면 바로 바뀜(확인 없음 — 사이드 채팅 CLI 줄과 같다) · 쓰던 글은 옮기고 첨부는 옮기지 않는다
await setField("첫 말");
x0 = await callCount();
await press("Enter");
await sleep(300);
const xcid = (await callsOf("chat_tile_send", x0))[0]?.clientId;
await emit({ t: "ready", cli: "codex", version: "0.80.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: CONV }, XC);
await emit({ t: "turnStarted", turn: "x3" }, XC);
await emit({ t: "userAccepted", clientId: xcid, text: "첫 말" }, XC);
await emit({ t: "textDelta", item: "xa", text: "답입니다" }, XC);
await ev(`(window.__transcript = { items: [
  { role: 'user', text: '첫 말', truncated: false, images: 0, tool: null, at: Date.now() - 3000 },
  { role: 'assistant', text: '답입니다', truncated: false, images: 0, tool: null, at: Date.now() - 2000 },
], cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: "x3", outcome: "ok", message: null }, XC);
await sleep(800);
await pickFiles(["notes.txt"]);
await waitFor(`!!document.querySelector('${L} [data-flip-attachment]:not(.staging)')`, 4000);
await setField("다음 글");
const X_TITLE = "Codex 로 고친 대화";
await ev(`(window.__convOthers = [{ agent: 'codex', id: '${CONV}', cwd: ${JSON.stringify(xs.chat.cwd)}, branch: null, title: ${JSON.stringify(X_TITLE)}, titleSource: 'ai', startedAt: Date.now() - 60000,
  updatedAt: Date.now(), model: null, forkedFrom: null, cwdExists: true }], 1)`);
await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).loadConversations())()`);
await waitFor(`(${CT_HEAD})?.querySelector('.pane-name.lent') !== null`, 4000);
check("X3 (준비) 대화 제목이 이름 자리에 · 탭 제목은 Codex 그대로", [await headOf(xs.id), (await tabTitleNow())?.includes("Codex")], [X_TITLE, true]);
await shot("x3-short-title.png");
check("X3 (준비) 대화 · 첨부 칩 · 메뉴 열림", [(await chatSpec())?.chat?.conv, await ev(`document.querySelectorAll('${L} [data-flip-attachment]').length`), await openModelMenu()], [CONV, 1, true]);
await shot("x3-before-switch.png");
x0 = await callCount();
await clickCli("claude");
xn = await waitSwap(XC, x0);
check("X3 대화 · 첨부가 있어도 바로 Claude 새 잎 · 같은 자리 · conv 없음 · 옛 항목 close · 새 항목은 send 없음",
  [xn?.chat?.cli, xn?.chat?.chatId !== XC, xn?.tab === xs.tab, "conv" in (xn?.chat ?? {}), (await callsOf("chat_tile_close", x0)).map((a) => a.chat === XC), (await callsOf("chat_tile_send", x0)).length],
  ["claude", true, true, false, [true], 0]);
check("X3 머리 · 탭 제목 Claude Code · 메뉴 닫힘 · 쓰던 글 · 포커스 · 첨부 칩 없음",
  [headNamed(await headOf(xn?.id), "Claude Code"), (await tabTitleNow())?.includes("Claude Code"), await ev(`!document.querySelector('[data-flip-model-menu]')`),
    ...(await fieldState().then((f) => [f.value, f.focus])), await ev(`document.querySelectorAll('${L} [data-flip-attachment]').length`)],
  [true, true, true, "다음 글", true, 0]);
await shot("x3-switched-claude.png");
xs = xn;
XC = xs.chat.chatId;
// 같은 CLI 를 누르면 아무 일 없음(메뉴도 열린 채)
await openModelMenu();
x0 = await callCount();
await clickCli("claude");
await sleep(400);
check("X4 지금 CLI 누름 → 메뉴 열린 채 · 잎 그대로 · close 없음", [!!(await cliMenu())?.row, (await chatSpec())?.chat?.chatId === XC, (await callsOf("chat_tile_close", x0)).length], [true, true, 0]);
await press("Escape");

// X6 작은 타일(560×400) · 좁은 창(400) — 줄이 메뉴 폭 안 · 메뉴 화면 안 · 가로 넘침 없음
for (const [w, h, name] of [[560, 400, "x6-small-tile.png"], [400, 760, "x6-narrow.png"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
  await openModelMenu();
  await sleep(300);
  xm = await cliMenu();
  check(`X6 ${w}×${h} — 메뉴 화면 안 · 세그먼트가 메뉴 안 · 가로 넘침 없음`, [xm?.row, xm?.inside, xm?.segsIn, xm?.noX], [true, true, true, true]);
  await shot(name);
  await press("Escape");
}
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
check("X 예외 0", errors.slice(), []);

// ═══ Y. CLI 기본 — 고르지 않았으면 CLI 가 알린 실제 모델 · 강도를 흐리게(첫 메시지 전에는 Default) ═══════════════════
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const Y_LV = ["low", "medium", "high", "xhigh", "max"];
const Y_READY = { t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6.2-sol", models: ["gpt-6.2-sol", "gpt-6.1-terra"],
  efforts: { "": Y_LV, "gpt-6.2-sol": Y_LV, "gpt-6.1-terra": Y_LV }, conversationId: null };
const Y_DEF = { model: "gpt-6.2-sol", effort: "high" };
const Y_BASE = { cli: "codex", permMode: null, cliMode: CXMODE, commands: CODEX_CMDS, tiers: TIERS };
/** 칩 — 이름 · 흐림 · 강도(고른 칸 · 흐린 칸) · 이름표 · 타일 안 · 말줄임 */
const ychip = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-model-chip]'); if (!c) return 'null'; const n = c.querySelector('[data-chat-model-name]'); const g = c.querySelector('[data-chat-effort-bars]');
    const box = c.closest('[data-pane]')?.getBoundingClientRect(); const C = c.getBoundingClientRect();
    return JSON.stringify({ name: n?.textContent.trim() ?? null, dim: n?.hasAttribute('data-cli-default') ?? false, color: n ? getComputedStyle(n).color : null,
      filled: Number(g?.dataset.chatEffortBars ?? 0), ghost: Number(g?.dataset.chatEffortGhost ?? 0), title: c.title, aria: c.getAttribute('aria-label'),
      inBox: !!box && C.right <= box.right + 0.5 && C.left >= box.left - 0.5 && C.width > 0, noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
/** 모델 메뉴 — Default 줄 덧붙임 · 강도 머리 · 흐린 칸 · Default 고리 이름표 */
const ymenu = () =>
  evj(`(() => { const m = document.querySelector('[data-flip-model-menu]'); if (!m) return 'null'; const d = m.querySelector('[data-flip-model=""]'); const ring = m.querySelector('[data-chat-effort=""]');
    const R = m.getBoundingClientRect();
    return JSON.stringify({ def: d?.querySelector('.row-label')?.firstChild?.textContent.trim() ?? null, hint: d?.querySelector('[data-flip-model-hint]')?.textContent.trim() ?? null,
      checked: [...m.querySelectorAll('[data-flip-model][aria-checked="true"]')].map((x) => x.dataset.flipModel),
      now: m.querySelector('[data-chat-effort-now]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null, effHint: m.querySelector('[data-chat-effort-default]')?.textContent.trim() ?? null,
      ghost: m.querySelectorAll('[data-chat-effort-gauge] .seg.ghost').length, ringTitle: ring?.title ?? null,
      inside: R.left >= -0.5 && R.right <= innerWidth + 0.5 && R.top >= -0.5 && R.bottom <= innerHeight + 0.5,
      locked: d?.getAttribute('aria-disabled') === 'true', why: m.querySelector('[data-flip-model-locked=""]')?.textContent.trim() ?? null,
      whyIn: (() => { const w = m.querySelector('[data-flip-model-locked=""]'); if (!w) return null; const W = w.getBoundingClientRect();
        return W.width > 0 && W.left >= R.left - 0.5 && W.right <= R.right + 0.5 && w.scrollWidth <= w.clientWidth + 1; })(),
      described: !!d?.getAttribute('aria-describedby') && document.getElementById(d.getAttribute('aria-describedby'))?.textContent.trim() === m.querySelector('[data-flip-model-locked=""]')?.textContent.trim() }); })()`);

// Y1 CLI 를 띄우기 전 — 지금처럼 Default
let ys = await openCT("codex", Y_BASE);
let YC = ys.chat.chatId;
let yc = await ychip();
check("Y1 띄우기 전 — Default · 흐림 없음 · 강도 낱말 없음", [yc?.name, yc?.dim, yc?.filled, yc?.ghost], ["Default", false, 0, 0]);
await shot("y1-before-cli.png");
// Y2 뜬 뒤 — 흐린 실제 이름 + 강도 낱말 흐리게 · 이름표에 CLI 기본
await emit(Y_READY, YC);
await emit({ t: "cliDefault", ...Y_DEF, defaultKnown: true }, YC);
await sleep(400);
yc = await ychip();
check("Y2 뜬 뒤 — 흐린 실제 이름 · 흐린 강도 High · 고른 칸 0", [yc?.name, yc?.dim, yc?.filled, yc?.ghost], ["GPT-6.2-Sol", true, 0, 3]);
check("Y2 이름표 — CLI 기본(실제 값) · title = aria-label", [yc?.title, yc?.aria === yc?.title], ["Codex · CLI 기본(GPT-6.2-Sol) · Effort · CLI 기본(High)", true]);
const yDimColor = yc?.color;
await shot("y2-cli-default-chip.png");
// Y3 메뉴 — Default 줄 뒤 흐린 실제 이름 · 고른 상태는 Default · 강도 머리 · 흐린 칸 · 고리 이름표 · 속도 줄 그대로
check("Y3 (준비) 메뉴 열림", await openModelMenu(), true);
await sleep(300);
let ym = await ymenu();
check("Y3 메뉴 — Default 줄 덧붙임 · 체크는 Default 하나", [ym?.def, ym?.hint, ym?.checked], ["Default", "GPT-6.2-Sol", [""]]);
check("Y3 강도 — 머리 Default + High · 흐린 칸 3 · 고리 이름표 · 화면 안", [ym?.now, ym?.effHint, ym?.ghost, ym?.ringTitle, ym?.inside], ["Default High", "High", 3, "Default · High", true]);
check("Y3 Codex 속도 줄 그대로 · 설정 읽기 없음(스레드 값을 이미 안다)", [(await tierMenu())?.rows, (await callsOf("chat_tile_cli_settings")).length], [["default", "priority"], 0]);
await shot("y3-menu-default-row.png");
// Y4 직접 고르면 밝은 글 — 흐린 글과 색이 다르다 · 강도 흐림 없음
let y0 = await callCount();
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-model="gpt-6.1-terra"]')`);
await sleep(400);
ym = await ymenu();
check("Y4 고름 → set_model{gpt-6.1-terra} · 메뉴 Default 줄은 기억한 처음 모델 · 강도 덧붙임 없음", [(await callsOf("chat_tile_set_model", y0)).map((a) => a.model), ym?.hint, ym?.effHint, ym?.ghost], [["gpt-6.1-terra"], "GPT-6.2-Sol", null, 0]);
await press("Escape");
await sleep(200);
yc = await ychip();
check("Y4 칩 — 고른 이름 · 흐림 없음 · 흐린 글과 색이 다름 · 이름표(aria)에 CLI 기본 없음",
  [yc?.name, yc?.dim, yc?.ghost, yc?.color !== yDimColor, yc?.aria], ["GPT-6.1-Terra", false, 0, true, "Codex · GPT-6.1-Terra · Effort · Default"]);
await shot("y4-picked-chip.png");
// Y5 고른 뒤 CLI 가 알린 것은 기본이 아니다
await emit({ t: "cliDefault", model: "gpt-6.1-terra", effort: "high" }, YC);
await sleep(300);
yc = await ychip();
check("Y5 고른 뒤의 알림 — 그대로 밝은 고른 이름", [yc?.name, yc?.dim, yc?.ghost], ["GPT-6.1-Terra", false, 0]);
// Y6 산 프로세스에서 Default — 이 대화가 처음 쓰던 모델로 되돌리기(서버가 그 모델을 이름으로 다시 지정한다) · 오류 줄 없음 ·
// CLI 의 확인(cliDefault) 전에는 Default 만, 확인 뒤에는 흐린 실제 이름 · 명세 model 빈 값. 띄우기 전의 되돌리기는 Z1
y0 = await callCount();
await openModelMenu();
ym = await ymenu();
check("Y6 (준비) 처음 모델을 안다 — Default 줄 잠김 없음 · 이유 글 없음", [ym?.locked, ym?.why], [false, null]);
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-model=""]')`);
await sleep(400);
ym = await ymenu();
check("Y6 산 프로세스의 Default → set_model{\"\"} · 체크는 Default · 오류 줄 없음",
  [(await callsOf("chat_tile_set_model", y0)).map((a) => a.model), ym?.checked, await ev(`!!document.querySelector('${L} [data-chat-tile-error]')`)], [[""], [""], false]);
await press("Escape");
await sleep(200);
yc = await ychip();
check("Y6 확인 전 — 칩은 기억한 값(흐린 이름) · 명세 model 빈 값", [yc?.name, yc?.dim, (await chatSpec())?.chat?.model], ["GPT-6.2-Sol", true, ""]);
await emit({ t: "cliDefault", ...Y_DEF, defaultKnown: true }, YC);
await sleep(400);
yc = await ychip();
check("Y6 확인 뒤 — 칩 흐린 실제 이름 · 흐린 강도 · 이름표(aria)", [yc?.name, yc?.dim, yc?.ghost > 0, yc?.aria], ["GPT-6.2-Sol", true, true, "Codex · CLI 기본(GPT-6.2-Sol) · Effort · CLI 기본(High)"]);
await shot("y6-default-back.png");
await openModelMenu();
await sleep(300);
ym = await ymenu();
check("Y6 확인 뒤 메뉴 — Default 줄 덧붙임 · 체크 Default", [ym?.hint, ym?.checked], ["GPT-6.2-Sol", [""]]);
await press("Escape");
await sleep(200);
await closeCT((await chatSpec()) ?? ys);
// Y6b 처음 모델을 모르는 대화(다시 연 지난 대화 · 처음부터 고른 모델로 연 타일) — Default 줄 잠김 + 이유 한 줄 · 눌러도 요청 없음 · 오류 줄 없음
ys = await openCT("codex", Y_BASE);
YC = ys.chat.chatId;
await emit({ ...Y_READY, conversationId: CONV }, YC);
await emit({ t: "cliDefault", model: "gpt-6.1-terra", effort: "high", defaultKnown: false }, YC);
await sleep(300);
await openModelMenu();
await sleep(300);
check("Y6b (준비) 고르지 않은 동안 — Default 줄 잠김 없음 · 이 대화가 알린 값", [(await ymenu())?.locked, (await ymenu())?.hint, (await chatSpec())?.chat?.seen], [false, "GPT-6.1-Terra", { model: "gpt-6.1-terra", effort: "high" }]);
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-model="gpt-6.2-sol"]')`);
await sleep(400);
y0 = await callCount();
ym = await ymenu();
check("Y6b 모르는 대화 — Default 줄 잠김 · 이유 글 · 메뉴 폭 안 · aria-describedby",
  [ym?.locked, ym?.why, ym?.whyIn, ym?.described, ym?.hint], [true, "이 대화가 처음 쓰던 모델을 알 수 없어 되돌릴 수 없습니다", true, true, null]);
await shot("y6b-default-locked.png");
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-model=""]')`);
await sleep(400);
ym = await ymenu();
check("Y6b 잠긴 줄을 눌러도 요청 없음 · 체크 그대로 · 오류 줄 없음",
  [(await callsOf("chat_tile_set_model", y0)).length, ym?.checked, await ev(`!!document.querySelector('${L} [data-chat-tile-error]')`)], [0, ["gpt-6.2-sol"], false]);
await press("Escape");
// Y6c 작은 타일(560×400) — 이유 글이 메뉴 폭 안
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(600);
await openModelMenu();
await sleep(300);
ym = await ymenu();
check("Y6c 560×400 — 잠긴 줄 · 이유 글 메뉴 폭 안 · 메뉴 화면 안", [ym?.locked, ym?.whyIn, ym?.inside], [true, true, true]);
await shot("y6c-locked-small.png");
await press("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await closeCT((await chatSpec()) ?? ys);
ys = await openCT("codex", Y_BASE);
YC = ys.chat.chatId;
await emit(Y_READY, YC);
await emit({ t: "cliDefault", ...Y_DEF, defaultKnown: true }, YC);
await sleep(300);
// Y7 리로드 — 서버 스냅숏(cliDefault)으로 다시 붙어도 같다(사건 ready 없이 · 강도 목록은 기본 표)
await reloadSnap({ ...Y_BASE, status: "ready", cliModel: "gpt-6.2-sol", cliDefault: Y_DEF });
yc = await ychip();
check("Y7 리로드 뒤 — 흐린 실제 이름 · 흐린 강도 · 이름표", [yc?.name, yc?.dim, yc?.ghost > 0, yc?.title], ["GPT-6.2-Sol", true, true, "Codex · CLI 기본(GPT-6.2-Sol) · Effort · CLI 기본(High)"]);
await openModelMenu();
await sleep(300);
ym = await ymenu();
check("Y7 리로드 뒤 메뉴 — Default 줄 덧붙임 · 속도 줄 그대로", [ym?.hint, ym?.effHint, (await tierMenu())?.rows], ["GPT-6.2-Sol", "High", ["default", "priority"]]);
await shot("y7-reload-menu.png");
await press("Escape");
// Y8 프로세스가 끝나도 기억한 값(명세 seen)을 같은 흐린 모양으로
await emit({ t: "exited", code: 0, reason: "exit" }, (await chatSpec())?.chat?.chatId);
await sleep(300);
yc = await ychip();
check("Y8 CLI 끝 — 기억한 흐린 이름 · 흐린 강도 · 이름표(aria)", [yc?.name, yc?.dim, yc?.ghost > 0, yc?.aria], ["GPT-6.2-Sol", true, true, "Codex · CLI 기본(GPT-6.2-Sol) · Effort · CLI 기본(High)"]);
await ev(`(sessionStorage.removeItem('h.snap'), window.__ctSnap = null, 1)`);
await closeCT((await chatSpec()) ?? ys);
// Y9 Claude — 실제 모델은 흐리게 · 강도는 알 길이 없어 강도 낱말은 없음
ys = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS, status: "ready", cliDefault: { model: "claude-fable-5-2", effort: null } });
YC = ys.chat.chatId;
yc = await ychip();
check("Y9 Claude — 흐린 Fable 5.2 · 흐린 강도 없음 · 이름표", [yc?.name, yc?.dim, yc?.ghost, yc?.title], ["Fable 5.2", true, 0, "Claude Code · CLI 기본(Fable 5.2) · Effort · Default"]);
await openModelMenu();
await sleep(300);
ym = await ymenu();
check("Y9 Claude 메뉴 — Default 줄 덧붙임 · 강도 덧붙임 없음", [ym?.hint, ym?.effHint, ym?.ghost, ym?.ringTitle], ["Fable 5.2", null, 0, "Default"]);
check("Y9 Effort 이름표 — 잘림 · 서로 겹침 없음", await evj(`(() => { const t = [...document.querySelectorAll('[data-flip-model-menu] [data-chat-effort] .tick')]; const r = t.map((n) => { const g = document.createRange(); g.selectNodeContents(n); return g.getBoundingClientRect(); });
  return JSON.stringify([t.length, t.filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent), r.some((a, i) => i > 0 && a.left < r[i - 1].right)]); })()`), [6, [], false]);
await shot("y9-claude-menu.png");
await press("Escape");
// Y9b 버전 붙은 Claude 모델은 [더 보기] 뒤 — 별칭만 먼저 · 누르면 펼치고 [접기]
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: null, models: ["opus", "claude-opus-4-8", "sonnet", "claude-sonnet-5", "haiku"], efforts: {}, conversationId: null }, YC);
await sleep(300);
const modelVals = () => evj(`JSON.stringify([...document.querySelectorAll('[data-flip-model-menu] [data-flip-model]')].map((b) => b.dataset.flipModel))`);
const moreBtn = () => evj(`(() => { const b = document.querySelector('[data-flip-model-menu] [data-flip-model-more]'); return JSON.stringify(b ? [b.textContent.trim(), b.getAttribute('aria-expanded')] : null); })()`);
await openModelMenu();
await sleep(300);
check("Y9b 접힘 — Default · 별칭만 · [2개 더 보기]", [await modelVals(), await moreBtn()], [["", "opus", "sonnet", "haiku"], ["2개 더 보기", "false"]]);
await ev(`(document.querySelector('[data-flip-model-menu] [data-flip-model-more]').click(), 1)`);
await sleep(200);
check("Y9b 펼침 — 버전 줄까지 · [접기] · 메뉴 열린 채", [await modelVals(), await moreBtn()], [["", "opus", "sonnet", "haiku", "claude-sonnet-5", "claude-opus-4-8"], ["접기", "true"]]);
await shot("y9b-claude-more.png");
await press("Escape");
// Y10 작은 타일(560×400) · 좁은 창(400) — 칩이 타일 밖으로 넘치지 않는다
for (const [w, h, name] of [[560, 400, "y10-small-tile.png"], [400, 760, "y10-narrow.png"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
  yc = await ychip();
  check(`Y10 ${w}×${h} — 흐린 이름 · 칩이 타일 안 · 가로 넘침 없음`, [yc?.dim, yc?.inBox, yc?.noX], [true, true, true]);
  await shot(name);
}
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(300);
await ev(`(window.__ctSnap = null, 1)`);
await closeCT(ys);
check("Y 예외 0", errors.slice(), []);

// ═══ Z. 모델 메뉴의 설정 읽기(Claude 실효 강도) · 띄우기 전 Default 되돌리기 ═══════════════════════════════
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const Z_BASE = { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS };
const settingsAsks = (from) => callsOf("chat_tile_cli_settings", from);
const errLine = () => ev(`!!document.querySelector('${L} [data-chat-tile-error]')`);
const pickRow = (v) => clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-model="${v}"]')`);
// Z1 띄우기 전 — 메뉴를 열어도 묻지 않는다 · 골랐다가 Default 면 값만 비운다(오류 없음 · 칩 Default) · 다음 보내기가 띄운다
const zs = await openCT("claude", Z_BASE);
const ZC = zs.chat.chatId;
let z0 = await callCount();
check("Z1 (준비) 메뉴 열림", await openModelMenu(), true);
await sleep(300);
await pickRow("opus");
await sleep(300);
await pickRow("");
await sleep(400);
check("Z1 띄우기 전 — 설정 읽기 없음 · set_model [opus, \"\"] · 오류 줄 없음",
  [(await settingsAsks(z0)).length, (await callsOf("chat_tile_set_model", z0)).map((a) => a.model), await errLine()], [0, ["opus", ""], false]);
await press("Escape");
await sleep(200);
yc = await ychip();
check("Z1 칩 Default · 명세 model 빈 값", [yc?.name, yc?.dim, (await chatSpec())?.chat?.model], ["Default", false, ""]);
await shot("z1-default-before-start.png");
z0 = await callCount();
await typeIn("hi");
await press("Enter");
await sleep(400);
check("Z1 다음 보내기 = send(띄움)", (await callsOf("chat_tile_send", z0)).map((a) => [a.chat === ZC, a.text]), [[true, "hi"]]);
// Z2 뜬 뒤 — 메뉴를 열면 설정 읽기 한 번
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: null, models: [], efforts: {}, conversationId: null }, ZC);
await emit({ t: "turnStarted", turn: null }, ZC);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, ZC);
await emit({ t: "cliDefault", model: "claude-fable-5-2", effort: null, defaultKnown: true }, ZC);
await sleep(400);
yc = await ychip();
check("Z2 (준비) 뜬 뒤 — 흐린 Fable 5.2 · 강도는 아직 모름", [yc?.name, yc?.dim, yc?.ghost], ["Fable 5.2", true, 0]);
z0 = await callCount();
await openModelMenu();
await sleep(300);
check("Z2 메뉴를 열면 설정 읽기 한 번 — {chat, epoch}", await settingsAsks(z0), [{ chat: ZC, epoch: 1 }]);
// Z3 답 전에 다시 열어도 둘째 없음
await press("Escape");
await sleep(200);
await openModelMenu();
await sleep(300);
check("Z3 답 전에 다시 열어도 설정 읽기 한 번", (await settingsAsks(z0)).length, 1);
// Z4 답 — 강도 머리 · 칩 강도가 Codex 와 같은 모양으로
await emit({ t: "cliDefault", model: "claude-fable-5-2", effort: "high", defaultKnown: true }, ZC);
await sleep(400);
ym = await ymenu();
check("Z4 답 — 메뉴 강도 머리 Default High · 흐린 칸 · 고리 이름표 · Default 줄 덧붙임",
  [ym?.now, ym?.effHint, ym?.ghost > 0, ym?.ringTitle, ym?.hint], ["Default High", "High", true, "Default · High", "Fable 5.2"]);
await shot("z4-claude-effort-menu.png");
await press("Escape");
await sleep(200);
yc = await ychip();
check("Z4 칩 — 흐린 이름 · 흐린 강도 낱말 · 이름표(aria — 포커스 중 title 은 말풍선이 옮긴다)", [yc?.name, yc?.dim, yc?.ghost > 0, yc?.aria], ["Fable 5.2", true, true, "Claude Code · CLI 기본(Fable 5.2) · Effort · CLI 기본(High)"]);
await shot("z4-claude-effort-chip.png");
// Z5 읽기 실패 — 오류 글 없이 그대로
await ev(`(window.__ctSettingsFail = '[not-ready] the CLI settings were not read', 1)`);
z0 = await callCount();
await openModelMenu();
await sleep(400);
check("Z5 읽기 실패 — 한 번 물음 · 오류 줄 없음 · 강도 머리 그대로", [(await settingsAsks(z0)).length, await errLine(), (await ymenu())?.now], [1, false, "Default High"]);
await press("Escape");
await sleep(200);
await ev(`(window.__ctSettingsFail = null, 1)`);
// Z6 일하는 중 — 칩이 잠겨 메뉴 · 읽기 · 바꾸기가 없다
await emit({ t: "turnStarted", turn: null }, ZC);
await sleep(300);
z0 = await callCount();
await clickAt(CHIP);
await sleep(400);
check("Z6 일하는 중 — 메뉴 없음 · 설정 읽기 없음 · set_model 없음",
  [await ev(`!!document.querySelector('[data-flip-model-menu]')`), (await settingsAsks(z0)).length, (await callsOf("chat_tile_set_model", z0)).length], [false, 0, 0]);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, ZC);
await sleep(300);
// Z7 산 프로세스에서 골랐다가 Default — 처음 모델(Fable 5.2)로 되돌리기 · 오류 줄 없음 · 확인 전에는 Default · 확인 뒤 흐린 이름 · 고른 동안에는 설정 읽기 없음
z0 = await callCount();
await openModelMenu();
await sleep(300);
await pickRow("opus");
await sleep(300);
await press("Escape");
await sleep(200);
const z7 = await callCount();
await openModelMenu();
await sleep(300);
check("Z7 고른 모델 — 메뉴를 열어도 설정 읽기 없음 · Default 줄 잠김 없음", [(await settingsAsks(z7)).length, (await ymenu())?.locked], [0, false]);
await pickRow("");
await sleep(400);
await press("Escape");
await sleep(200);
yc = await ychip();
check("Z7 산 프로세스의 Default — set_model [opus, \"\"] · 오류 줄 없음 · 확인 전 칩 Default · 명세 model 빈 값",
  [(await callsOf("chat_tile_set_model", z0)).map((a) => a.model), await errLine(), yc?.name, yc?.dim, (await chatSpec())?.chat?.model], [["opus", ""], false, "Fable 5.2", true, ""]);
await emit({ t: "cliDefault", model: "claude-fable-5-2", effort: null, defaultKnown: true }, ZC);
await sleep(400);
yc = await ychip();
check("Z7 확인 뒤 — 흐린 Fable 5.2 · 강도 모름이면 기억한 강도 · 이름표(aria)", [yc?.name, yc?.dim, yc?.aria], ["Fable 5.2", true, "Claude Code · CLI 기본(Fable 5.2) · Effort · CLI 기본(High)"]);
await shot("z7-default-back.png");
await closeCT((await chatSpec()) ?? zs);
check("Z 예외 0", errors.slice(), []);

// ═══ D. 기억한 CLI 기본 — 띄우기 전 · 끝난 뒤 · CLI 바꾼 직후에도 같은 흐린 모양(새 모양 없음) ═══════════════════
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const D_TITLE = "Codex · CLI 기본(GPT-6.2-Sol) · Effort · CLI 기본(High)";
// D1 기억이 없으면 지금처럼 Default
let ds = await openCT("codex", Y_BASE);
let DC = ds.chat.chatId;
yc = await ychip();
check("D1 기억 없음 — Default · 흐림 없음 · 명세 seen 없음", [yc?.name, yc?.dim, yc?.ghost, "seen" in (ds.chat ?? {})], ["Default", false, 0, false]);
await shot("d1-no-memory.png");
// 새 대화가 처음 모델을 알린다 → 타일 seen · CLI 별 기억
await emit(Y_READY, DC);
await emit({ t: "cliDefault", ...Y_DEF, defaultKnown: true }, DC);
await sleep(400);
check("D1 알린 뒤 — 명세 seen · CLI 별 기억", [(await chatSpec())?.chat?.seen, await evj(`localStorage.getItem('aynx.chatTile.cliSeen') || 'null'`)],
  [Y_DEF, { codex: Y_DEF }]);
// 고르지 않은 동안 이어 간 대화가 알린 값(defaultKnown 거짓)은 CLI 별 기억에 넣지 않는다
await emit({ t: "cliDefault", model: "gpt-6.1-terra", effort: "high", defaultKnown: false }, DC);
await sleep(300);
check("D1 이어 간 대화의 값 — 타일 seen 만 · CLI 별 기억 그대로",
  [(await chatSpec())?.chat?.seen?.model, (await evj(`localStorage.getItem('aynx.chatTile.cliSeen') || 'null'`))?.codex?.model], ["gpt-6.1-terra", "gpt-6.2-sol"]);
await closeCT((await chatSpec()) ?? ds);
// D2 새 타일 — 첫 메시지 전에 기억한 값을 흐리게 · 보내기 없음
let d0 = await callCount();
ds = await openCT("codex", Y_BASE);
DC = ds.chat.chatId;
yc = await ychip();
check("D2 새 타일 첫 메시지 전 — 흐린 실제 이름 · 흐린 강도 · 이름표(aria) · 명세 seen · send 없음 · open 에 seen 없음",
  [yc?.name, yc?.dim, yc?.ghost > 0, yc?.aria, ds.chat.seen, (await callsOf("chat_tile_send", d0)).length, (await callsOf("chat_tile_open", d0)).some((a) => "seen" in a)],
  ["GPT-6.2-Sol", true, true, D_TITLE, Y_DEF, 0, false]);
await shot("d2-new-tile-before-first.png");
// D3 프로세스가 끝나도(exited) 유지
await emit(Y_READY, DC);
await emit({ t: "exited", code: 0, reason: "exit" }, DC);
await sleep(300);
yc = await ychip();
check("D3 exited 뒤 — 흐린 실제 이름 유지", [yc?.name, yc?.dim, yc?.aria], ["GPT-6.2-Sol", true, D_TITLE]);
// D4 다른 모델을 고른 동안 — Default 줄에 기억한 이름(잠기지 않음) · 칩은 고른 이름
await openModelMenu();
await sleep(300);
// 끝난 프로세스는 모델 목록이 없다 — 다시 떠서 처음 모델을 알린 뒤 고른다(고르면 산 cliDefault 는 지워져 Default 줄은 seen 만 본다)
await press("Escape");
await emit(Y_READY, DC);
await emit({ t: "cliDefault", ...Y_DEF, defaultKnown: true }, DC);
await sleep(300);
await openModelMenu();
await sleep(300);
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-model="gpt-6.1-terra"]')`);
await sleep(400);
ym = await ymenu();
check("D4 고른 동안 Default 줄 — 기억한 이름 · 잠김 없음 · 체크는 고른 모델", [ym?.hint, ym?.locked, ym?.checked], ["GPT-6.2-Sol", false, ["gpt-6.1-terra"]]);
await shot("d4-menu-picked-default-hint.png");
await press("Escape");
await sleep(200);
yc = await ychip();
check("D4 칩 — 고른 이름 · 흐림 없음 · 명세 seen 은 그대로(표시 전용)", [yc?.name, yc?.dim, (await chatSpec())?.chat?.seen, (await chatSpec())?.chat?.model], ["GPT-6.1-Terra", false, Y_DEF, "gpt-6.1-terra"]);
// D5 CLI 바꾼 직후 — 그 CLI 의 기억(없으면 Default) · 돌아오면 다시 그 CLI 의 기억
const swapTo = async (cli) => {
  const old = (await chatSpec())?.chat?.chatId;
  const from = await callCount();
  await openModelMenu();
  await sleep(300);
  await clickCli(cli);
  const next = await waitSwap(old, from);
  await waitFor(`${CHIP}?.getAttribute('aria-disabled') !== 'true'`, 4000);
  await sleep(300);
  return next;
};
ds = await swapTo("claude");
yc = await ychip();
check("D5 Claude 로 — 기억 없음: Default · 명세 seen 없음", [ds?.chat?.cli, yc?.name, yc?.dim, "seen" in (ds?.chat ?? {})], ["claude", "Default", false, false]);
await emit({ t: "cliDefault", model: "claude-fable-5-2", effort: null, defaultKnown: true }, ds.chat.chatId);
await sleep(300);
ds = await swapTo("codex");
yc = await ychip();
check("D5 Codex 로 — 바꾼 직후 Codex 의 기억 · 명세 seen", [ds?.chat?.cli, yc?.name, yc?.dim, yc?.aria, ds?.chat?.seen], ["codex", "GPT-6.2-Sol", true, D_TITLE, Y_DEF]);
await shot("d5-switched-codex-memory.png");
ds = await swapTo("claude");
yc = await ychip();
check("D5 다시 Claude 로 — Claude 의 기억(흐린 Fable 5.2)", [yc?.name, yc?.dim, ds?.chat?.seen], ["Fable 5.2", true, { model: "claude-fable-5-2" }]);
await closeCT((await chatSpec()) ?? ds);
check("D 예외 0", errors.slice(), []);

// X7 원격 창 · 폰 — CLI 줄이 보인다(replaceChat 거울 요청으로 전환)
setLabel("remote-h-1");
setSubGen(1);
for (const [mobile, w, h, name] of [[false, 1280, 860, "x7-remote.png"], [true, 400, 844, "x7-phone.png"]]) {
  await bootPage({ remote: true, width: w, height: h, mobile });
  errors.length = 0;
  await pushMirror(MIRROR_PANE);
  await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]') && ${CHIP}?.getAttribute('aria-disabled') !== 'true'`, 8000);
  await sleep(400);
  if (!(await openModelMenu())) await ev(`(${CHIP}.click(), 1)`);
  await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
  xm = await cliMenu();
  check(`X7 ${mobile ? "폰" : "원격 창"} — 모델 메뉴는 열림 · CLI 줄 보임 · 화면 안`, [xm?.models, xm?.row, xm?.segs, xm?.inside, xm?.noX], [true, true, ["claude", "codex"], true, true]);
  await shot(name);
  await press("Escape");
  check(`X7 ${mobile ? "폰" : "원격 창"} 예외 0`, errors.slice(), []);
}

// Y11 폰(원격 창) — 스냅숏의 CLI 기본으로 흐린 실제 이름 · 칩이 넘치지 않음 · 메뉴 Default 줄 덧붙임
await bootPage({ remote: true, width: 400, height: 844, mobile: true });
errors.length = 0;
await ev(`(window.__ctSnap = ${JSON.stringify({ status: "ready", cliModel: "gpt-6.2-sol", tiers: TIERS, cliDefault: { model: "gpt-6.2-sol", effort: "high" } })}, 1)`);
await pushMirror(MIRROR_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]') && ${CHIP}?.getAttribute('aria-disabled') !== 'true'`, 8000);
await sleep(400);
yc = await ychip();
check("Y11 폰 — 흐린 실제 이름 · 흐린 강도 · 칩이 타일 안 · 가로 넘침 없음", [yc?.name, yc?.dim, yc?.ghost > 0, yc?.inBox, yc?.noX], ["GPT-6.2-Sol", true, true, true, true]);
await shot("y11-phone-chip.png");
if (!(await openModelMenu())) await ev(`(${CHIP}.click(), 1)`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
await sleep(300);
ym = await ymenu();
check("Y11 폰 메뉴 — Default 줄 덧붙임 · 강도 덧붙임 · 화면 안", [ym?.hint, ym?.effHint, ym?.inside], ["GPT-6.2-Sol", "High", true]);
await shot("y11-phone-menu.png");
await press("Escape");
await ev(`(window.__ctSnap = null, 1)`);
check("Y11 폰 예외 0", errors.slice(), []);

// Y12 원격 창 · 폰 — 같은 규칙: 처음 모델을 모르면 Default 줄 잠김 + 이유 글(메뉴 폭 안) · 눌러도 요청 없음 · 알면 되돌리기(오류 줄 없음)
const Y12_WHY = "이 대화가 처음 쓰던 모델을 알 수 없어 되돌릴 수 없습니다";
const defaultRowClick = () => ev(`(document.querySelector('[data-flip-model-menu] [data-flip-model=""]').click(), 1)`);
for (const [mobile, w, h, tag, known] of [[true, 400, 844, "phone", false], [false, 1280, 860, "remote", false], [false, 1280, 860, "remote-known", true]]) {
  await bootPage({ remote: true, width: w, height: h, mobile });
  errors.length = 0;
  await ev(`(window.__ctSnap = ${JSON.stringify({ status: "ready", conversationId: CONV, model: "gpt-6.1-terra", cliModel: "gpt-6.1-terra", ...(known ? { defaultKnown: true } : {}) })}, 1)`);
  await pushMirror(MIRROR_PANE);
  await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]') && ${CHIP}?.getAttribute('aria-disabled') !== 'true'`, 8000);
  await sleep(400);
  if (!(await openModelMenu())) await ev(`(${CHIP}.click(), 1)`);
  await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
  await sleep(300);
  ym = await ymenu();
  const y12 = await callCount();
  if (!known) {
    check(`Y12 ${tag} — 모르는 대화: Default 줄 잠김 · 이유 글 · 메뉴 폭 안 · 화면 안`, [ym?.locked, ym?.why, ym?.whyIn, ym?.inside], [true, Y12_WHY, true, true]);
    await shot(`y12-${tag}-locked.png`);
    await defaultRowClick();
    await sleep(300);
    check(`Y12 ${tag} — 눌러도 요청 없음 · 오류 줄 없음`, [(await callsOf("chat_tile_set_model", y12)).length, await ev(`!!document.querySelector('${L} [data-chat-tile-error]')`)], [0, false]);
    await press("Escape");
  } else {
    check(`Y12 ${tag} — 아는 대화: 잠김 없음`, [ym?.locked, ym?.why], [false, null]);
    await defaultRowClick();
    await sleep(400);
    await press("Escape");
    await sleep(200);
    yc = await ychip();
    check(`Y12 ${tag} — set_model{""} · 오류 줄 없음 · 확인 전 칩 Default`,
      [(await callsOf("chat_tile_set_model", y12)).map((a) => a.model), await ev(`!!document.querySelector('${L} [data-chat-tile-error]')`), yc?.name, yc?.dim], [[""], false, "Default", false]);
    await emit({ t: "cliDefault", model: "gpt-6.2-sol", effort: "high", defaultKnown: true }, CHAT);
    await sleep(400);
    yc = await ychip();
    check(`Y12 ${tag} — 확인 뒤 흐린 실제 이름`, [yc?.name, yc?.dim], ["GPT-6.2-Sol", true]);
    await shot(`y12-${tag}-back.png`);
  }
  await ev(`(window.__ctSnap = null, 1)`);
  check(`Y12 ${tag} 예외 0`, errors.slice(), []);
}

// Z9 원격 창 — Claude 모델 메뉴를 열면 설정 읽기 한 번 · 답이 강도 머리를 채운다
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__ctSnap = ${JSON.stringify({ cli: "claude", status: "ready", cliMode: CMODE, commands: CLAUDE_CMDS, cliDefault: { model: "claude-fable-5-2", effort: null } })}, 1)`);
await pushMirror({ ...MIRROR_PANE, chat: { ...MIRROR_PANE.chat, cli: "claude" } });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]') && ${CHIP}?.getAttribute('aria-disabled') !== 'true'`, 8000);
await sleep(400);
const z9 = await callCount();
if (!(await openModelMenu())) await ev(`(${CHIP}.click(), 1)`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
await sleep(300);
check("Z9 원격 창 — 설정 읽기 한 번", (await callsOf("chat_tile_cli_settings", z9)).map((a) => a.chat), [CHAT]);
await emit({ t: "cliDefault", model: "claude-fable-5-2", effort: "high" }, CHAT);
await sleep(400);
check("Z9 원격 창 — 강도 머리 Default High", (await ymenu())?.now, "Default High");
await shot("z9-remote-menu.png");
await press("Escape");
await ev(`(window.__ctSnap = null, 1)`);
check("Z9 원격 창 예외 0", errors.slice(), []);

done();
