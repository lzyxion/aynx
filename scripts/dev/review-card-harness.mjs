// 헤드리스 검증 — **작업안 승인 카드는 부른 타일 안에**(docs/log/2026-12-11-plan-card-in-tile.md · 화면 아래 가운데 카드는 걷었다).
// `chat-tile-kit.mjs` 의 스텁 위 — `list_operations` 의 답은 `window.__ops`, 재조회는 창 포커스 한 길로 깨운다(`app/pending-plans`).
//
// ① 부른 타일이 없는 작업안(`origin` 없음 · 못 찾는 스트림) → 카드 · 띠 · 칩 없음, 상태 줄 종 배지만 ·
// ②t 감싸개 셸(라이브 에이전트 아님)도 탭 표식 = 권한 대기 점 · 이름표 "작업안 승인 대기" · 세션 판 AI 카드(plan) ·
// ② 터미널 타일 — 몸 오른쪽 아래 44px 칩(배지 = 대기 수 · 이름표) · 새 작업안이면 카드가 저절로 열림 · xterm 포커스 · 판 · 몸 크기 그대로(resize_session 없음) ·
//   칩 색(다크 · 라이트) = 런처 독 고른 단추와 같은 짝(면 --m3-secondary-container · 아이콘 --m3-on-secondary-container) · 배지 --accent + --on-accent · 대비 ·
// ③ 카드가 칩 위로(오른쪽 끝 맞춤 · 폭 min(430, 몸 − 32)) · Aynx 검토 표지 ·
// ④ 터미널 포커스의 Esc 는 무시 · 칩(진짜 마우스)을 누르면 닫힘 · 같은 작업안 재조회로 다시 안 열림 · 카드 안 포커스의 Esc 는 닫힘 · 닫힌 채 Ctrl+1 무반응(터미널로 감) ·
// ⑤ 둘이면 배지 2 · [거절](진짜 마우스) → reject_operation 하나 · 다음 작업안 · 마지막 거절이면 칩째 걷힘 · 끝까지 xterm 크기 그대로 ·
//   위험 작업안은 [승인]이 처음부터 danger-solid · 한 번 누르면 approve_operation{manual} 하나(두 번 눌러 확인 없음) ·
// ⑤k 카드 키 — Ctrl 누르는 동안 번호(승인 1 · 거절 2) · xterm 포커스에서 Ctrl+2 → reject_operation 하나(xterm 은 키를 못 봄) · 새 작업안 → 다시 열림 ·
//   열린 동안 둘째가 와도 배지만 · Ctrl+1 → approve_operation{manual} 하나 · 잘린 명령의 첫 Ctrl+1 은 펼치기 ·
// ⑥ 채팅 타일 — 대화 끝 · 입력 칸 바로 위 꼬리 카드(기본 펼침 · 빈 대화에서도 칸 바닥) · 탭 표식 이름표 = 작업안 승인 대기 · ⌄ → 한 줄 띠 · [보기] → 다시 카드 · 카드 안 포커스의 Esc 는 접는다 ·
// ⑦ [승인](진짜 마우스 · 입력 칸 포커스) → approve_operation{manual} 하나 · 포커스는 입력 칸에 · 카드가 걷힌다 ·
// ⑦k 입력 칸 포커스에서 Ctrl+2 · Ctrl+1 · 접힌 띠는 키 없음 · 권한 카드가 함께 있으면 권한 카드가 먼저(탭 표식 이름표도 권한 대기) · ⑧ 콘솔 오류 0.
//
//   node scripts/dev/run-harness.mjs review-card-harness.mjs <outdir> --size 1280x860
import { errors, ev, evj, send, sleep, shot, waitFor, key, clickAt, check, W, importApp, bootPage, callsOf, callCount, openChatTile, L, done, ctrlKey, ctrlDown, ctrlUp, emit, cardUp, resolve } from "./chat-tile-kit.mjs";
import fs from "node:fs";
import path from "node:path";
const [OUTDIR = "out"] = process.argv.slice(2);

await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;

const NOW = Date.now();
const plan = (over) => ({
  operationId: "op-x", command: "uptime", targets: ["s1"], cwd: null, validate: null,
  mode: "exec", strategy: "sequential", concurrency: 1, timeoutSeconds: 60,
  state: "awaitingApproval", createdAt: NOW, requestedAt: NOW, expiresAt: null,
  title: null, reason: null, idempotencyKey: null, ...over,
});
const feed = async (ops) => {
  await ev(`(window.__ops = { pending: ${JSON.stringify(ops)}, recent: [] }, 1)`);
  await ev(`(window.dispatchEvent(new Event('focus')), 1)`);
  await sleep(900);
};
/** 이 창의 잎 — 작업안의 `origin` 을 맞추는 열쇠(터미널 = `historyStreamId ?? id` · 채팅 = chatId) */
const leaves = () =>
  evj(`(async () => { const t = await ${W}; const out = []; for (const tab of t.residentWindowTabs()) { const st = [tab.root]; while (st.length) { const x = st.pop();
    if (x.type === 'leaf') out.push({ tab: tab.id, id: x.pane.id, kind: x.pane.kind, stream: x.pane.historyStreamId ?? x.pane.id, chat: x.pane.chat?.chatId ?? null }); else st.push(x.a, x.b); } }
    return JSON.stringify(out); })()`);
