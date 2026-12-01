// 헤드리스 검증 — **채팅 모양 AI 타일 · 입력 칸 아랫줄(사이드 채팅과 같은 배치)**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// U1 왼쪽 무리 = [+] · 맥락 · 백그라운드(차례대로) · 오른쪽 무리 = 권한 모드 칩 · 모델 칩 · 보내기(권한 칩은 모델 칩 바로 왼쪽)
// U2 권한 메뉴는 입력 칸 상자 오른쪽 끝에 맞춘다 · 타일 안 — 보통 폭 · 좁은 타일(440) · 아주 좁은 타일(360) · Codex 두 축 풍선
// U3 좁은 타일 — 줄이 넘치지 않는다 · 맥락 숫자부터 접고(고리만) 고르는 칩은 남는다
// U4 [+] = 메뉴 없이 파일 고르기(2026-12-01) · MCP 풍선은 맥락 고리 › MCP 줄 · 풍선이 열린 채 Esc 는 풍선만 닫는다(정지 없음)
// U5 답 속 그림(`![](절대 경로)` · 상대 경로 · 그림 링크) 이 `<img>` 로 선다(타일 폴더 기준 · local_read_preview)
// 그림: 보통 폭 · 좁은 타일 · Codex 메뉴 · 맥락 고리의 MCP 풍선 · 밝은/어두운 테마.
//
//   node scripts/dev/run-harness.mjs chat-tile-composer-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, clickAt, check, bootPage, callsOf, callCount, emit, L, press, openCT, closeCT, CMODE, CXMODE,
  COLLAB, READY_C, setRecord, setLabel, setSubGen, done
} from "./chat-tile-kit.mjs";

setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;

const size = async (width, height = 860) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(600);
};
const themeNow = await ev(`document.documentElement.dataset.theme ?? ''`);
const setTheme = (v) => ev(`(${JSON.stringify(v)} ? (document.documentElement.dataset.theme = ${JSON.stringify(v)}) : delete document.documentElement.dataset.theme, 1)`);

/** 아랫줄 — 무리 · 차례 · 넘침 · 칩 폭 · 맥락 글자 보임 */
const row = () =>
  evj(`(() => { const r = document.querySelector('${L}'); const w = r?.querySelector('[data-flip-composer] .wrap'); if (!w) return 'null'; const W = w.getBoundingClientRect();
    const q = (s) => r.querySelector(s); const B = (e) => (e ? e.getBoundingClientRect() : null);
    const lead = q('[data-flip-leading]'), inf = q('[data-flip-in-field]'), rowEl = w.querySelector('.row');
    const plus = q('[data-chat-tile-plus]'), ctx = q('[data-chat-tile-context]'), cmp = q('[data-chat-tile-compact-inline]'), bg = q('[data-chat-tile-bg-chip]'), mode = q('[data-chat-tile-mode-chip]'), model = q('[data-chat-model-chip]');
    const sendEl = q('[data-flip-send]') ?? q('[data-flip-interrupt]');
    const shown = (e) => !!e && e.getBoundingClientRect().width > 0;
    const left = [plus, ctx, cmp, bg].filter(shown), right = [mode, model, sendEl];
    const inW = (e) => { const b = B(e); return b.left >= W.left - 0.5 && b.right <= W.right + 0.5; };
    const order = (xs) => xs.every((e, i) => i === 0 || B(e).left >= B(xs[i - 1]).right - 0.5);
    const mid = (e) => (B(e).top + B(e).bottom) / 2;
    const word = ctx?.querySelector('.ctm-word');
    return JSON.stringify({
      leftGroup: left.every((e) => lead.contains(e)), rightGroup: inf.contains(mode) && inf.contains(model),
      leftOrder: order(left), rightOrder: order(right), modeBesideModel: B(model).left - B(mode).right <= 8,
      oneLine: [...left, ...right].every((e) => Math.abs(mid(e) - mid(sendEl)) < 3),
      inBox: [...left, ...right].every(inW), noOverlap: B(lead).right <= B(inf).left + 0.5 && B(inf).right <= B(sendEl).left + 0.5,
      noScroll: rowEl.scrollWidth <= rowEl.clientWidth + 1,
      modeW: Math.round(B(mode).width), modeCut: (() => { const s = mode.querySelector('.cm-word, .cx-word'); return !!s && s.scrollWidth > s.clientWidth + 1; })(),
      modelW: Math.round(B(model).width), ctxWord: word ? getComputedStyle(word).display !== 'none' : null, leafW: Math.round(r.getBoundingClientRect().width) }); })()`);
