// 헤드리스 검증 — **채팅 모양 AI 타일 · 입력 칸 아랫줄(사이드 채팅과 같은 배치)**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// U1 왼쪽 무리 = [+] · 맥락 · 백그라운드(차례대로) · 오른쪽 무리 = 권한 모드 칩 · 모델 칩 · 보내기(권한 칩은 모델 칩 바로 왼쪽)
// U2 권한 메뉴는 입력 칸 상자 오른쪽 끝에 맞춘다 · 타일 안 — 보통 폭 · 좁은 타일(440) · 아주 좁은 타일(360) · Codex 두 축 풍선
// U3 좁은 타일 — 줄이 넘치지 않는다 · 맥락 숫자부터 접고(고리만) 고르는 칩은 남는다
// U4 [+] = 메뉴 없이 파일 고르기(2026-12-01) · MCP 풍선은 맥락 고리 › MCP 줄 · 풍선이 열린 채 Esc 는 풍선만 닫는다(정지 없음)
// U5 답 속 그림(`![](절대 경로)` · 상대 경로 · 그림 링크) 이 `<img>` 로 선다(타일 폴더 기준 · local_read_preview)
// U6 계기에 속도가 서도 바탕 · 테두리 없는 글 · 백그라운드 칩과 띄움 · 호버는 채운 칩보다 옅은 바탕 · 좁은 타일에서도 한 줄(2026-12-05)
//    호버 카드 · 클릭 창 위 칸 = 같은 읽는 칸 · 클릭 창 = 읽는 칸 → MCP → 압축(구분선은 칸 앞에만)
// U7 [맨 아래로] — 위로 올린 사이 새 내용이 오면 단추가 강조색 · 올리기만 하거나 턴이 끝나 줄이 기록으로 넘어가는 것은 아니다
//    기록 끝 가운데의 원(입력 상자에 닿지 않음) · 떠도 입력 상자 윤곽은 그대로 · 단추 위의 휠은 기록을 굴린다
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