const BOX = (id) => `document.querySelector('.pane-box[data-pane="${id}"]')`;
/** 탭 표식(글리프) — 점 · 툴팁 · 이름표 */
const tabGlyph = (tabId) =>
  evj(`(() => { const g = document.querySelector('.tab[data-tab="${tabId}"] .tab-glyph'); if (!g) return 'null';
    return JSON.stringify({ dot: g.dataset.agentDot ?? null, title: g.getAttribute('title'), aria: g.getAttribute('aria-label') }); })()`);
/** 세션 판의 그 타일 카드 — 판을 열지 않고 같은 재료(`windowSessionCards`)를 읽는다 */
const sheetCard = (paneId) =>
  evj(`(async () => { const m = await ${importApp("console/window-cards.ts")}; const c = m.windowSessionCards((k) => k).board.groups.flatMap((g) => g.cards).find((c) => c.paneId === '${paneId}');
    return c ? JSON.stringify({ kind: c.kind, state: c.state, agent: c.agentStatus, plan: c.plan ?? false }) : 'null'; })()`);
const PLAN_WAIT = /^.+ 작업안 승인 대기$/;
const xtermFocused = (id) => ev(`document.activeElement?.classList.contains('xterm-helper-textarea') && !!${BOX(id)}?.contains(document.activeElement)`);
const focusXterm = (id) => ev(`(${BOX(id)}?.querySelector('.xterm-helper-textarea')?.focus(), 1)`);

// ── ① 부른 타일이 없으면 카드도 띠도 없다 ─────────────────────────────────────
// 부팅은 시작 화면이라 터미널이 없다 — 로컬 셸 탭을 하나 연다
await ev(`(async () => { const w = await ${W}; const s = await ${importApp("lib/session.ts")}; w.openInNewTab(s.newLocalPane()); return 1; })()`);
await waitFor(`!!document.querySelector('.pane-box .xterm-helper-textarea')`, 8000);
await sleep(600);
const term = (await leaves()).find((l) => l.kind === "local") ?? null;
check("터미널 잎이 있다", term !== null, true);
/** xterm 이 그리는 판과 타일 몸의 크기 — 칩이 뜨고 져도 같아야 한다(몸을 줄이지 않는다) */
const termSize = () =>
  evj(`(() => { const b = ${BOX(term.id)}; const x = b.querySelector('.xterm-screen').getBoundingClientRect(), P = b.querySelector('.pane-body').getBoundingClientRect(), B = b.getBoundingClientRect();
    return JSON.stringify({ screenW: Math.round(x.width), screenH: Math.round(x.height), bodyH: Math.round(P.height), bodyToBottom: Math.abs(P.bottom - B.bottom) < 1.5 }); })()`);
const FAB_EL = `${BOX(term.id)}.querySelector('[data-plan-fab]')`;
const fab = () =>
  evj(`(() => { const b = ${BOX(term.id)}; const f = b?.querySelector('[data-plan-fab]'); if (!f) return 'null';
    const F = f.getBoundingClientRect(), P = b.querySelector('.pane-body').getBoundingClientRect(), cs = getComputedStyle(f);
    return JSON.stringify({ id: f.dataset.planFab, expanded: f.getAttribute('aria-expanded'), label: f.getAttribute('aria-label'), title: f.getAttribute('title'),
      w: Math.round(F.width), h: Math.round(F.height), round: cs.borderRadius === '50%' || parseFloat(cs.borderRadius) >= F.width / 2 - 0.5,
      dr: Math.round(P.right - F.right), db: Math.round(P.bottom - F.bottom), badge: f.querySelector('[data-plan-fab-count]')?.textContent.trim() ?? null,
      text: f.textContent.trim(), ringAnim: [...f.querySelectorAll('.ring')].some((r) => r.getAnimations().length > 0) }); })()`);
await feed([plan({ operationId: "op-none", title: "부른 타일 없음" }), plan({ operationId: "op-gone", title: "닫힌 타일", origin: { kind: "tile", stream: "gone-stream" } })]);
check("① 카드 · 띠 · 칩 없음", await ev(`document.querySelectorAll('[data-plan-card], [data-plan-strip], [data-plan-tile], [data-plan-fab], .rcard').length`), 0);
check("① 상태 줄 종 배지 = 대기 수(작업안 갈래로 가는 길)", await ev(`document.querySelector('[data-notify-bell] .notify-pill')?.textContent.trim() ?? null`), "2");