/** 권한 메뉴(Claude · Codex 같은 표지) — 입력 칸 상자 오른쪽 끝에 맞춤 · 타일 몸 · 화면 안 · 상자 폭을 넘지 않음 */
const modeMenuPlace = () =>
  evj(`(() => { const m = document.querySelector('[data-chat-tile-mode-menu]'); const w = document.querySelector('${L} [data-flip-composer] .wrap'); const f = document.querySelector('${L} [data-chat-tile-face]');
    if (!m || !w || !f) return 'null'; const M = m.getBoundingClientRect(), W2 = w.getBoundingClientRect(), F = f.getBoundingClientRect();
    return JSON.stringify({ rightAligned: Math.abs(M.right - W2.right) < 1.5, inTile: M.left >= F.left - 0.5 && M.right <= F.right + 0.5 && M.top >= F.top - 0.5 && M.bottom <= F.bottom + 0.5,
      inScreen: M.left >= 0 && M.right <= innerWidth + 0.5 && M.top >= 0 && M.bottom <= innerHeight + 0.5, notWider: M.width <= W2.width + 0.5, above: M.bottom <= W2.top + 0.5,
      scrolls: m.scrollHeight <= m.clientHeight + 1 || getComputedStyle(m).overflowY === 'auto' }); })()`);