/** 아랫줄 — 무리 · 차례 · 넘침 · 칩 폭 · 사용량 글은 윗변(아랫줄 밖) */
const row = () =>
  evj(`(() => { const r = document.querySelector('${L}'); const w = r?.querySelector('[data-flip-composer] .wrap'); if (!w) return 'null'; const W = w.getBoundingClientRect();
    const q = (s) => r.querySelector(s); const B = (e) => (e ? e.getBoundingClientRect() : null);
    const lead = q('[data-flip-leading]'), inf = q('[data-flip-in-field]'), rowEl = w.querySelector('.row');
    const plus = q('[data-chat-tile-plus]'), ctx = q('[data-chat-tile-context]'), cmp = q('[data-chat-tile-compact-inline]'), bg = q('[data-chat-tile-bg-chip]'), mode = q('[data-chat-tile-mode-chip]'), model = q('[data-chat-model-chip]');
    const sendEl = q('[data-flip-send]') ?? q('[data-flip-interrupt]');
    const shown = (e) => !!e && e.getBoundingClientRect().width > 0;
    const left = [plus, cmp, bg].filter(shown), right = [mode, model, sendEl];
    const inW = (e) => { const b = B(e); return b.left >= W.left - 0.5 && b.right <= W.right + 0.5; };
    const order = (xs) => xs.every((e, i) => i === 0 || B(e).left >= B(xs[i - 1]).right - 0.5);
    const mid = (e) => (B(e).top + B(e).bottom) / 2;
    return JSON.stringify({
      leftGroup: left.every((e) => lead.contains(e)), rightGroup: inf.contains(mode) && inf.contains(model),
      leftOrder: order(left), rightOrder: order(right), modeBesideModel: B(model).left - B(mode).right <= 8,
      oneLine: [...left, ...right].every((e) => Math.abs(mid(e) - mid(sendEl)) < 3),
      inBox: [...left, ...right].every(inW), noOverlap: B(lead).right <= B(inf).left + 0.5 && B(inf).right <= B(sendEl).left + 0.5,
      noScroll: rowEl.scrollWidth <= rowEl.clientWidth + 1,
      modeW: Math.round(B(mode).width), modeCut: (() => { const s = mode.querySelector('.cm-word, .cx-word'); return !!s && s.scrollWidth > s.clientWidth + 1; })(),
      modelW: Math.round(B(model).width), ctxEdge: ctx ? !!ctx.closest('[data-flip-legend]') && !lead.contains(ctx) : null, leafW: Math.round(r.getBoundingClientRect().width) }); })()`);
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
check("U1 보통 폭 — 왼쪽 = [+] · 백그라운드 · 사용량은 윗변 · 오른쪽 = 권한 · 모델 · 보내기 · 한 줄 · 상자 안 · 넘침 없음",
  [r?.leftGroup, r?.rightGroup, r?.leftOrder, r?.rightOrder, r?.modeBesideModel, r?.oneLine, r?.inBox, r?.noOverlap, r?.noScroll, r?.ctxEdge, r?.modeCut],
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
  console.log(`  (${w}px — 타일 ${r?.leafW} · 권한 ${r?.modeW} · 모델 ${r?.modelW} · 사용량 윗변 ${r?.ctxEdge})`);
  await shot(`u3-narrow-${w}.png`);
  check(`U3 ${w}px — 권한 메뉴 열림`, await openMode(), true);
  check(`U3 ${w}px — 메뉴 = 상자 오른쪽 끝 · 타일 안 · 상자 폭 이하`, await modeMenuPlace().then((m) => m && [m.rightAligned, m.inTile, m.inScreen, m.notWider]), [true, true, true, true]);
  await shot(`u3-narrow-${w}-mode-menu.png`);
  await press("Escape");
}
check("U3 360px — 바깥 [압축] 없음 · 사용량 글은 윗변", [(await row())?.ctxEdge, await ev(`!document.querySelector('${L} [data-chat-tile-compact-inline]')`)], [true, true]);
await size(440);
check("U3 440px — 바깥 [압축] 없음 · 사용량 글은 윗변", [(await row())?.ctxEdge, await ev(`!document.querySelector('${L} [data-chat-tile-compact-inline]')`)], [true, true]);
await emit({ t: "contextUsage", used: 36149, window: 1000000, source: "turn" }, C);
await sleep(300);
check("U3 440px · 360px — 사용량 글은 윗변 그대로", [(await row())?.ctxEdge, await size(360).then(row).then((x) => x?.ctxEdge)], [true, true]);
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
  { role: "user", text: "차트 그려 줘", truncated: false, images: 0, tool: null, at: Date.now() - 74_200 },
  { role: "assistant", text: "만들었습니다.\n\n![차트](C:/src/proj/out/chart.png)\n\n상대 경로: ![상대](img/rel.png)\n\n링크: [첨부 그림](C:/Users/h/AppData/Roaming/aynx-dev/attachments/0001/pic.png)", truncated: false, images: 0, tool: null, at: Date.now() - 2000 },
]);
await ev(`(window.__previews = [], 1)`);
await emit({ ...READY_C, conversationId: "3d6e1f20-8b9c-4dae-8f10-223344556677" }, C);
await emit({ t: "turnStarted", turn: "u5" }, C);
await emit({ t: "turnEnded", turn: "u5", outcome: "ok", message: null }, C);
const imgsUp = await waitFor(`document.querySelectorAll('${L} [data-item="assistant"] img.md-img:not(.link-img)').length === 2`, 6000);
if (!imgsUp) console.log("  (그림:", await ev(`JSON.stringify([...document.querySelectorAll('${L} [data-item="assistant"]')].map((a) => [a.querySelectorAll('img').length, a.innerHTML.slice(0, 600)]))`), ")");
check("U5 답 속 그림(절대 · 상대) 둘이 <img> 로 선다", imgsUp, true);
// 경로 그림 링크([글](C:/…png))는 경로 링크 글 뒤에 link-img 그림이 하나 더 선다(MarkdownBlocks 의 경로 링크 갈래)
check("U5 경로 그림 링크 — 링크 뒤 link-img 하나", await waitFor(`document.querySelectorAll('${L} [data-item="assistant"] img.md-img.link-img').length === 1`, 3000), true);
const pv = await evj(`JSON.stringify(window.__previews)`);
console.log("  (읽은 경로:", JSON.stringify(pv), ")");
check("U5 읽은 경로 — 절대 · 타일 폴더 기준 상대 · 앱 첨부", [pv.some((p) => /out[\\/]chart\.png$/.test(p)), pv.some((p) => /^C:[\\/]src[\\/]proj[\\/]img[\\/]rel\.png$/i.test(p)), pv.some((p) => /attachments[\\/]0001[\\/]pic\.png$/.test(p))], [true, true, true]);
await ev(`document.querySelector('${L} [data-item="assistant"] img.md-img')?.scrollIntoView({ block: 'center' })`);
await sleep(300);
await shot("u5-answer-images.png");
// 답 줄 단추 바로 오른쪽의 총 소요 시간 — 연 사람 말 ~ 마지막 기록(72.2초) · 복사 단추와 같이 호버 때만(가장 아래 답도)
const ttLook = () => evj(`(() => { const m = document.querySelector('${L} [data-msg-time]'); if (!m) return 'null'; const btns = [...m.closest('.mcopy').querySelectorAll('button')]; const b = btns.at(-1).getBoundingClientRect(); const r = m.getBoundingClientRect();
  return JSON.stringify({ text: m.textContent.trim(), op: getComputedStyle(m).opacity, copyOp: getComputedStyle(btns[0]).opacity, gap: Math.round(r.left - b.right), title: m.title }); })()`);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