// ── ② 터미널 타일 — 오른쪽 아래 플로팅 칩(타일 몸은 줄지 않는다) ─────────────────
await focusXterm(term.id);
const size0 = await termSize();
const rz0 = await callCount();
await feed([plan({
  operationId: "op-t1", title: "nginx 설정 재적용", command: "nginx -t && systemctl reload nginx", targets: ["s1", "s2"],
  expiresAt: NOW + 7 * 60000, origin: { kind: "tile", stream: term.stream },
})]);
const f2 = await fab();
console.log("FAB", JSON.stringify(f2));
check("② 칩 — 머리 작업안 · 열림(저절로) · 이름표", [f2?.id, f2?.expanded, f2?.label, f2?.title], ["op-t1", "true", "작업안 승인 대기 1건", "작업안 승인 대기 1건"]);
check("② 칩 — 44px 원 · 몸 오른쪽 아래 16px 안쪽", [f2?.w, f2?.h, f2?.round, f2?.dr, f2?.db], [44, 44, true, 16, 16]);
check("② 칩 — 배지 1 · 칩 안 글자는 배지뿐", [f2?.badge, f2?.text], ["1", "1"]);
check("② 새 작업안 → 카드가 저절로 한 번 열림 · 다른 카드 · 띠 없음", [await ev(`${BOX(term.id)}.querySelectorAll('[data-plan-tile-pop] [data-plan-card]').length`), await ev(`document.querySelectorAll('.rcard, [data-plan-strip]').length`)], [1, 0]);
check("② xterm 판 · 몸 크기 그대로 · resize_session 없음", [await termSize(), (await callsOf("resize_session", rz0)).length], [size0, 0]);
check("② 포커스는 터미널에 그대로", await xtermFocused(term.id), true);
const g2 = await tabGlyph(term.tab);
console.log("TABGLYPH", JSON.stringify(g2));
check("②t 감싸개 셸 — 탭 표식 = 권한 대기 점 · 툴팁 · 이름표 \"… 작업안 승인 대기\"", [g2?.dot, PLAN_WAIT.test(g2?.title ?? ""), g2?.aria === g2?.title], ["permission", true, true]);
check("②t 세션 판 — AI 카드 · 입력 대기 · plan", await sheetCard(term.id), { kind: "ai", state: "input", agent: "permission", plan: true });
await shot("review-card-term-fab.png");

// ── ②b 칩 색 — 런처 독 고른 단추 · 알림 배지와 같은 짝 · 다크 · 라이트 둘 다 대비 ──
const themeWas = await ev(`document.documentElement.dataset.theme ?? ''`);
const setTheme = (v) => ev(`(${JSON.stringify(v)} ? (document.documentElement.dataset.theme = ${JSON.stringify(v)}) : delete document.documentElement.dataset.theme, 1)`);
const fabColors = () =>
  evj(`(() => { const f = ${FAB_EL}, b = f.querySelector('[data-plan-fab-count]');
    const rgb = (v) => { const i = document.createElement('i'); i.style.color = v; f.append(i); const c = getComputedStyle(i).color; i.remove(); return c; };
    const ch = (c) => (c.match(/[\\d.]+/g) ?? []).slice(0, 3).map(Number);
    const lum = (c) => { const [r, g, bl] = ch(c).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const ratio = (a, c) => { const [h, l] = [lum(a), lum(c)].sort((x, y) => y - x); return Math.round(((h + 0.05) / (l + 0.05)) * 100) / 100; };
    const F = getComputedStyle(f), B = getComputedStyle(b);
    return JSON.stringify({ face: F.backgroundColor === rgb('var(--m3-secondary-container)'), ink: F.color === rgb('var(--m3-on-secondary-container)'),
      badge: B.backgroundColor === rgb('var(--accent)'), badgeInk: B.color === rgb('var(--on-accent)'),
      fabContrast: ratio(F.color, F.backgroundColor), badgeContrast: ratio(B.color, B.backgroundColor), badgeVsFace: ratio(B.backgroundColor, F.backgroundColor),
      raw: [F.backgroundColor, F.color, B.backgroundColor, B.color] }); })()`);
/** 칩 둘레만 크게 — 배지 · 대비를 눈으로 본다 */
const fabShot = async (name) => {
  const r = await evj(`(() => { const R = ${FAB_EL}.getBoundingClientRect(); return JSON.stringify({ x: R.left - 40, y: R.top - 40, width: R.width + 56, height: R.height + 56 }); })()`);
  await shot(name);
  const res = await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 3 } });
  const p = path.join(OUTDIR, name.replace(/\.png$/, "-zoom.png"));
  fs.writeFileSync(p, Buffer.from(res.result.data, "base64"));
  console.log("PNG " + path.resolve(p));
};
for (const [theme, label] of [["", "dark"], ["light", "light"]]) {
  await setTheme(theme);
  await sleep(250);
  const c = await fabColors();
  console.log("FAB-COLOR", label, JSON.stringify(c));
  check(`②b ${label} — 칩 면 = secondary-container · 아이콘 = on-secondary-container · 배지 = --accent · 글자 = --on-accent`, [c?.face, c?.ink, c?.badge, c?.badgeInk], [true, true, true, true]);
  check(`②b ${label} — 대비: 아이콘 ≥ 3 · 배지 글자 ≥ 4.5`, [c?.fabContrast >= 3, c?.badgeContrast >= 4.5], [true, true]);
  await fabShot(`review-card-fab-${label}.png`);
}
await setTheme(themeWas);
await sleep(200);