const openMode = async () => {
  await clickAt(`document.querySelector('${L} [data-chat-tile-mode-chip]')`);
  return waitFor(`!!document.querySelector('[data-chat-tile-mode-menu]')`, 3000);
};
const plusBtnInfo = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-plus]'); if (!b) return 'null';
    return JSON.stringify({ label: b.getAttribute('aria-label'), title: b.getAttribute('title') ?? b.getAttribute('data-tip'), haspopup: b.hasAttribute('aria-haspopup'), expanded: b.getAttribute('aria-expanded'),
      on: b.classList.contains('on'), icon: !!b.querySelector('svg') }); })()`);
/** 누른 뒤 메뉴가 떴는가 — 이제는 늘 false 여야 한다 */
const openPlus = async () => {
  await clickAt(`document.querySelector('${L} [data-chat-tile-plus]')`);
  return waitFor(`!!document.querySelector('[data-toolbar-menu]')`, 800);
};
const MCP_ROWS = [
  { name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true },
  { name: "blender", state: "connected", auth: null, tools: 5, scope: "user" },
];
/** 맥락 고리 → 맥락 풍선의 MCP 요약 줄 → MCP 풍선 */
const mcpFromRing = async () => {
  await clickAt(`document.querySelector('${L} [data-chat-tile-context]')`);
  if (!(await waitFor(`!!document.querySelector('[data-chat-tile-context-mcp]')`, 2000))) return false;
  await clickAt(`document.querySelector('[data-chat-tile-context-mcp]')`);
  return waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 2000);
};

// ═══ U1 · U2 Claude — 보통 폭 ═══════════════════════════════════════════════════════════
let s = await openCT("claude", { status: "ready", cliMode: CMODE });
let C = s.chat.chatId;
await emit({ t: "contextUsage", used: 36149, window: 1000000, source: "turn" }, C);
await emit({ t: "backgroundTasks", tasks: [{ id: "a1", kind: "agent", description: "하네스", startedAt: Date.now() - 60_000 }] }, C);
await sleep(500);
let r = await row();
check("U1 보통 폭 — 왼쪽 = [+] · 맥락 · 백그라운드 · 오른쪽 = 권한 · 모델 · 보내기 · 한 줄 · 상자 안 · 넘침 없음",
  [r?.leftGroup, r?.rightGroup, r?.leftOrder, r?.rightOrder, r?.modeBesideModel, r?.oneLine, r?.inBox, r?.noOverlap, r?.noScroll, r?.ctxWord, r?.modeCut],
  [true, true, true, true, true, true, true, true, true, true, false]);
await shot("u1-normal.png");
check("U2 보통 폭 — Claude 권한 메뉴 열림", await openMode(), true);
check("U2 보통 폭 — 메뉴 = 입력 칸 상자 오른쪽 끝 · 타일 안 · 상자 위", await modeMenuPlace().then((m) => m && [m.rightAligned, m.inTile, m.inScreen, m.notWider, m.above]), [true, true, true, true, true]);
await shot("u2-mode-menu-normal.png");
await press("Escape");
check("U2 Esc → 메뉴 닫힘 · 칩에 포커스", [await ev(`!document.querySelector('[data-chat-tile-mode-menu]')`), await ev(`document.activeElement?.hasAttribute('data-chat-tile-mode-chip') ?? false`)], [true, true]);

// 밝은 · 어두운 테마
for (const [theme, label] of [["light", "light"], [themeNow, "dark"]]) {
  await setTheme(theme);
  await sleep(250);
  await shot(`u1-normal-${label}.png`);
}

// ═══ U3 좁은 타일 — 맥락 [압축] 까지 선 가장 붐비는 줄 ═════════════════════════════════════
await emit({ t: "contextUsage", used: 900000, window: 1000000, source: "turn" }, C);
await sleep(300);
for (const w of [440, 360]) {
  await size(w);
  r = await row();
  check(`U3 ${w}px — 무리 · 차례 그대로 · 한 줄 · 상자 안 · 겹침 · 넘침 없음`, [r?.leftGroup, r?.rightGroup, r?.leftOrder, r?.rightOrder, r?.oneLine, r?.inBox, r?.noOverlap, r?.noScroll], [true, true, true, true, true, true, true, true]);
  check(`U3 ${w}px — 고르는 칩은 남는다(권한 ≥ 40px · 모델 ≥ 48px)`, [r?.modeW >= 40, r?.modelW >= 48], [true, true]);
  console.log(`  (${w}px — 타일 ${r?.leafW} · 권한 ${r?.modeW} · 모델 ${r?.modelW} · 맥락 글자 ${r?.ctxWord})`);
  await shot(`u3-narrow-${w}.png`);
  check(`U3 ${w}px — 권한 메뉴 열림`, await openMode(), true);
  check(`U3 ${w}px — 메뉴 = 상자 오른쪽 끝 · 타일 안 · 상자 폭 이하`, await modeMenuPlace().then((m) => m && [m.rightAligned, m.inTile, m.inScreen, m.notWider]), [true, true, true, true]);
  await shot(`u3-narrow-${w}-mode-menu.png`);
  await press("Escape");
}
check("U3 360px — [압축] · 맥락 숫자 접힘(고리만)", [(await row())?.ctxWord, await ev(`!document.querySelector('${L} [data-chat-tile-compact-inline]')?.getBoundingClientRect().width`)], [false, true]);
await size(440);
check("U3 440px + [압축] — 숫자만 접힘 · [압축] 은 남음", [(await row())?.ctxWord, await ev(`document.querySelector('${L} [data-chat-tile-compact-inline]')?.getBoundingClientRect().width > 0`)], [false, true]);
await emit({ t: "contextUsage", used: 36149, window: 1000000, source: "turn" }, C);
await sleep(300);
check("U3 440px · [압축] 없음 — 숫자 보임(목업 2절) · 360px — 고리만", [(await row())?.ctxWord, await size(360).then(row).then((x) => x?.ctxWord)], [true, false]);
await size(440);
await shot("u3-narrow-440-plain.png");
await setTheme("light");
await sleep(250);
await size(360);
await shot("u3-narrow-360-light.png");
await setTheme(themeNow);
await size(1280);

// ═══ U4 [+] = 파일 업로드(메뉴 없음) · MCP 풍선 = 맥락 고리 › MCP 줄(2026-12-01) ══════════════════
await ev(`(() => { const i = document.querySelector('${L} [data-chat-tile-pick]'); window.__picked = 0; i.click = () => { window.__picked += 1; }; return 1; })()`);
check("U4 [+] 누름 → 메뉴 안 열림 · 숨은 파일 고르기 한 번", [await openPlus(), await ev(`window.__picked`)], [false, 1]);
check("U4 [+] 단추 = 파일 업로드 · 메뉴 표지 없음(aria-haspopup · aria-expanded · on)", await plusBtnInfo(),
  { label: "파일 업로드", title: "파일 업로드", haspopup: false, expanded: null, on: false, icon: true });
await clickAt(`document.querySelector('${L} [data-chat-tile-plus]')`);
await sleep(200);
check("U4 [+] 다시 누름 → 또 파일 고르기(열림 상태 없음) · 메뉴 없음", [await ev(`window.__picked`), await ev(`!document.querySelector('[data-toolbar-menu]')`)], [2, true]);
await emit({ t: "mcpStatus", source: "list", servers: MCP_ROWS }, C);
await sleep(200);
let c0 = await callCount();
check("U4 맥락 고리 › MCP 줄 → 맥락 풍선 닫힘 · MCP 풍선 · CLI 에 한 번 묻는다", await mcpFromRing().then(async (ok) =>
  [ok, await ev(`!document.querySelector('[data-chat-tile-context-popover]')`), await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 2000), (await callsOf("chat_tile_mcp_status", c0)).length]), [true, true, true, 1]);
await shot("u4-ring-mcp.png");
await setTheme("light");
await sleep(250);
await shot("u4-ring-mcp-light.png");
await setTheme(themeNow);
await press("Escape");
check("U4 Esc → MCP 풍선 닫힘", await ev(`!document.querySelector('[data-chat-tile-mcp-popover]')`), true);
// 턴 중 — 풍선이 열린 채 Esc 는 풍선만(정지 없음) · 입력 칸으로 포커스
await emit({ t: "turnStarted", turn: "u4" }, C);
await sleep(300);
await mcpFromRing();
c0 = await callCount();
await press("Escape");
check("U4 턴 중 MCP 풍선 열린 채 Esc → 풍선만 닫힘 · 정지 없음 · 입력 칸에 포커스",
  [await ev(`!document.querySelector('[data-chat-tile-mcp-popover]')`), (await callsOf("chat_tile_interrupt", c0)).length, await ev(`document.activeElement?.hasAttribute('data-flip-input') ?? false`)], [true, 0, true]);
// 한 번에 하나 — MCP 풍선이 열린 채 권한 칩을 누르면 풍선이 닫히고 권한 메뉴만
await mcpFromRing();
await clickAt(`document.querySelector('${L} [data-chat-tile-mode-chip]')`);
check("U4 한 번에 하나 — 권한 칩 누름 → MCP 풍선 닫힘 · 권한 메뉴", [await waitFor(`!document.querySelector('[data-chat-tile-mcp-popover]')`, 2000), await waitFor(`!!document.querySelector('[data-chat-tile-mode-menu]')`, 2000)], [true, true]);
await press("Escape");
await emit({ t: "turnEnded", turn: "u4", outcome: "ok", message: null }, C);
await sleep(300);

// ═══ U5 답 속 그림 ══════════════════════════════════════════════════════════════════════
await setRecord([
  { role: "user", text: "차트 그려 줘", truncated: false, images: 0, tool: null, at: Date.now() - 3000 },
  { role: "assistant", text: "만들었습니다.\n\n![차트](C:/src/proj/out/chart.png)\n\n상대 경로: ![상대](img/rel.png)\n\n링크: [첨부 그림](C:/Users/h/AppData/Roaming/aynx-dev/attachments/0001/pic.png)", truncated: false, images: 0, tool: null, at: Date.now() - 2000 },
]);
await ev(`(window.__previews = [], 1)`);
await emit({ ...READY_C, conversationId: "3d6e1f20-8b9c-4dae-8f10-223344556677" }, C);
await emit({ t: "turnStarted", turn: "u5" }, C);
await emit({ t: "turnEnded", turn: "u5", outcome: "ok", message: null }, C);
const imgsUp = await waitFor(`document.querySelectorAll('${L} [data-item="assistant"] img.md-img').length === 2`, 6000);
if (!imgsUp) console.log("  (그림:", await ev(`JSON.stringify([...document.querySelectorAll('${L} [data-item="assistant"]')].map((a) => [a.querySelectorAll('img').length, a.innerHTML.slice(0, 600)]))`), ")");
// 경로 그림 링크([글](C:/…png))는 미리 읽지만 경로 링크 칩으로 그린다(MarkdownBlocks 의 경로 링크 갈래 — 사이드 채팅도 같다)
check("U5 답 속 그림(절대 · 상대) 둘이 <img> 로 선다", imgsUp, true);
const pv = await evj(`JSON.stringify(window.__previews)`);
console.log("  (읽은 경로:", JSON.stringify(pv), ")");
check("U5 읽은 경로 — 절대 · 타일 폴더 기준 상대 · 앱 첨부", [pv.some((p) => /out[\\/]chart\.png$/.test(p)), pv.some((p) => /^C:[\\/]src[\\/]proj[\\/]img[\\/]rel\.png$/i.test(p)), pv.some((p) => /attachments[\\/]0001[\\/]pic\.png$/.test(p))], [true, true, true]);
await ev(`document.querySelector('${L} [data-item="assistant"] img.md-img')?.scrollIntoView({ block: 'center' })`);
await sleep(300);
await shot("u5-answer-images.png");
// 백그라운드 작업이 남으면 닫기가 확인 상자를 띄운다 — 비우고 닫는다
await emit({ t: "backgroundTasks", tasks: [] }, C);
await sleep(300);
await closeCT(s);
check("Claude 타일 닫힘", await waitFor(`!document.querySelector('[data-chat-tile-face]')`, 3000), true);

// ═══ U2 Codex — 두 축 풍선 · 보통 · 좁은 타일 ════════════════════════════════════════════
s = await openCT("codex", { status: "ready", permMode: null, cliMode: CXMODE, cliCollab: { mode: "default", choices: COLLAB } });
C = s.chat.chatId;
await sleep(300);
r = await row();
check("U2 Codex — 권한 칩은 모델 칩 바로 왼쪽 · 오른쪽 무리", [r?.rightGroup, r?.rightOrder, r?.modeBesideModel, r?.noScroll], [true, true, true, true]);
for (const w of [1280, 440, 360]) {
  await size(w);
  check(`U2 Codex ${w}px — 두 축 풍선 열림`, await openMode(), true);
  check(`U2 Codex ${w}px — 풍선 = 상자 오른쪽 끝 · 타일 안 · 상자 폭 이하 · 넘치면 안에서 구른다`,
    await modeMenuPlace().then((m) => m && [m.rightAligned, m.inTile, m.inScreen, m.notWider, m.scrolls]), [true, true, true, true, true]);
  await shot(`u2-codex-menu-${w}.png`);
  await press("Escape");
}
await size(1280);
await closeCT(s);

check("콘솔 오류 없음", errors, []);
done();