await sleep(300);
let tt = await ttLook();
check("U5 총 소요 시간 — 호버 없으면 복사 단추와 같이 숨음(가장 아래 답도)", tt && [tt.text, tt.op, tt.copyOp], ["1분 12초", "0", "0"]);
const ansAt = await evj(`JSON.stringify((() => { const r = document.querySelector('${L} [data-item="assistant"]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 10 }; })())`);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ansAt.x, y: ansAt.y });
await sleep(300);
tt = await ttLook();
check("U5 호버 — 단추 바로 오른쪽에 총 소요 시간이 함께 비침", tt && [tt.op, tt.copyOp, tt.gap >= 0 && tt.gap <= 8, tt.title.startsWith("이 턴의 총 소요 시간")], ["1", "1", true, true]);
await shot("u5-turn-time-hover.png");
// ═══ U6 계기 + 속도 + 백그라운드 — 알약은 백그라운드 칩만 ═══════════════════════════════════
await emit({ t: "turnSpeed", tokS: 48, tokens: 612, genMs: 12700, ttftMs: 1800, samples: [30, 42, 51, 47, 55, 49], live: false, paused: false, exact: true }, C);
await sleep(300);
const meterLook = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-telemetry]'); const b = document.querySelector('${L} [data-chat-tile-bg-chip]'); if (!c || !b) return 'null';
    const cs = getComputedStyle(c); const clear = (v) => v === 'transparent' || /^rgba\\(.*,\\s*0\\)$/.test(v);
    return JSON.stringify({ clear: clear(cs.backgroundColor), noBorder: parseFloat(cs.borderTopWidth) === 0 && cs.boxShadow === 'none', bg: cs.backgroundColor, chipBg: getComputedStyle(b).backgroundColor,
      edge: !!c.closest('[data-flip-legend]') && !c.closest('[data-flip-leading]'), spark: !!c.querySelector('[data-chat-tile-speed-spark]') }); })()`);
let ml = await meterLook();
check("U6 속도 + 백그라운드 — 계기는 윗변 새긴 글 · 바탕 · 테두리 없음 · 스파크라인", ml && [ml.clear, ml.noBorder, ml.spark, ml.edge], [true, true, true, true]);
await shot("u6-speed-bg.png");
const meterAt = await evj(`JSON.stringify((() => { const r = document.querySelector('${L} [data-chat-tile-telemetry]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })())`);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: meterAt.x, y: meterAt.y });
await sleep(250);
ml = await meterLook();
check("U6 호버 — 옅은 바탕(투명 아님 · 채운 백그라운드 칩과 다른 색)", ml && [ml.clear, ml.bg !== ml.chipBg], [false, true]);
await shot("u6-speed-bg-hover.png");
// 호버 툴팁 카드 없음 · 클릭 팝오버 = 컴팩트 폭(≤260px) · 읽는 칸(`ChatTileTelemetryReadout`)
const readoutOf = (root) =>
  evj(`(() => { const p = document.querySelector('${root}'); if (!p) return 'null'; const c = p.querySelector('[data-telemetry-section="context"]'); const s = p.querySelector('[data-telemetry-section="speed"]'); const sp = s?.querySelector('[data-chat-tile-speed-spark]');
    return JSON.stringify({ tokens: c?.querySelector('[data-chat-tile-context-tokens]')?.textContent.trim() ?? null, ctxSub: c?.querySelector('.ro-sub')?.textContent.trim() ?? null, bar: !!c?.querySelector('.ro-bar'),
      speed: s?.querySelector('.ro-v')?.textContent.trim() ?? null, speedSub: s?.querySelector('.ro-sub')?.textContent.trim() ?? null, spark: sp ? [sp.getAttribute('width'), sp.getAttribute('height')] : null }); })()`);
const READOUT = { tokens: "36.1k / 1M · 4%", ctxSub: "마지막 턴 기준", bar: true, speed: "48 tok/s", speedSub: "실측 · 첫 토큰 1.8s · 출력 612 tok · 생성 12.7s", spark: ["56", "16"] };
await sleep(500);
check("U6 호버 툴팁 카드 없음", await ev(`!document.querySelector('[data-chat-tile-telemetry-tip]')`), true);
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
await sleep(200);
await clickAt(`document.querySelector('${L} [data-chat-tile-context]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-context-popover]')`, 2000);
await sleep(300);
check("U6 클릭 창 — 읽는 칸 · 컴팩트 폭(≤260) · 호버 카드 없음", [await readoutOf("[data-chat-tile-context-popover]"), await ev(`document.querySelector('[data-chat-tile-context-popover]').getBoundingClientRect().width <= 261`), await ev(`!document.querySelector('[data-chat-tile-telemetry-tip]')`)], [READOUT, true, true]);
check("U6 클릭 창 — 구분선은 칸 앞에만(맨 끝 · 연달음 없음) · 지침 칸 없이 [지금 압축] 은 글 길이만큼 오른쪽 끝",
  await evj(`(() => { const p = document.querySelector('[data-chat-tile-context-popover]'); const k = [...p.children]; const a = p.querySelector('.ctp-act').getBoundingClientRect(); const g = p.querySelector('[data-chat-tile-compact]').getBoundingClientRect();
    return JSON.stringify([k.every((c, n) => !c.classList.contains('ctp-rule') || (n + 1 < k.length && !k[n + 1].classList.contains('ctp-rule'))), !p.querySelector('[data-chat-tile-compact-instr]') && g.width < a.width - 1 && Math.abs(g.right - a.right) < 1]); })()`),
  [true, true]);
await shot("u6-speed-popover.png");
await press("Escape");
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
await sleep(200);
await size(360);
r = await row();
check("U6 360px · 속도 + 백그라운드 — 한 줄 · 상자 안 · 겹침 · 넘침 없음", [r?.oneLine, r?.inBox, r?.noOverlap, r?.noScroll], [true, true, true, true]);
await shot("u6-speed-bg-360.png");
await size(1280);

// ═══ U7 [맨 아래로] 의 새 내용 강조 ════════════════════════════════════════════════════
const jumpNow = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-flip-jump]'); if (!b) return 'null'; const probe = document.createElement('i'); probe.style.color = 'var(--accent)'; b.append(probe); const accent = getComputedStyle(probe).color; probe.remove();
    return JSON.stringify([b.dataset.flipJump, getComputedStyle(b).backgroundColor === accent]); })()`);
const bodyUp = async () => {
  await ev(`(document.querySelector('${L} [data-viewer-body]').scrollTop = 0, 1)`);
  await sleep(500);
};
const U7_TEXT = Array.from({ length: 60 }, (_, i) => `줄 ${i + 1}`).join("\n\n");
const u7Rec = [
  { role: "user", text: "길게 써 줘", truncated: false, images: 0, tool: null, at: Date.now() - 3000 },
  { role: "assistant", text: U7_TEXT, truncated: false, images: 0, tool: null, at: Date.now() - 2000 },
];
await emit({ t: "turnStarted", turn: "u7" }, C);
await emit({ t: "textDelta", item: "u7a", text: U7_TEXT }, C);
await sleep(400);
check("U7 맨 아래 — 단추 없음", await jumpNow(), null);
const outline = () => ev(`document.querySelector('${L} [data-flip-outline] .track').getAttribute('d')`);
const outline0 = await outline();
await bodyUp();
check("U7 올리기만 — 보통 단추", await jumpNow(), ["", false]);
check("U7 입력 상자 윤곽은 그대로", (await outline()) === outline0, true);
const jumpBox = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-flip-jump]').getBoundingClientRect(), w = document.querySelector('${L} [data-flip-composer] .wrap').getBoundingClientRect();
    return JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2, size: [b.width, b.height], centered: Math.abs(b.left + b.width / 2 - (w.left + w.width / 2)) < 1, above: b.bottom <= w.top }); })()`);