// ── ③ 저절로 열린 카드 — 칩 위로 · 터미널 포커스는 그대로 ──────────
const pop = await evj(`(() => { const b = ${BOX(term.id)}; const c = b.querySelector('[data-plan-tile-pop] [data-plan-card]'); if (!c) return 'null';
  const C = c.getBoundingClientRect(), F = b.querySelector('[data-plan-fab]').getBoundingClientRect(), P = b.querySelector('.pane-body').getBoundingClientRect();
  return JSON.stringify({ id: c.dataset.planCard, mark: c.querySelector('[data-plan-card-mark]')?.textContent.trim() ?? null, collapse: !!c.querySelector('[data-plan-card-collapse]'),
    buttons: [...c.querySelectorAll('.foot button, [data-plan-card-plans], [data-plan-card-reject], [data-plan-card-approve]')].map((x) => x.textContent.trim()).filter((x, i, a) => a.indexOf(x) === i),
    above: C.bottom <= F.top + 0.5, rightAligned: Math.abs(C.right - F.right) < 1.5, inside: C.left >= P.left - 0.5 && C.top >= P.top - 0.5,
    w: Math.round(C.width), wantW: Math.round(Math.min(430, P.width - 32)) }); })()`);
console.log("POP", JSON.stringify(pop));
check("③ 카드가 칩 위로 열린다(오른쪽 끝을 칩에 맞춤 · 타일 몸 안)", [pop?.id, pop?.above, pop?.rightAligned, pop?.inside], ["op-t1", true, true, true]);
check("③ 카드 폭 = min(430, 몸 폭 − 32)", pop?.w, pop?.wantW);
check("③ 판결 띠 왼쪽 Aynx 검토 표지", pop?.mark, "Aynx 검토");
check("③ 단추 — 작업안에서 보기 · 승인 · 거절(승인이 왼쪽 · [나중에] 없음 · 터미널 카드는 ⌄ 없음)", [pop?.buttons, pop?.collapse], [["작업안에서 보기", "승인", "거절"], false]);
check("③ 칩은 눌린 상태(aria-expanded)", (await fab())?.expanded, "true");
check("③ 포커스는 터미널에 그대로", await xtermFocused(term.id), true);
check("③ xterm 크기 그대로(카드는 위에 뜬다)", await termSize(), size0);
await shot("review-card-term-open.png");

// ── ④ 터미널 포커스의 Esc 는 무시 · 칩을 다시 누르면 닫힘 · 카드 안 포커스의 Esc 는 닫힘 ──
await key("Escape");
check("④ 터미널 포커스 + Esc → 카드 그대로", await ev(`!!${BOX(term.id)}.querySelector('[data-plan-tile-pop] [data-plan-card]')`), true);
await clickAt(FAB_EL);
await sleep(300);
check("④ 칩(진짜 마우스)을 누르면 닫힘 · 칩은 남음 · 포커스 터미널", [await ev(`!${BOX(term.id)}.querySelector('[data-plan-tile-pop]')`), (await fab())?.expanded, await xtermFocused(term.id)], [true, "false", true]);
await feed([plan({
  operationId: "op-t1", title: "nginx 설정 재적용", command: "nginx -t && systemctl reload nginx", targets: ["s1", "s2"],
  expiresAt: NOW + 7 * 60000, origin: { kind: "tile", stream: term.stream },
})]);
check("④ 닫은 뒤 같은 작업안 재조회 → 다시 열리지 않음", [await ev(`!${BOX(term.id)}.querySelector('[data-plan-tile-pop]')`), (await fab())?.expanded], [true, "false"]);
await clickAt(FAB_EL);
await sleep(300);
check("④ 칩을 다시 누르면 열림 · 포커스 터미널", [await ev(`!!${BOX(term.id)}.querySelector('[data-plan-tile-pop] [data-plan-card]')`), await xtermFocused(term.id)], [true, true]);
await ev(`(${BOX(term.id)}.querySelector('[data-plan-card-reject]').focus(), 1)`);
await key("Escape");
check("④ 카드 안 포커스의 Esc → 닫힘 · 포커스는 카드 밖", [await ev(`!${BOX(term.id)}.querySelector('[data-plan-tile-pop]')`), await ev(`!document.activeElement?.closest('[data-plan-card]')`)], [true, true]);

/** xterm 의 textarea 가 받은 keydown(Ctrl+숫자만) — 카드가 받은 키는 타일 상자 캡처에서 끊겨 여기 오지 않아야 한다 */
await ev(`(() => { const ta = ${BOX(term.id)}.querySelector('.xterm-helper-textarea'); window.__xk = [];
  ta.addEventListener('keydown', (e) => { if (e.ctrlKey && /^(Digit|Numpad)\\d$/.test(e.code)) window.__xk.push(e.code); }); return 1; })()`);
const xk = async () => { const v = await evj(`JSON.stringify(window.__xk)`); await ev(`(window.__xk = [], 1)`); return v; };
await focusXterm(term.id);
{
  const c = await callCount();
  await ctrlKey("Digit1");
  check("④ 닫힌 채 Ctrl+1 → 승인 없음 · 키는 터미널로 간다", [(await callsOf("approve_operation", c)).length, await xk()], [0, ["Digit1"]]);
  await ctrlDown();
  await sleep(350);
  check("④ 닫힌 채 Ctrl 을 눌러도 번호 표시 없음", await ev(`${BOX(term.id)}.querySelector('[data-plan-tile]')?.hasAttribute('data-card-keys-shown') ?? null`), false);
  await ctrlUp();
}

// ── ⑤ 둘이면 배지 2 · [거절](진짜 마우스) → 다음 작업안 → 마지막 거절이면 칩이 걷힌다 ──────
await feed([
  plan({ operationId: "op-t1", title: "nginx 설정 재적용", command: "nginx -t && systemctl reload nginx", targets: ["s1", "s2"], expiresAt: NOW + 7 * 60000, origin: { kind: "tile", stream: term.stream } }),
  plan({ operationId: "op-t2", title: "디스크 확인", command: "df -h", origin: { kind: "tile", stream: term.stream } }),
]);
const f5 = await fab();
check("⑤ 둘이면 배지 2 · 이름표 2건 · 머리가 같으니 닫힌 채", [f5?.badge, f5?.label, f5?.expanded], ["2", "작업안 승인 대기 2건", "false"]);
await shot("review-card-term-fab-2.png");
await clickAt(FAB_EL);
await sleep(300);
check("⑤ 카드 머리 ‹ › 1 / 2", await ev(`${BOX(term.id)}.querySelector('[data-plan-card] .pos')?.textContent.trim() ?? null`), "1 / 2");
await focusXterm(term.id);
let c0 = await callCount();
await clickAt(`${BOX(term.id)}.querySelector('[data-plan-card-reject]')`);
await sleep(1200);
check("⑤ [거절] → reject_operation 하나(op-t1)", (await callsOf("reject_operation", c0)).map((a) => a.operationId), ["op-t1"]);
check("⑤ 포커스는 터미널에 그대로", await xtermFocused(term.id), true);
const f5b = await fab();
check("⑤ 다음 작업안이 칩 · 카드 자리에(배지 1)", [f5b?.id, f5b?.badge, await ev(`${BOX(term.id)}.querySelector('[data-plan-card]')?.dataset.planCard ?? null`)], ["op-t2", "1", "op-t2"]);
c0 = await callCount();
await clickAt(`${BOX(term.id)}.querySelector('[data-plan-card-reject]')`);
await sleep(1200);
check("⑤ 마지막 [거절] → reject_operation(op-t2) · 카드와 칩이 함께 걷힘", [(await callsOf("reject_operation", c0)).map((a) => a.operationId), await fab(), await ev(`document.querySelectorAll('[data-plan-tile]').length`)], [["op-t2"], null, 0]);
check("⑤ 포커스는 터미널에 그대로", await xtermFocused(term.id), true);
check("⑤ 처음부터 끝까지 xterm 판 · 몸 크기 그대로 · resize_session 없음", [await termSize(), (await callsOf("resize_session", rz0)).length], [size0, 0]);

// ── ⑤b 위험 작업안 — [승인]은 처음부터 위험 색 · 한 번 누르면 곧장 승인(두 번 눌러 확인 없음) ──────
await feed([plan({ operationId: "op-risk", title: "빌드 캐시 지우기", command: "rm -rf /tmp/build-cache", origin: { kind: "tile", stream: term.stream } })]);
const riskCard = () =>
  evj(`(() => { const c = ${BOX(term.id)}.querySelector('[data-plan-card]'); if (!c) return 'null'; const a = c.querySelector('[data-plan-card-approve]');
    return JSON.stringify({ id: c.dataset.planCard, danger: c.classList.contains('danger'), cls: [...a.classList].filter((x) => /danger|primary/.test(x)), text: a.textContent.trim(),
      title: a.getAttribute('title'), warns: [...c.querySelectorAll('p.warn')].map((p) => p.textContent.trim()) }); })()`);
const r5 = await riskCard();
console.log("RISK", JSON.stringify(r5));
check("⑤b 위험 카드 — 실패색 테두리 · [승인] = danger-solid · 이름표 그대로 · 확인 경고 없음", [r5?.id, r5?.danger, r5?.cls, r5?.text, r5?.title, r5?.warns], ["op-risk", true, ["danger-solid"], "승인", null, []]);
await shot("review-card-term-risky.png");
await focusXterm(term.id);
c0 = await callCount();
await clickAt(`${BOX(term.id)}.querySelector('[data-plan-card-approve]')`);
await sleep(1200);
check("⑤b 한 번 누름 → approve_operation{manual} 하나(op-risk)", (await callsOf("approve_operation", c0)).map((a) => [a.operationId, a.approvalMethod]), [["op-risk", "manual"]]);
check("⑤b 승인되면 카드 · 칩이 걷힌다 · 포커스는 터미널", [await fab(), await xtermFocused(term.id)], [null, true]);