const jb = await jumpBox();
check("U7 32px 원 · 가운데 · 입력 상자 위", [jb.size, jb.centered, jb.above], [[32, 32], true, true]);
await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: jb.x, y: jb.y, deltaX: 0, deltaY: 120 });
check("U7 단추 위의 휠 → 기록이 굴러간다", await waitFor(`document.querySelector('${L} [data-viewer-body]').scrollTop > 0`, 2000), true);
await bodyUp();
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
await shot("u7-jump-plain.png");
await size(360);
const jn = await jumpBox();
check("U7 360px — 가운데 · 입력 상자 위", [jn.centered, jn.above], [true, true]);
await shot("u7-jump-360.png");
await size(1280);
await bodyUp();
await setRecord(u7Rec);
await emit({ t: "text", item: "u7a", text: U7_TEXT }, C);
await emit({ t: "turnEnded", turn: "u7", outcome: "ok", message: null }, C);
check("U7 턴이 끝나 기록으로 넘어감", await waitFor(`[...document.querySelectorAll('${L} [data-item="user"]')].some((e) => e.textContent.includes('길게 써 줘'))`, 6000), true);
await sleep(500);
check("U7 기록으로 넘어가도 새 내용 아님", await jumpNow(), ["", false]);
await emit({ t: "turnStarted", turn: "u7b" }, C);
await emit({ t: "textDelta", item: "u7b", text: "이어서 한 줄" }, C);
await sleep(400);
check("U7 올려 둔 사이 새 글 → 강조색 단추", await jumpNow(), ["new", true]);
await shot("u7-jump-new.png");
await clickAt(`document.querySelector('${L} [data-flip-jump]')`);
check("U7 누름 → 맨 아래 · 단추 사라짐", await waitFor(`!document.querySelector('${L} [data-flip-jump]')`, 3000), true);
await sleep(1200); // 부드러운 스크롤이 끝난 뒤에 올린다
await bodyUp();
check("U7 다시 올리면 보통 단추", await jumpNow(), ["", false]);
await emit({ t: "turnEnded", turn: "u7b", outcome: "ok", message: null }, C);
await sleep(300);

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