// ── ⑤k 카드 키 — 펼친 카드 · 이 타일 포커스(xterm 이어도)만 · 번호는 Ctrl 을 누르는 동안만 ──────
const tplan = (id, over = {}) => plan({ operationId: id, title: `작업안 ${id}`, command: "uptime", origin: { kind: "tile", stream: term.stream }, ...over });
/** 터미널 카드 단추의 번호 — `shown` = 층의 `data-card-keys-shown` · 단추마다 [번호, 배지 opacity, aria-keyshortcuts] */
const tHints = () =>
  evj(`(() => { const lay = ${BOX(term.id)}.querySelector('[data-plan-tile]'); const c = lay?.querySelector('[data-plan-card]'); if (!c) return 'null';
    const h = (b) => b ? [b.dataset.keyHint ?? null, getComputedStyle(b, '::before').opacity, b.getAttribute('aria-keyshortcuts')] : null;
    return JSON.stringify({ shown: lay.hasAttribute('data-card-keys-shown'), approve: h(c.querySelector('[data-plan-card-approve]')), reject: h(c.querySelector('[data-plan-card-reject]')),
      plans: c.querySelector('[data-plan-card-plans]')?.dataset.keyHint ?? null }); })()`);
await feed([tplan("op-k1")]);
await focusXterm(term.id);
check("⑤k 새 작업안 → 다시 저절로 열림 · 포커스 터미널", [(await fab())?.expanded, await xtermFocused(term.id)], ["true", true]);
const hk0 = await tHints();
check("⑤k 평소 — 번호 1 = 승인 · 2 = 거절(안 보임) · 작업안에서 보기는 번호 없음", hk0, { shown: false, approve: ["1", "0", "Control+1"], reject: ["2", "0", "Control+2"], plans: null });
await ctrlDown();
await sleep(350);
const hk1 = await tHints();
check("⑤k Ctrl 을 누르는 동안 번호가 보인다", [hk1?.shown, hk1?.approve?.[1], hk1?.reject?.[1]], [true, "1", "1"]);
await shot("review-card-term-keys.png");
await ctrlUp();
await sleep(200);
check("⑤k 떼면 사라진다", (await tHints())?.shown, false);
check("⑤k 번호가 떠도 xterm 크기 그대로", await termSize(), size0);
await xk();
c0 = await callCount();
await ctrlKey("Digit2");
await sleep(900);
check("⑤k xterm 포커스 + Ctrl+2 → reject_operation 하나(op-k1) · xterm 은 키를 못 봄 · write_session 없음",
  [(await callsOf("reject_operation", c0)).map((a) => a.operationId), await xk(), (await callsOf("write_session", c0)).length], [["op-k1"], [], 0]);
check("⑤k 포커스는 터미널에 그대로 · 칩 걷힘", [await xtermFocused(term.id), await fab()], [true, null]);

await feed([tplan("op-k2")]);
check("⑤k 다음 새 작업안 → 다시 열림", (await fab())?.expanded, "true");
await feed([tplan("op-k2"), tplan("op-k3", { command: Array.from({ length: 8 }, (_, i) => `echo step-${i + 1} && sleep 1`).join("\n") })]);
check("⑤k 열린 동안 둘째가 와도 배지만 늘고 카드는 첫 작업안", [(await fab())?.badge, (await fab())?.expanded, await ev(`${BOX(term.id)}.querySelector('[data-plan-card]')?.dataset.planCard ?? null`)], ["2", "true", "op-k2"]);
await focusXterm(term.id);
c0 = await callCount();
await ctrlKey("Digit1");
await sleep(900);
check("⑤k Ctrl+1 → approve_operation{manual} 하나(op-k2) · xterm 은 키를 못 봄", [(await callsOf("approve_operation", c0)).map((a) => [a.operationId, a.approvalMethod]), await xk()], [[["op-k2", "manual"]], []]);
check("⑤k 다음 작업안(op-k3)이 카드에 · 열린 채", [await ev(`${BOX(term.id)}.querySelector('[data-plan-card]')?.dataset.planCard ?? null`), (await fab())?.expanded], ["op-k3", "true"]);
c0 = await callCount();
await ctrlKey("Numpad1");
check("⑤k 잘린 명령 — 첫 Ctrl+1(숫자패드) 은 펼치기 · 승인 없음", [(await callsOf("approve_operation", c0)).length, await ev(`!!${BOX(term.id)}.querySelector('[data-plan-card] [data-reveal-hint]')`)], [0, true]);
await shot("review-card-term-reveal.png");
await ctrlKey("Digit1", { autoRepeat: true });
check("⑤k 되풀이 Ctrl+1 은 무시", (await callsOf("approve_operation", c0)).length, 0);
await ctrlKey("Digit1");
await sleep(900);
check("⑤k 둘째 Ctrl+1 → approve_operation{manual}(op-k3)", (await callsOf("approve_operation", c0)).map((a) => [a.operationId, a.approvalMethod]), [["op-k3", "manual"]]);
check("⑤k 끝까지 포커스 터미널 · xterm 크기 그대로 · resize_session 없음", [await xtermFocused(term.id), await termSize(), (await callsOf("resize_session", rz0)).length], [true, size0, 0]);

// ── ⑥ 채팅 타일 — 대화 끝 꼬리 카드 ────────────────────────────────────────────
const spec = await openChatTile("claude", {});
const CE = spec?.chat?.chatId ?? null;
check("채팅 잎이 열렸다", typeof CE, "string");
await feed([plan({ operationId: "op-c1", title: "로그 수집", command: "journalctl -n 100", origin: { kind: "chatTile", chat: CE } })]);
const tail = () =>
  evj(`(() => { const r = document.querySelector('${L}'); const s = r?.querySelector('[data-chat-tile-plan]'); if (!s) return 'null';
    const c = s.querySelector('[data-plan-card]'), st = s.querySelector('[data-plan-strip]'), w = r.querySelector('[data-flip-composer] .wrap');
    const S = s.getBoundingClientRect(), Wc = w.getBoundingClientRect();
    let sc = s.parentElement; while (sc && !/auto|scroll/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement; const SC = sc?.getBoundingClientRect();
    const foot = c?.querySelector('[data-plan-card-approve]')?.getBoundingClientRect();
    return JSON.stringify({ card: c?.dataset.planCard ?? null, strip: st?.dataset.planStrip ?? null, collapse: !!c?.querySelector('[data-plan-card-collapse]'),
      aboveComposer: S.bottom <= Wc.top + 0.5, footSeen: !foot || (!!SC && foot.top >= SC.top - 0.5 && foot.bottom <= SC.bottom + 0.5),
      empty: !r.querySelector('[data-viewer-items] [data-item]:not([data-item="live-card"])'),
      atFloor: !!SC && Math.abs(SC.bottom - parseFloat(getComputedStyle(sc).paddingBottom) - S.bottom) < 2, gapAbove: SC ? Math.round(S.top - SC.top) : null }); })()`);
const t6 = await tail();
console.log("TAIL", JSON.stringify(t6));
check("⑥ 꼬리 카드(펼침) · ⌄ 있음", [t6?.card, t6?.strip, t6?.collapse], ["op-c1", null, true]);
check("⑥ 입력 칸 위 · 단추 줄이 대화 칸 안에 보인다", [t6?.aboveComposer, t6?.footSeen], [true, true]);
check("⑥ 빈 대화 — 꼬리 카드가 대화 칸 바닥(입력 칸 바로 위)에 · 위쪽은 비어 있다", [t6?.empty, t6?.atFloor, t6?.gapAbove > 40], [true, true, true]);
const chatLeaf = (await leaves()).find((l) => l.chat === CE) ?? null;
const g6 = await tabGlyph(chatLeaf?.tab);
console.log("TABGLYPH6", JSON.stringify(g6));
check("⑥ 탭 표식 = 권한 대기 점 · 이름표 \"… 작업안 승인 대기\"", [g6?.dot, PLAN_WAIT.test(g6?.title ?? "")], ["permission", true]);
check("⑥ 터미널 타일 칩은 없다", await ev(`document.querySelectorAll('[data-plan-tile], [data-plan-fab]').length`), 0);
await shot("review-card-chat-tail.png");
await clickAt(`document.querySelector('${L} [data-plan-card-collapse]')`);
await sleep(300);
check("⑥ ⌄ → 한 줄 띠", [(await tail())?.card, (await tail())?.strip], [null, "op-c1"]);
await shot("review-card-chat-strip.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-plan] [data-plan-strip-toggle]')`);
await sleep(300);
check("⑥ 띠의 [보기] → 다시 카드", (await tail())?.card, "op-c1");
await ev(`(document.querySelector('${L} [data-plan-card-reject]').focus(), 1)`);
await key("Escape");
check("⑥ 카드 안 포커스의 Esc → 접힘 · 포커스는 카드 밖", [(await tail())?.strip, await ev(`!document.activeElement?.closest('[data-plan-card]')`)], ["op-c1", true]);
await clickAt(`document.querySelector('${L} [data-chat-tile-plan] [data-plan-strip-toggle]')`);
await sleep(300);

// ── ⑦ [승인](진짜 마우스) — 입력 칸 포커스를 뺏지 않는다 ─────────────────────
await ev(`(document.querySelector('${L} [data-flip-input]').focus(), 1)`);
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-plan-card-approve]')`);
await sleep(1200);
check("⑦ approve_operation{manual} 하나", (await callsOf("approve_operation", c0)).map((a) => [a.operationId, a.approvalMethod]), [["op-c1", "manual"]]);
check("⑦ 포커스는 입력 칸에 그대로", await ev(`document.activeElement?.hasAttribute('data-flip-input') ?? false`), true);
check("⑦ 대기가 걷히면 꼬리 카드도 없다", await waitFor(`!document.querySelector('${L} [data-chat-tile-plan]')`, 3000), true);

// ── ⑦k 채팅 타일 카드 키 — 입력 칸 포커스 · 접힌 띠는 키 없음 · 권한 카드가 먼저 ─────────
const cplan = (id) => plan({ operationId: id, title: `작업안 ${id}`, command: "uptime", origin: { kind: "chatTile", chat: CE } });
const field = `document.querySelector('${L} [data-flip-input]')`;
const cHints = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-plan] [data-plan-card]'); if (!c) return 'null'; const face = c.closest('[data-chat-tile-face]');
    const h = (b) => [b.dataset.keyHint ?? null, getComputedStyle(b, '::before').opacity];
    return JSON.stringify({ shown: face.hasAttribute('data-card-keys-shown'), approve: h(c.querySelector('[data-plan-card-approve]')), reject: h(c.querySelector('[data-plan-card-reject]')) }); })()`);
await feed([cplan("op-c2")]);
await ev(`(${field}.focus(), 1)`);
await send("Input.insertText", { text: "쓰던 글" });
await ctrlDown();
await sleep(350);
const ch1 = await cHints();
check("⑦k Ctrl 을 누르는 동안 번호 — 승인 1 · 거절 2 보임", ch1, { shown: true, approve: ["1", "1"], reject: ["2", "1"] });
await shot("review-card-chat-keys.png");
await ctrlUp();
await sleep(200);
check("⑦k 떼면 사라진다", (await cHints())?.shown, false);
c0 = await callCount();
await ctrlKey("Digit2");
await sleep(900);
check("⑦k 입력 칸 포커스 + Ctrl+2 → reject_operation 하나(op-c2) · 글 그대로 · 보내기 없음",
  [(await callsOf("reject_operation", c0)).map((a) => a.operationId), await ev(`${field}.value`), (await callsOf("chat_tile_send", c0)).length], [["op-c2"], "쓰던 글", 0]);
check("⑦k 포커스는 입력 칸에 그대로", await ev(`document.activeElement?.hasAttribute('data-flip-input') ?? false`), true);

await feed([cplan("op-c3")]);
await clickAt(`document.querySelector('${L} [data-plan-card-collapse]')`);
await sleep(300);
await ev(`(${field}.focus(), 1)`);
c0 = await callCount();
await ctrlKey("Digit1");
check("⑦k 접힌 띠면 Ctrl+1 은 승인 없음", (await callsOf("approve_operation", c0)).length, 0);
await clickAt(`document.querySelector('${L} [data-chat-tile-plan] [data-plan-strip-toggle]')`);
await sleep(300);
await ev(`(${field}.focus(), 1)`);
c0 = await callCount();
await ctrlKey("Digit1");
await sleep(900);
check("⑦k 펼친 카드 + Ctrl+1 → approve_operation{manual} 하나(op-c3)", (await callsOf("approve_operation", c0)).map((a) => [a.operationId, a.approvalMethod]), [["op-c3", "manual"]]);

// 권한 카드가 함께 있으면 권한 카드가 먼저 — 작업안 카드는 번호도 없다
await emit({ t: "turnStarted", turn: "pk" }, CE);
await emit({ t: "permission", requestId: "pk1", kind: "tool", title: "Edit", detail: "", toolName: "Edit", input: { file_path: "C:/src/proj/a.ts", old_string: "a", new_string: "b" } }, CE);
await cardUp("pk1");
await feed([cplan("op-c4")]);
await ev(`(${field}.focus(), 1)`);
check("⑦k 권한 카드와 함께면 작업안 카드 단추에 번호 없음", [(await cHints())?.approve?.[0], (await cHints())?.reject?.[0]], [null, null]);
const g7 = await tabGlyph(chatLeaf?.tab);
check("⑦k 권한 물음과 작업안이 함께면 탭 표식 이름표는 권한 대기", [g7?.dot, / 권한 대기$/.test(g7?.title ?? ""), /작업안/.test(g7?.title ?? "")], ["permission", true, false]);
c0 = await callCount();
await ctrlKey("Digit1");
await sleep(600);
check("⑦k Ctrl+1 → 권한 카드 decide{allow} · 작업안 승인 없음",
  [(await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision]), (await callsOf("approve_operation", c0)).length], [[["pk1", "allow"]], 0]);
await resolve("pk1", "allow", CE);
await sleep(400);
check("⑦k 권한 카드가 끝나면 작업안 카드가 번호를 받는다", (await cHints())?.approve?.[0], "1");
c0 = await callCount();
await ctrlKey("Digit2");
await sleep(900);
check("⑦k 그 뒤 Ctrl+2 → reject_operation(op-c4)", (await callsOf("reject_operation", c0)).map((a) => a.operationId), ["op-c4"]);

// ── ⑧ ────────────────────────────────────────────────────────────────────────
check("⑧ 콘솔 오류 0", errors.slice(), []);
done();
