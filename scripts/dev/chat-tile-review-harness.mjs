// 헤드리스 검증 — **채팅 모양 AI 타일 · 검토 · 목표 · MCP 상태 · 속도**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// V(검토 · 목표 · MCP 상태 · 속도 — docs/log/2026-11-28-chat-tile-stage7-contract.md 7절 FE-B T1–T15 · 13절 → S31–S46): MCP 풍선(연 때 한 번 · 허용 칸만 · 느림 · 시한 · 로그인 안내) ·
// Claude `/goal` 안내 줄 · 검토 카드(대상 넷 · 미리 채움 · 턴 중 막힘 · 표지) · 목표 카드 · 띠 · [중지] · 속도 줄 · 칩 · `/fast` · 하나만 · 작은 타일 · 원격 · 폰.
// W(S47–S52): 리로드 뒤 속도 칩 · 줄 · 목록 모르는 등급 끄기 · 검토 중지 표지(결과 글 뒤 · 다음 턴 뒤에도) · 남는 `/goal` 말풍선 ·
// MCP 풍선(시작 전 · 연결된 줄 · 꺼진 줄 · 사건 표 · 읽기 실패) · `/` 메뉴(쉬는 포인터 · 정확히 친 명령 Enter) · 검토 실패 뒤 보내기 · 빈 목표 까닭 · 낮은 목표 카드.
//
//   node scripts/dev/run-harness.mjs chat-tile-review-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, mouse, clickAt, check, importApp, CONV, CHAT, bootPage, callsOf, callCount, emit, chatSpec, L,
  STOP, setRecord, press, setField, typeIn, fieldState, slashMenu, slashNoteOf, noticeOf, openPop, openCT, closeCT, CMODE, CLAUDE_CMDS,
  READY_C, keysOfG, CODEX_CMDS, tierMenu, TIERS, CXMODE, setLabel, setSubGen, done, reloadSnap
} from "./chat-tile-kit.mjs";

// ═══ V. 검토 · 목표 · MCP 상태 · 속도(7단계 — docs/log/2026-11-28-chat-tile-stage7-contract.md 7절 FE-B · 13절) ════════════
// S31–S45: MCP 풍선(연 때 한 번 묻기 · 허용 칸만 · 느림 · 시한 · 로그인 안내) · Claude `/goal` 은 보냄 + 안내 줄 · Codex 검토 카드(대상 넷 · 미리 채움 ·
// 턴 중 막힘 · 표지) · 목표 카드 · 띠(상태 · 단추 · 밖에서 정한 목표) · [중지] · 속도 줄 · 칩 · `/fast` · 떠 있는 것 하나만 · 작은 타일 · 원격 · 폰.
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const VSECRET = { url: "https://u:SECRET-pw@h", headers: { Authorization: "SECRET-h" }, error: "SECRET-err", config: { command: "x", args: ["--ticket", "SECRET-ticket"], env: { K: "SECRET-env" } } };
const MCP_ROWS = [
  { name: "blender", state: "connected", auth: null, tools: 5, scope: "user" },
  { name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true },
  { name: "claude.ai Gmail", state: "needsAuth", auth: null, tools: null, scope: "cloud" },
  { name: "tavily", state: "connecting", auth: null, tools: null, scope: "app", picked: true },
  { name: "zeta", state: "failed", auth: null, tools: null, scope: "user" },
];
/** 컨텍스트 풍선의 MCP 줄 — [값, 상세, 점 색] */
const mcpLine = () =>
  evj(`(() => { const b = document.querySelector('[data-chat-tile-context-mcp]'); return b ? JSON.stringify([b.querySelector('[data-chat-tile-context-mcp-value]').textContent.trim(), b.querySelector('[data-chat-tile-context-mcp-detail]')?.textContent.trim() ?? null, b.querySelector('[data-tone]').dataset.tone]) : 'null'; })()`);
const mcpPop = () =>
  evj(`(() => { const p = document.querySelector('[data-chat-tile-mcp-popover]'); if (!p) return 'null'; const R = p.getBoundingClientRect(); const w = document.querySelector('${L} [data-flip-composer] .wrap')?.getBoundingClientRect();
    const rows = [...p.querySelectorAll('[data-chat-tile-mcp-row]')];
    return JSON.stringify({ rows: rows.map((r) => r.dataset.chatTileMcpRow), states: rows.map((r) => r.querySelector('[data-chat-tile-mcp-state]')?.textContent.trim()),
      tools: rows.map((r) => r.querySelector('[data-chat-tile-mcp-tools]')?.textContent.trim() ?? null), tags: rows.map((r) => [...r.querySelectorAll('[data-chat-tile-mcp-tag]')].map((x) => x.textContent.trim()).join('+')),
      login: rows.filter((r) => (r.getAttribute('title') ?? '').includes('터미널 모양')).map((r) => r.dataset.chatTileMcpRow), asking: !!p.querySelector('[data-chat-tile-mcp-asking]'),
      askText: p.querySelector('[data-chat-tile-mcp-asking]')?.textContent.trim() ?? null, dim: p.querySelector('[data-chat-tile-mcp-dim]')?.textContent.trim() ?? null,
      error: p.querySelector('[data-chat-tile-mcp-error]')?.textContent.trim() ?? null, empty: !!p.querySelector('[data-chat-tile-mcp-empty]'), secret: p.textContent.includes('SECRET'),
      buttons: [...p.querySelectorAll('button')].map((b) => b.dataset.chatTileMcpRefresh !== undefined ? 'refresh' : b.textContent.trim()),
      inside: R.left >= -0.5 && R.right <= innerWidth + 0.5 && R.top >= -0.5 && R.bottom <= innerHeight + 0.5, above: !!w && R.bottom <= w.top + 0.5, noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
const mcpAsks = (from) => callsOf("chat_tile_mcp_status", from);
const reviewCard = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-review-card]'); if (!c) return 'null'; const C = c.getBoundingClientRect(); const go = c.querySelector('[data-chat-tile-review-start]'); const a = c.querySelector('[data-chat-tile-review-actions]').getBoundingClientRect();
    const body = document.querySelector('${L} [data-viewer-body]').getBoundingClientRect();
    return JSON.stringify({ kind: c.dataset.kind, checked: c.querySelector('[role="radio"][aria-checked="true"]')?.dataset.chatTileReviewKind ?? null, radios: c.querySelectorAll('[role="radio"]').length,
      group: c.getAttribute('role') === 'group' && !!document.getElementById(c.getAttribute('aria-labelledby') ?? ''),
      focus: document.activeElement?.dataset?.chatTileReviewKind ?? (c.contains(document.activeElement) ? document.activeElement.tagName : null),
      branch: c.querySelector('[data-chat-tile-review-branch]')?.value ?? null, sha: c.querySelector('[data-chat-tile-review-sha]')?.value ?? null, instr: c.querySelector('[data-chat-tile-review-instructions]')?.value ?? null,
      inline: !!c.querySelector('[data-chat-tile-review-inline]'), why: c.querySelector('[data-chat-tile-review-why]')?.textContent.trim() ?? null, go: go ? !go.disabled : null,
      error: c.querySelector('[data-chat-tile-review-error]')?.textContent.trim() ?? null,
      actionsSeen: a.bottom <= body.bottom + 1 && a.top >= body.top - 1, inside: C.left >= -0.5 && C.right <= innerWidth + 0.5, noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
const goalCard = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-goal-card]'); if (!c) return 'null'; const go = c.querySelector('[data-chat-tile-goal-set]'); const a = c.querySelector('[data-chat-tile-goal-actions]').getBoundingClientRect();
    const body = document.querySelector('${L} [data-viewer-body]').getBoundingClientRect(); const C = c.getBoundingClientRect();
    return JSON.stringify({ objective: c.querySelector('[data-chat-tile-goal-objective]')?.value ?? null, budget: c.querySelector('[data-chat-tile-goal-budget][aria-checked="true"]')?.dataset.chatTileGoalBudget ?? null,
      budgets: [...c.querySelectorAll('[data-chat-tile-goal-budget]')].map((b) => b.textContent.trim()), count: c.querySelector('[data-chat-tile-goal-count]')?.textContent.trim() ?? null,
      warn: c.querySelector('[data-chat-tile-goal-warn]')?.textContent.trim() ?? null, replace: !!c.querySelector('[data-chat-tile-goal-replace]'), why: c.querySelector('[data-chat-tile-goal-why]')?.textContent.trim() ?? null,
      focus: document.activeElement?.hasAttribute?.('data-chat-tile-goal-objective') ?? false, go: go ? !go.disabled : null, error: c.querySelector('[data-chat-tile-goal-error]')?.textContent.trim() ?? null,
      group: c.getAttribute('role') === 'group', actionsSeen: a.bottom <= body.bottom + 1 && a.top >= body.top - 1, inside: C.left >= -0.5 && C.right <= innerWidth + 0.5, noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
const goalBand = () =>
  evj(`(() => { const b = document.querySelector('${L} [data-chat-tile-goal]'); if (!b) return 'null'; const B = b.getBoundingClientRect(); const w = document.querySelector('${L} [data-flip-composer] .wrap')?.getBoundingClientRect();
    const chip = document.querySelector('${L} [data-chat-tile-mode-chip]')?.getBoundingClientRect(); const btns = [...b.querySelectorAll('button[data-chat-tile-goal-pause], button[data-chat-tile-goal-resume], button[data-chat-tile-goal-clear]')];
    const row = b.querySelector('.row').getBoundingClientRect();
    return JSON.stringify({ status: b.dataset.chatTileGoal, tone: b.dataset.tone, word: b.querySelector('[data-chat-tile-goal-status]')?.textContent.trim(), tokens: b.querySelector('[data-chat-tile-goal-tokens] .num')?.textContent.trim(),
      head: b.querySelector('[data-chat-tile-goal-objective-line]')?.textContent.trim(), title: b.querySelector('[data-chat-tile-goal-objective-line]')?.title ?? null,
      buttons: btns.map((x) => x.dataset.chatTileGoalPause !== undefined ? 'pause' : x.dataset.chatTileGoalResume !== undefined ? 'resume' : 'clear'), titles: btns.map((x) => x.title),
      auto: b.querySelector('[data-chat-tile-goal-auto]')?.textContent.trim() ?? null, error: b.querySelector('[data-chat-tile-goal-band-error]')?.textContent.trim() ?? null,
      clear: !!w && B.bottom <= w.top + 0.5 && (!chip || B.bottom <= chip.top + 0.5), oneLine: row.height <= 40, btnsIn: btns.every((x) => { const r = x.getBoundingClientRect(); return r.right <= B.right + 0.5 && r.left >= B.left - 0.5 && r.width > 0; }),
      inside: B.left >= -0.5 && B.right <= innerWidth + 0.5, noX: document.documentElement.scrollWidth <= innerWidth + 1, h: Math.round(B.height) }); })()`);
const goalCalls = (from) => evj(`JSON.stringify(window.__calls.slice(${from}).filter(([c]) => c === 'chat_tile_goal_start' || c === 'chat_tile_goal_stop'))`);
const tierChip = () => evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-tier-chip]'); return c ? JSON.stringify({ id: c.dataset.chatTileTierChip, title: c.title, chip: document.querySelector('${L} [data-chat-model-chip]').title }) : 'null'; })()`);
const READY_X7 = { t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6.2-sol", models: ["gpt-6.2-sol", "gpt-mini"], efforts: {}, conversationId: CONV };
const turn = async (chat, id, run) => {
  await emit({ t: "turnStarted", turn: id }, chat);
  if (run) await run();
  await emit({ t: "turnEnded", turn: id, outcome: "ok", message: null }, chat);
  await sleep(300);
};

// S31 Claude `/mcp` → 풍선 · 묻기 한 번 · 보내지 않음 · 줄 순서 aynx → 문제 → 연결 중 → 연결됨 · 로그인 안내 · 허용 칸만
let vs = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS, context: { used: 120000, window: 200000, source: "turn" },
  mcpStatus: { source: "init", stale: false, servers: MCP_ROWS.map((r) => ({ ...r, ...VSECRET })) } });
let VC = vs.chat.chatId;
await emit(READY_C, VC);
await sleep(300);
let v0 = await callCount();
await setField("/mcp");
await sleep(200);
await press("Enter");
check("S31 `/mcp` Enter → MCP 풍선", await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 3000), true);
let vp = await mcpPop();
check("S31 묻기 한 번 · 보내기 없음 · 칸 비움", [(await mcpAsks(v0)).map((a) => [keysOfG(a), a.chat === VC]), (await callsOf("chat_tile_send", v0)).length, (await fieldState()).value], [[[["chat", "epoch"], true]], 0, ""]);
check("S31 줄 순서(aynx → 문제 → 연결 중 → 연결됨) · 상태 글 · 도구 수 · 표", [vp?.rows, vp?.states, vp?.tools, vp?.tags],
  [["aynx-sessions", "claude.ai Gmail", "zeta", "tavily", "blender"], ["연결됨", "로그인 필요", "실패", "연결 중", "연결됨"], ["도구 14개", null, null, null, "도구 5개"], ["Aynx", "", "", "Aynx가 실음", ""]]);
check("S31 로그인 필요 줄 밑에만 터미널 안내 · 묻는 중 표 · SECRET 없음 · 단추는 [새로 고침] 하나 · 입력 칸 위 · 화면 안",
  [vp?.login, vp?.asking, vp?.secret, vp?.buttons, vp?.above, vp?.inside], [["claude.ai Gmail"], true, false, ["refresh"], true, true]);
await shot("v-s31-mcp-asking.png");
// 답(허용 칸 밖 SECRET 이 붙어 와도 그리지 않는다)
await emit({ t: "mcpStatus", source: "list", servers: [...MCP_ROWS.slice(0, 3), { ...MCP_ROWS[3], state: "connected", tools: 3 }].map((r) => ({ ...r, aynx: undefined, picked: undefined, ...VSECRET })) }, VC);
await sleep(300);
vp = await mcpPop();
check("S31 답 → 줄 갱신(tavily 연결됨 · 도구 3) · aynx/picked 물려받음 · 묻는 중 표 걷힘 · SECRET 없음",
  [vp?.rows, vp?.tools, vp?.tags, vp?.asking, vp?.secret], [["aynx-sessions", "claude.ai Gmail", "blender", "tavily"], ["도구 14개", null, "도구 5개", "도구 3개"], ["Aynx", "", "", "Aynx가 실음"], false, false]);
await shot("v-s31-mcp-rows.png");
v0 = await callCount();
await sleep(6000);
check("S31 열린 동안 스스로 다시 묻지 않는다(6초)", (await mcpAsks(v0)).length, 0);

// S32 [새로 고침] → 한 번 더 · 거짓 답 → "마지막 턴 기준" · 느림 · 시한 · 거절 글
await ev(`(window.__ctMcpAnswer = false, 1)`);
await clickAt(`document.querySelector('[data-chat-tile-mcp-refresh]')`);
await sleep(300);
vp = await mcpPop();
check("S32 [새로 고침] → 묻기 한 번 · 거짓 답 → 마지막 턴 기준", [(await mcpAsks(v0)).length, vp?.dim, vp?.asking], [1, "마지막 턴 기준", false]);
await shot("v-s32-mcp-lastturn.png");
await ev(`(window.__ctMcpAnswer = true, 1)`);
await clickAt(`document.querySelector('[data-chat-tile-mcp-refresh]')`);
await sleep(300);
v0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-mcp-refresh]')`);
check("S32 묻는 중 [새로 고침] → 겹쳐 묻지 않음", (await mcpAsks(v0)).length, 0);
await sleep(5200);
vp = await mcpPop();
check("S32 5초 넘음 → 오래 걸림 글", [vp?.asking, vp?.askText?.includes("오래 걸리고")], [true, true]);
await shot("v-s32-mcp-slow.png");
await sleep(10200);
vp = await mcpPop();
check("S32 15초 넘음 → 시한 글 · 다시 묻지 않음", [vp?.dim?.includes("15초"), (await mcpAsks(v0)).length], [true, 0]);
await shot("v-s32-mcp-timeout.png");
await ev(`(window.__ctMcpFail = '[mcp-status-busy] asked a moment ago', 1)`);
await clickAt(`document.querySelector('[data-chat-tile-mcp-refresh]')`);
await sleep(300);
vp = await mcpPop();
check("S32 거절 → 풍선 안 오류 글(위 배너 아님) · 줄은 남음", [vp?.error, await ev(`!!document.querySelector('${L} [data-chat-tile-error]')`), vp?.rows?.length], ["조금 뒤 다시 눌러 주세요", false, 4]);
await shot("v-s32-mcp-error.png");
await ev(`(window.__ctMcpFail = null, 1)`);
await press("Escape");
check("S32 Esc → 닫힘 · 입력 칸으로", [await ev(`!document.querySelector('[data-chat-tile-mcp-popover]')`), (await fieldState()).focus], [true, true]);
// 포커스가 입력 칸에 있을 때도 — 풍선만 닫히고 친 글 · 다른 층은 그대로(거짓 답 = 묻는 중이 남지 않게)
await ev(`(window.__ctMcpAnswer = false, 1)`);
await setField("/mcp");
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 3000);
await setField("남길 글");
check("S32 풍선 열림 · 포커스 입력 칸", [await ev(`!!document.querySelector('[data-chat-tile-mcp-popover]')`), (await fieldState()).focus], [true, true]);
await press("Escape");
check("S32 입력 칸 Esc → 풍선 닫힘 · 글 남음 · 포커스 입력 칸 · 타일 그대로", [await ev(`!document.querySelector('[data-chat-tile-mcp-popover]')`), await fieldState(), await ev(`!!document.querySelector('${L}')`)],
  [true, { value: "남길 글", caret: 4, focus: true }, true]);
await setField("");
await ev(`(window.__ctMcpAnswer = true, 1)`);
// 미터 풍선의 MCP 요약 줄 → MCP 풍선으로 바꿔 연다(묻기 한 번)
await openPop();
check("S32 컨텍스트 풍선 MCP 줄 — 로그인 필요만 있으면 경고색 아님", await mcpLine(), ["3개 연결됨", "로그인 필요 1개", "ok"]);
await shot("s32-context-mcp-ok.png");
await emit({ t: "mcpStatus", source: "list", servers: MCP_ROWS }, VC);
await sleep(200);
check("S32 컨텍스트 풍선 MCP 줄 — 실패는 이름 · 경고색", await mcpLine(), ["2개 연결됨", "zeta 실패 · 로그인 필요 1개 · 연결 중 1개", "warn"]);
await shot("s32-context-mcp-failed.png");
v0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-context-mcp]')`);
await sleep(300);
check("S32 요약 줄 → 미터 풍선 닫힘 · MCP 풍선 · 묻기 한 번", [await ev(`!document.querySelector('[data-chat-tile-context-popover]')`), await ev(`!!document.querySelector('[data-chat-tile-mcp-popover]')`), (await mcpAsks(v0)).length], [true, true, 1]);
await emit({ t: "mcpStatus", source: "list", servers: MCP_ROWS }, VC);
await sleep(200);
// 떠 있는 것 하나만 — MCP 풍선이 열린 채 `/` → 풍선 닫힘 · 메뉴
await typeIn("/");
check("S32 MCP 풍선 열린 채 `/` → 풍선 닫힘 · `/` 메뉴", [await ev(`!document.querySelector('[data-chat-tile-mcp-popover]')`), (await slashMenu()) !== null], [true, true]);
await setField("");

// S33 Claude `/mcp enable x` → 보내지 않음 · 터미널 안내 · 글 남음
v0 = await callCount();
await setField("/mcp enable blender");
await press("Enter");
check("S33 `/mcp enable …` → 보내지 않음 · 묻지 않음 · 터미널 안내 · 글 남음",
  [(await callsOf("chat_tile_send", v0)).length, (await mcpAsks(v0)).length, (await slashNoteOf())?.kind, (await fieldState()).value], [0, 0, "terminal", "/mcp enable blender"]);

// S34 Claude `/goal 조건` → 그대로 보냄 · 안내 줄 · 띠 · 카드 없음 · `/goal` · `/goal clear` 는 안내 없음
await setField("/goal 시험이 모두 지날 때까지");
v0 = await callCount();
await press("Enter");
let vsent = await callsOf("chat_tile_send", v0);
check("S34 Claude `/goal 조건` → chat_tile_send 글 그대로", vsent.map((a) => a.text), ["/goal 시험이 모두 지날 때까지"]);
await turn(VC, "g1", async () => emit({ t: "userAccepted", clientId: vsent[0]?.clientId ?? null, text: vsent[0]?.text }, VC));
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-note]')`, 3000);
check("S34 안내 줄 하나 · 목표 띠 · 카드 없음", [await ev(`document.querySelectorAll('${L} [data-chat-tile-goal-note]').length`), await ev(`document.querySelector('${L} [data-chat-tile-goal-note]')?.textContent.trim()`),
  await ev(`!document.querySelector('${L} [data-chat-tile-goal], ${L} [data-chat-tile-goal-card]')`)], [1, "Claude가 조건을 이룰 때까지 이어서 일합니다 — [중지]로 멈추고 /goal clear로 지웁니다", true]);
await shot("v-s34-claude-goal-note.png");
for (const txt of ["/goal", "/goal clear"]) {
  await setField(txt);
  await sleep(150);
  v0 = await callCount();
  await press("Enter");
  const s2 = await callsOf("chat_tile_send", v0);
  await turn(VC, `g-${txt.length}`, async () => emit({ t: "userAccepted", clientId: s2[0]?.clientId ?? null, text: s2[0]?.text }, VC));
  check(`S34 Claude \`${txt}\` → 보냄 · 안내 줄 늘지 않음`, [s2.map((a) => a.text), await ev(`document.querySelectorAll('${L} [data-chat-tile-goal-note]').length`)], [[txt], 1]);
}
// Claude 는 속도 줄 없음 · `/fast` 는 터미널 안내
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
check("S42 Claude 모델 메뉴 — 속도 줄 없음 · 구분선 하나(모델 | 강도)", [await ev(`document.querySelectorAll('[data-flip-model-menu] [data-flip-tiers]').length`), await ev(`[...document.querySelectorAll('[data-flip-model-menu] hr')].filter((h) => !h.previousElementSibling?.matches('[data-flip-cli-row]')).length`)], [0, 1]);
await press("Escape");
await setField("/fast");
await sleep(150);
v0 = await callCount();
await press("Enter");
check("S42 Claude `/fast` → 막힘(터미널 안내) · 보내지 않음 · 메뉴 안 열림", [(await slashNoteOf())?.kind, (await callsOf("chat_tile_send", v0)).length, await ev(`!document.querySelector('[data-flip-model-menu]')`)], ["terminal", 0, true]);
await setField("");
await closeCT(vs);

// S35 Codex 검토 카드 — `/review` → 카드 · 기본 대상 · 첫 포커스 라디오 · [검토 시작] 전에는 0 · 대상 넷의 몸
// 스텁의 subscribe 스냅숏은 cli 를 모른다 — 덧칸으로 준다
vs = await openCT("codex", { cli: "codex", permMode: null, cliMode: CXMODE, commands: CODEX_CMDS, tiers: TIERS });
let VX = vs.chat.chatId;
await emit(READY_X7, VX);
await sleep(300);
v0 = await callCount();
await setField("/review");
await sleep(200);
await press("Enter");
check("S35 `/review` → 검토 카드", await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000), true);
let vr = await reviewCard();
check("S35 라디오 넷 · 기본 커밋하지 않은 변경 · 첫 포커스 = 그 라디오 · 이 대화 안 안내 · role=group · 보낸 것 0",
  [vr?.radios, vr?.checked, vr?.focus, vr?.inline, vr?.group, (await callsOf("chat_tile_review", v0)).length, (await callsOf("chat_tile_send", v0)).length], [4, "uncommittedChanges", "uncommittedChanges", true, true, 0, 0]);
await shot("v-s35-review-card.png");
await press("Escape");
check("S35 Esc → 카드 닫힘 · 입력 칸 포커스 · 보낸 것 0", [await ev(`!document.querySelector('${L} [data-chat-tile-review-card]')`), (await fieldState()).focus, (await callsOf("chat_tile_review", v0)).length], [true, true, 0]);
const reviewWith = async (kind, fill) => {
  await setField("/review");
  await sleep(200);
  await press("Enter");
  await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
  if (kind) await clickAt(`document.querySelector('${L} [data-chat-tile-review-kind="${kind}"]')`);
  if (fill) await fill();
  await sleep(150);
  const shotName = `v-s35-review-${kind ?? "default"}.png`;
  await shot(shotName);
  const from = await callCount();
  await clickAt(`document.querySelector('${L} [data-chat-tile-review-start]')`);
  await sleep(300);
  const got = (await callsOf("chat_tile_review", from)).map((a) => [keysOfG(a), a.chat === VX, a.target]);
  await turn(VX, `rv-${kind}`);
  return got;
};
check("S35 [검토 시작] → chat_tile_review{chat, epoch, target:{uncommittedChanges}} · 카드 닫힘",
  [await reviewWith(null), await ev(`!document.querySelector('${L} [data-chat-tile-review-card]')`)], [[[["chat", "epoch", "target"], true, { type: "uncommittedChanges" }]], true]);
check("S35 기준 브랜치(기본 main)", await reviewWith("baseBranch"), [[["chat", "epoch", "target"], true, { type: "baseBranch", branch: "main" }]]);
check("S35 커밋 하나", await reviewWith("commit", async () => { await ev(`document.querySelector('${L} [data-chat-tile-review-sha]').focus()`); await send("Input.insertText", { text: "ea1dbc41" }); }),
  [[["chat", "epoch", "target"], true, { type: "commit", sha: "ea1dbc41" }]]);
// S36 `/review 인증만` → 직접 지시에 미리 채움 · 틀린 브랜치는 흐림 · 턴 중이면 카드 대신 안내
await setField("/review 인증 흐름만 봐 줘");
v0 = await callCount();
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
vr = await reviewCard();
check("S36 `/review 글` → 직접 지시 · 그 글 · 보낸 것 0", [vr?.checked, vr?.instr, (await callsOf("chat_tile_review", v0)).length, (await callsOf("chat_tile_send", v0)).length], ["custom", "인증 흐름만 봐 줘", 0, 0]);
await shot("v-s36-review-custom.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-review-start]')`);
await sleep(300);
check("S36 직접 지시 몸", (await callsOf("chat_tile_review", v0)).map((a) => a.target), [{ type: "custom", instructions: "인증 흐름만 봐 줘" }]);
await turn(VX, "rv-custom");
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
await clickAt(`document.querySelector('${L} [data-chat-tile-review-kind="baseBranch"]')`);
await ev(`(() => { const i = document.querySelector('${L} [data-chat-tile-review-branch]'); i.focus(); i.select(); return 1; })()`);
await send("Input.insertText", { text: "-x" });
await sleep(200);
vr = await reviewCard();
check("S36 브랜치 `-x` → [검토 시작] 흐림 · 까닭 글", [vr?.go, vr?.why], [false, "브랜치 · 커밋 · 지시를 확인해 주세요"]);
await shot("v-s36-review-bad-branch.png");
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-review-start]')`);
check("S36 흐린 [검토 시작] → 보낸 것 0", (await callsOf("chat_tile_review", v0)).length, 0);
// 카드가 열린 채 턴이 서면 흐림 + 까닭
await emit({ t: "turnStarted", turn: "auto1" }, VX);
await sleep(300);
await clickAt(`document.querySelector('${L} [data-chat-tile-review-kind="uncommittedChanges"]')`);
vr = await reviewCard();
check("S36 카드 열린 채 턴 → [검토 시작] 흐림 · 턴 뒤 안내", [vr?.go, vr?.why], [false, "턴이 끝난 뒤 검토할 수 있습니다"]);
await shot("v-s36-review-busy-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-review-cancel]')`);
await setField("/review");
await sleep(200);
v0 = await callCount();
await press("Enter");
check("S36 턴 중 `/review` → 카드 대신 안내 줄 · 보낸 것 0", [await ev(`!document.querySelector('${L} [data-chat-tile-review-card]')`), (await slashNoteOf())?.text, (await callsOf("chat_tile_review", v0)).length],
  [true, "턴이 끝난 뒤 검토할 수 있습니다", 0]);
await emit({ t: "turnEnded", turn: "auto1", outcome: "ok", message: null }, VX);
await setField("");
await sleep(300);

// S37 표지 — 검토하는 중 → 마쳤습니다 + 결과 글 · 그 사이 [중지]
await emit({ t: "turnStarted", turn: "rvB" }, VX);
await emit({ t: "review", phase: "started", label: "current changes", text: null }, VX);
await sleep(300);
check("S37 시작 표지 = 검토하는 중: label · 회전", [await noticeOf("reviewing"), await ev(`!!document.querySelector('${L} [data-chat-tile-notice="reviewing"] [data-busy-ring]')`)], ["검토하는 중: current changes", true]);
v0 = await callCount();
await clickAt(`document.querySelector('${STOP}')`);
check("S37 검토 중 [중지] → interrupt 하나", (await callsOf("chat_tile_interrupt", v0)).length, 1);
await emit({ t: "review", phase: "done", label: "current changes", text: "1. [P1] `src/a.ts:12` 에서 널 검사가 빠졌습니다." }, VX);
await sleep(300);
check("S37 끝 표지 = 검토를 마쳤습니다 · 결과 글은 보통 모델 글", [await noticeOf("reviewed"), await noticeOf("reviewing"), await ev(`[...document.querySelectorAll('${L} [data-item="assistant"]')].some((e) => e.textContent.includes('[P1]'))`)],
  ["검토를 마쳤습니다: current changes", null, true]);
await shot("v-s37-review-markers.png");
await emit({ t: "turnEnded", turn: "rvB", outcome: "ok", message: null }, VX);
await sleep(500);

// S38 목표 카드 — `/goal 글` → 카드 · 글 미리 채움 · 경고 · 한도 기본 500k · [목표 정하기] → goal_start{set}
await setField("/goal 모든 시험이 지날 때까지 고쳐 줘");
v0 = await callCount();
await press("Enter");
check("S38 `/goal 글` → 목표 카드", await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000), true);
let vg = await goalCard();
check("S38 글 미리 채움 · 첫 포커스 = 목표 글 · 한도 다섯 · 기본 500k · 경고 · 갈음 안내 없음 · 보낸 것 0",
  [vg?.objective, vg?.focus, vg?.budgets, vg?.budget, vg?.warn?.includes("새 메시지 없이 턴을 이어 엽니다"), vg?.warn?.includes("[멈춤]은 다음 자동 턴만"), vg?.replace, vg?.count, vg?.group, (await goalCalls(v0)).length],
  ["모든 시험이 지날 때까지 고쳐 줘", true, ["100k", "250k", "500k", "1M", "2M"], "500000", true, true, false, `${[..."모든 시험이 지날 때까지 고쳐 줘"].length} / 4000`, true, 0]);
await shot("v-s38-goal-card.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-set]')`);
await sleep(300);
check("S38 [목표 정하기] → chat_tile_goal_start{chat, epoch, action:set, objective, tokenBudget:500000} · 카드 닫힘",
  [(await goalCalls(v0)).map(([c, a]) => [c, keysOfG(a), a.action, a.objective, a.tokenBudget]), await ev(`!document.querySelector('${L} [data-chat-tile-goal-card]')`)],
  [[["chat_tile_goal_start", ["action", "chat", "epoch", "objective", "tokenBudget"], "set", "모든 시험이 지날 때까지 고쳐 줘", 500000]], true]);
// 빈 글 · 4000자 넘음 → 흐림 · 다른 한도
await setField("/goal");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
check("S38 빈 글 → [목표 정하기] 흐림", (await goalCard())?.go, false);
await send("Input.insertText", { text: "가".repeat(4001) });
await sleep(200);
vg = await goalCard();
check("S38 4001자 → 흐림 · 까닭 · 셈 4001 / 4000", [vg?.go, vg?.why, vg?.count], [false, "목표 글이 비었거나 너무 깁니다", "4001 / 4000"]);
await ev(`(() => { const t = document.querySelector('${L} [data-chat-tile-goal-objective]'); t.focus(); t.select(); return 1; })()`);
await send("Input.insertText", { text: "README 를 다듬어 줘" });
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-budget="1000000"]')`);
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-set]')`);
await sleep(300);
check("S38 1M 고름 → tokenBudget 1000000", (await goalCalls(v0)).map(([, a]) => [a.objective, a.tokenBudget]), [["README 를 다듬어 줘", 1000000]]);

// S39 목표 띠 — 상태마다 단추 · 쓴 토큰 / 한도 · 입력 칸 위 제 줄 · [멈춤] = stop{pause} · [다시] = start{resume} · [지우기] = stop{clear}
const GOAL = { objective: "모든 시험이 지날 때까지\n둘째 줄 설명", status: "active", tokensUsed: 81230, tokenBudget: 500000, secondsUsed: 312, auto: false };
await emit({ t: "goal", goal: GOAL }, VX);
await sleep(300);
let vb = await goalBand();
check("S39 active 띠 — 진행 중 · 81.2k / 500k · 첫 줄 · title 전체 · [멈춤][지우기] · 입력 칸 · 모드 칩 위 · 한 줄",
  [vb?.status, vb?.word, vb?.tokens, vb?.head, vb?.title, vb?.buttons, vb?.clear, vb?.oneLine, vb?.btnsIn],
  ["active", "진행 중", "81.2k / 500k", "모든 시험이 지날 때까지", GOAL.objective, ["pause", "clear"], true, true, true]);
check("S39 단추 title = 뜻 글", vb?.titles, ["다음 자동 턴을 막습니다 — 도는 턴은 [중지]로 끊습니다", "목표를 지웁니다 — 이미 도는 턴은 [중지]로 끊습니다"]);
await shot("v-s39-band-active.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-objective-line]')`);
check("S39 목표 글 누름 → 전체 글 펼침", await ev(`document.querySelector('${L} [data-chat-tile-goal-full]')?.textContent ?? null`), GOAL.objective);
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-objective-line]')`);
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-pause]')`);
await sleep(300);
check("S39 [멈춤] → chat_tile_goal_stop{chat, epoch, action:pause} 하나", (await goalCalls(v0)).map(([c, a]) => [c, keysOfG(a), a.action]), [["chat_tile_goal_stop", ["action", "chat", "epoch"], "pause"]]);
await emit({ t: "goal", goal: { ...GOAL, status: "paused" } }, VX);
await sleep(300);
vb = await goalBand();
check("S39 paused → 멈춤 · [다시][지우기]", [vb?.word, vb?.buttons, vb?.tone], ["멈춤", ["resume", "clear"], "paused"]);
await shot("v-s39-band-paused.png");
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-resume]')`);
await sleep(300);
check("S39 [다시] → chat_tile_goal_start{action:resume} 하나(글 · 한도 null)", (await goalCalls(v0)).map(([c, a]) => [c, a.action, a.objective, a.tokenBudget]), [["chat_tile_goal_start", "resume", null, null]]);
for (const [st, word, btns] of [["budgetLimited", "토큰 한도 도달", ["resume", "clear"]], ["blocked", "막힘", ["resume", "clear"]], ["usageLimited", "사용 한도", ["resume", "clear"]], ["complete", "이룸", ["clear"]]]) {
  await emit({ t: "goal", goal: { ...GOAL, status: st, tokensUsed: st === "budgetLimited" ? 512000 : 81230 } }, VX);
  await sleep(250);
  vb = await goalBand();
  check(`S39 ${st} → ${word} · 단추 ${btns.join("+")}`, [vb?.word, vb?.buttons], [word, btns]);
  if (st === "budgetLimited") {
    check("S39 한도 도달 — 512k / 500k", vb?.tokens, "512k / 500k");
    await shot("v-s39-band-budget.png");
  }
}
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-clear]')`);
await sleep(300);
check("S39 [지우기] → chat_tile_goal_stop{action:clear} 하나", (await goalCalls(v0)).map(([c, a]) => [c, a.action]), [["chat_tile_goal_stop", "clear"]]);
await emit({ t: "goal", goal: null }, VX);
await sleep(250);
check("S39 goal null → 띠 사라짐", await goalBand(), null);
await emit({ t: "goal", goal: { ...GOAL, auto: true } }, VX);
await sleep(250);
vb = await goalBand();
check("S39 auto → Aynx 밖에서 정한 목표 표 · 같은 단추", [vb?.auto, vb?.buttons], ["Aynx 밖에서 정한 목표", ["pause", "clear"]]);
await shot("v-s39-band-outside.png");
// 목표가 있을 때 `/goal 글` → 갈음 안내
await setField("/goal 다른 목표");
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
check("S39 목표가 있으면 카드에 갈음 안내", (await goalCard())?.replace, true);
await shot("v-s39-goal-replace.png");
// 거절(원격 창 재확인 취소 등) → 카드에 글 · 다시 보내지 않음
await ev(`(window.__ctGoalFail = 'the master password was not confirmed', 1)`);
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-set]')`);
await sleep(600);
vg = await goalCard();
check("S39 거절 → 카드 남음 · 카드 안 글 · 위 배너 없음 · 한 번만", [vg !== null, vg?.error, await ev(`!!document.querySelector('${L} [data-chat-tile-error]')`), (await goalCalls(v0)).length],
  [true, "the master password was not confirmed", false, 1]);
await shot("v-s39-goal-refused.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-cancel]')`);
v0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-pause]')`);
await sleep(600);
vb = await goalBand();
check("S39 띠 단추 거절 → 띠 안 글 · 한 번만", [vb?.error, (await goalCalls(v0)).length], ["the master password was not confirmed", 1]);
await ev(`(window.__ctGoalFail = null, 1)`);

// S40 목표 active · 턴 중 [중지] → interrupt 하나뿐(목표 멈춤은 서버 몫)
await emit({ t: "goal", goal: GOAL }, VX);
await emit({ t: "turnStarted", turn: "auto2" }, VX);
await sleep(300);
vb = await goalBand();
check("S40 턴 중에도 띠 보임 · [멈춤] 눌러짐", [vb?.status, vb?.buttons], ["active", ["pause", "clear"]]);
await shot("v-s40-band-running.png");
v0 = await callCount();
await clickAt(`document.querySelector('${STOP}')`);
await sleep(300);
check("S40 [중지] → chat_tile_interrupt 하나 · 목표 명령 0", [(await callsOf("chat_tile_interrupt", v0)).length, (await goalCalls(v0)).length], [1, 0]);
await emit({ t: "turnEnded", turn: "auto2", outcome: "interrupted", message: null }, VX);
await sleep(300);

// S41 속도 줄 — 모델 메뉴 바닥 · CLI 기본(스레드 값) + Fast(설명) · 고르면 set_tier · 명세 · 칩 번개 · `/fast` → 메뉴 + 속도 줄 포커스
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
let vt = await tierMenu();
check("S41 속도 줄 — CLI 기본(default 흐림) · Fast(설명) · 고른 것 기본", [vt?.rows, vt?.names, vt?.descs, vt?.checked, vt?.inside],
  [["default", "priority"], ["CLI 기본", "Fast"], ["default", "2x speed, increased usage"], "default", true]);
await shot("v-s41-tier-menu.png");
v0 = await callCount();
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-tier="priority"]')`);
await sleep(400);
check("S41 Fast → chat_tile_set_tier{chat, epoch, tier:priority} · 메뉴 열린 채 · 고른 줄", [(await callsOf("chat_tile_set_tier", v0)).map((a) => [keysOfG(a), a.tier]), (await tierMenu())?.checked],
  [[[["chat", "epoch", "tier"], "priority"]], "priority"]);
let vchip = await tierChip();
check("S41 명세 tier · 칩 번개 · title · 모델 칩 title 에 속도", [(await chatSpec())?.chat?.tier, vchip?.id, vchip?.title, vchip?.chip?.includes("속도: Fast")], ["priority", "priority", "속도: Fast", true]);
await press("Escape");
await shot("v-s41-tier-chip.png");
await setField("/fast");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
await sleep(300);
check("S41 Codex `/fast` → 모델 메뉴 · 속도 줄 포커스", [(await tierMenu())?.focus, (await fieldState()).value], ["priority", ""]);
await press("ArrowUp");
check("S41 ↑ → CLI 기본 줄로", (await tierMenu())?.focus, "default");
// 등급 없는 모델로 바꾸면 고른 등급을 떨군다(set_tier null) · 속도 줄 · 칩 없음
v0 = await callCount();
await clickAt(`document.querySelector('[data-flip-model="gpt-mini"]')`);
await sleep(500);
check("S41 등급 없는 모델 → set_model · set_tier{null} · 속도 줄 없음 · 칩 없음 · 명세 tier 없음",
  [(await callsOf("chat_tile_set_model", v0)).map((a) => a.model), (await callsOf("chat_tile_set_tier", v0)).map((a) => a.tier), (await tierMenu())?.rows ?? [], await tierChip(), "tier" in ((await chatSpec())?.chat ?? {})],
  [["gpt-mini"], [null], [], null, false]);
await press("Escape");
// S42 등급 없는 모델의 `/fast` → 안내 줄
await setField("/fast");
await sleep(200);
await press("Enter");
check("S42 등급 없는 모델 `/fast` → 안내 줄 · 메뉴 안 열림", [(await slashNoteOf())?.text, await ev(`!document.querySelector('[data-flip-model-menu]')`)], ["이 모델은 속도를 고를 수 없습니다", true]);
await setField("");

// S43 떠 있는 것 · 카드 하나만 — 검토 카드 열린 채 모델 메뉴 → 카드 닫힘 · 목표 카드 열린 채 권한 카드 → 닫힘 · MCP 풍선 → 카드 닫힘
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await sleep(300);
check("S43 검토 카드 열린 채 모델 메뉴 → 카드 닫힘 · 메뉴 하나", [await ev(`!document.querySelector('${L} [data-chat-tile-review-card]')`), await ev(`document.querySelectorAll('[data-flip-model-menu]').length`)], [true, 1]);
await press("Escape");
await setField("/goal 하나");
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
await setField("/mcp");
await sleep(200);
await press("Enter");
await sleep(300);
check("S43 목표 카드 열린 채 `/mcp` → 카드 닫힘 · 풍선", [await ev(`!document.querySelector('${L} [data-chat-tile-goal-card]')`), await ev(`!!document.querySelector('[data-chat-tile-mcp-popover]')`)], [true, true]);
await emit({ t: "mcpStatus", source: "list", servers: MCP_ROWS }, VX);
await press("Escape");
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
await emit({ t: "turnStarted", turn: "pp" }, VX);
await emit({ t: "permission", requestId: "v-p1", kind: "command", title: "Bash", detail: "", toolName: "Bash", input: { command: "npm test" } }, VX);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="v-p1"]')`, 3000);
check("S43 권한 카드가 오면 검토 카드 닫힘(글은 버림)", await ev(`!document.querySelector('${L} [data-chat-tile-review-card]')`), true);
check("S43 권한 대기 중에도 목표 띠 보임", (await goalBand())?.status, "active");
await clickAt(`document.querySelector('${L} [data-chat-tile-deny]')`);
await emit({ t: "permissionResolved", requestId: "v-p1", decision: "deny", by: "human" }, VX);
await emit({ t: "turnEnded", turn: "pp", outcome: "ok", message: null }, VX);
await sleep(400);

// S44 작은 타일(560×400) — 띠 한 줄 · 단추 보임 · 카드 단추 줄 · 풍선 화면 안
await send("Emulation.setDeviceMetricsOverride", { width: 560, height: 400, deviceScaleFactor: 1, mobile: false });
await sleep(700);
vb = await goalBand();
check("S44 작은 타일 띠 — 한 줄 · 단추 띠 안 · 입력 칸 위 · 가로 넘침 없음", [vb?.oneLine, vb?.btnsIn, vb?.clear, vb?.noX], [true, true, true, true]);
await shot("v-s44-small-band.png");
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
await clickAt(`document.querySelector('${L} [data-chat-tile-review-kind="custom"]')`);
await sleep(400);
vr = await reviewCard();
check("S44 작은 타일 검토 카드 — 단추 줄 보임 · 가로 넘침 없음", [vr?.actionsSeen, vr?.noX], [true, true]);
await shot("v-s44-small-review.png");
await press("Escape");
await setField("/goal 작은 타일");
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
await sleep(400);
vg = await goalCard();
check("S44 작은 타일 목표 카드 — 단추 줄 보임 · 가로 넘침 없음", [vg?.actionsSeen, vg?.noX], [true, true]);
await shot("v-s44-small-goal.png");
await press("Escape");
await setField("/mcp");
await sleep(200);
await press("Enter");
await sleep(400);
vp = await mcpPop();
check("S44 작은 타일 MCP 풍선 — 화면 안", [vp?.inside, vp?.noX], [true, true]);
await shot("v-s44-small-mcp.png");
await press("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await setField("");
await closeCT(vs);
await ev(`(window.__ctSnap = null, 1)`);
check("V 메인 PC 예외 0", errors.slice(), []);

// ═══ W. 6차 실기 뒤 다듬기(S47–S52) ════════════════════════════════════════════════════════════════
errors.length = 0;
// S47 CLI 기본 모델에 Fast 를 고른 채 리로드 — 칩 번개 · 속도 줄이 그대로(스냅숏 cliModel) · 턴이 지나도 · 목록을 몰라도 고른 등급은 숨기지 않는다
const W_BASE = { cli: "codex", permMode: null, cliMode: CXMODE, commands: CODEX_CMDS, tiers: TIERS, cliModel: "gpt-6.2-sol" };
let wsp = await openCT("codex", W_BASE);
let WX = wsp.chat.chatId;
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
check("S47 CLI 기본 모델 — 속도 줄(스냅숏 cliModel 의 목록)", (await tierMenu())?.rows, ["default", "priority"]);
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-tier="priority"]')`);
await sleep(400);
await press("Escape");
check("S47 Fast 고름 → 명세 tier · 칩 번개", [(await chatSpec())?.chat?.tier, (await tierChip())?.id], ["priority", "priority"]);
const reloadWith = async (snapExtra) => {
  await reloadSnap(snapExtra);
  wsp = (await chatSpec()) ?? wsp;
};
await reloadWith({ ...W_BASE, tier: "priority" });
check("S47 리로드 뒤 — 칩 번개 그대로", (await tierChip())?.id, "priority");
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
let wt = await tierMenu();
check("S47 리로드 뒤 — 속도 줄 · Fast 고른 줄", [wt?.rows, wt?.checked, wt?.names], [["default", "priority"], "priority", ["CLI 기본", "Fast"]]);
await shot("w-s47-reload-tier-menu.png");
await press("Escape");
await turn(WX, "w1");
check("S47 턴이 지나도 칩 그대로", (await tierChip())?.id, "priority");
await shot("w-s47-reload-tier-chip.png");
// 옛 서버처럼 지금 모델을 모를 때 — 칩은 남고 속도 줄의 "CLI 기본" 으로 끈다
await reloadWith({ ...W_BASE, cliModel: undefined, tier: "priority" });
check("S47 지금 모델을 몰라도 고른 등급은 칩에 남는다", (await tierChip())?.id, "priority");
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu]')`, 3000);
wt = await tierMenu();
check("S47 목록 모름 — 속도 줄에 CLI 기본 + 고른 등급(이름은 다른 모델이 알린 것)", [wt?.rows, wt?.checked, wt?.names], [["default", "priority"], "priority", ["CLI 기본", "Fast"]]);
let w0 = await callCount();
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-tier="default"]')`);
await sleep(400);
check("S47 CLI 기본 → set_tier{null} · 칩 사라짐 · 명세 tier 없음", [(await callsOf("chat_tile_set_tier", w0)).map((a) => a.tier), await tierChip(), "tier" in ((await chatSpec())?.chat ?? {})], [[null], null, false]);
await press("Escape");
await ev(`(sessionStorage.removeItem('h.snap'), window.__ctSnap = ${JSON.stringify(W_BASE)}, 1)`);

// S48 끊긴 검토 — "검토를 중지했습니다" · 결과 글 뒤 · 다음 턴 뒤에도 흔적으로 남는다
await emit(READY_X7, WX);
await emit({ t: "turnStarted", turn: "rvS" }, WX);
await emit({ t: "review", phase: "started", label: "current changes", text: null }, WX);
await emit({ t: "text", item: "msg_rs", text: "Review was interrupted. Please re-run /review and wait for it to complete." }, WX);
await emit({ t: "review", phase: "stopped", label: "current changes", text: null }, WX);
await sleep(300);
const reviewOrder = () =>
  evj(`(() => { const n = document.querySelector('${L} [data-chat-tile-notice="review-stopped"]'); const a = [...document.querySelectorAll('${L} [data-item="assistant"]')].find((e) => e.textContent.includes('Review was interrupted'));
    return JSON.stringify({ text: n?.textContent.trim() ?? null, after: !!n && !!a && !!(a.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING), err: n?.classList.contains('err') ?? null,
      done: document.querySelectorAll('${L} [data-chat-tile-notice="reviewed"]').length, running: document.querySelectorAll('${L} [data-chat-tile-notice="reviewing"]').length }); })()`);
check("S48 끊긴 검토 → 중지 표지 · 결과 글 뒤 · 오류색 아님 · 마침 표지 · 검토 중 줄 없음", await reviewOrder(),
  { text: "검토를 중지했습니다: current changes", after: true, err: false, done: 0, running: 0 });
await shot("w-s48-review-stopped.png");
await emit({ t: "turnEnded", turn: "rvS", outcome: "interrupted", message: null }, WX);
await sleep(500);
await turn(WX, "w2");
await sleep(500);
check("S48 다음 턴 뒤 — 꼬리 표지는 걷혀도 흔적 줄 하나가 남는다",
  await evj(`JSON.stringify({ trace: [...document.querySelectorAll('${L} [data-chat-tile-review-trace]')].map((e) => [e.dataset.chatTileReviewTrace, e.textContent.trim()]), tail: document.querySelectorAll('${L} [data-chat-tile-notice="review-stopped"]').length })`),
  { trace: [["review-stopped", "검토를 중지했습니다: current changes"]], tail: 0 });
await shot("w-s48-review-trace.png");

// S52 검토가 서지 않음(review-failed) → 바쁨이 곧바로 풀려 보낼 수 있다 · 빈 목표 글의 까닭 · 낮은 타일의 목표 카드
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
await clickAt(`document.querySelector('${L} [data-chat-tile-review-start]')`);
await sleep(300);
await emit({ t: "notice", code: "review-failed", detail: "thread not loaded" }, WX);
await sleep(200);
await setField("검토 대신 그냥 물어볼게");
w0 = await callCount();
await press("Enter");
await sleep(300);
check("S52 review-failed → 곧바로 보낼 수 있다(15초를 기다리지 않는다)", (await callsOf("chat_tile_send", w0)).map((a) => a.text), ["검토 대신 그냥 물어볼게"]);
await turn(WX, "w3");
await setField("/goal");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
let wg = await goalCard();
check("S52 빈 목표 글 → [목표 정하기] 흐림 · 까닭 줄", [wg?.go, wg?.why], [false, "목표 글이 비었거나 너무 깁니다"]);
await shot("w-s52-goal-empty-why.png");
await press("Escape");
await emit({ t: "goal", goal: { objective: "count from 1 to 8, one number per turn", status: "paused", tokensUsed: 1400, tokenBudget: 100000, secondsUsed: 12, auto: false } }, WX);
// 타일 몸이 520×330 남짓 — 창은 탭 띠 · 상태 줄만큼 크다
await send("Emulation.setDeviceMetricsOverride", { width: 540, height: 420, deviceScaleFactor: 1, mobile: false });
await sleep(700);
await setField("/goal");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
await sleep(600);
const goalFieldSeen = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-goal-card]'); if (!c) return 'null'; const f = c.querySelector('[data-chat-tile-goal-objective]').getBoundingClientRect();
    const a = c.querySelector('[data-chat-tile-goal-actions]').getBoundingClientRect(); const body = document.querySelector('${L} [data-viewer-body]').getBoundingClientRect();
    const main = c.querySelector('.main').getBoundingClientRect(); const top = Math.max(body.top, main.top) - 1, bot = Math.min(body.bottom, main.bottom) + 1;
    const wi = c.querySelector('[data-chat-tile-goal-why-inline]'); const wiR = wi?.getBoundingClientRect();
    return JSON.stringify({ tight: c.hasAttribute('data-tight'), why: wi && wiR.height > 0 ? wi.textContent.trim() : null, field: f.height >= 24 && f.top >= top && f.bottom <= bot, actions: a.top >= body.top - 1 && a.bottom <= body.bottom + 1, focus: document.activeElement?.hasAttribute?.('data-chat-tile-goal-objective') ?? false,
      noX: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("S52 낮은 타일(약 520×330) 목표 카드 — 목표 글 칸이 먼저 보임 · 까닭은 글 칸 머리 · 단추 줄 보임 · 포커스 · 가로 넘침 없음", await goalFieldSeen(), { tight: true, why: "목표 글이 비었거나 너무 깁니다", field: true, actions: true, focus: true, noX: true });
await shot("w-s52-small-goal-card.png");
await press("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(400);
await emit({ t: "goal", goal: null }, WX);
await setField("");
await closeCT(wsp);
await ev(`(window.__ctSnap = null, 1)`);

// S49 Claude `/goal 조건` — 턴이 끝나 기록을 다시 받아도 사람이 보낸 말풍선 · 로컬 출력이 남는다(기록에 있는 모델 답은 겹치지 않는다)
wsp = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
WX = wsp.chat.chatId;
await setRecord([]);
await emit(READY_C, WX);
await setField("/goal 시험이 모두 지날 때까지");
w0 = await callCount();
await press("Enter");
const wsent = await callsOf("chat_tile_send", w0);
await emit({ t: "turnStarted", turn: null }, WX);
await emit({ t: "userAccepted", clientId: wsent[0]?.clientId ?? null, text: wsent[0]?.text }, WX);
await emit({ t: "text", item: null, text: "Goal set: 시험이 모두 지날 때까지" }, WX);
await emit({ t: "text", item: null, text: "시험을 돌려 보겠습니다." }, WX);
// 기록 읽기는 `/goal` 의 사람 말 · 로컬 출력을 숨긴다 — 모델 답만 남는다
await ev(`(window.__transcript = { items: [{ role: 'assistant', text: '시험을 돌려 보겠습니다.', truncated: false, images: 0, tool: null, at: Date.now() + 50 }], cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, WX);
await sleep(900);
await turn(WX, "w4");
await sleep(900);
check("S49 다음 턴 뒤에도 — `/goal` 말풍선 · 로컬 출력 · 모델 답은 한 번씩",
  await evj(`JSON.stringify({ users: [...document.querySelectorAll('${L} [data-item="user"]')].map((e) => e.textContent.trim()).filter((x) => x.startsWith('/goal')),
    set: [...document.querySelectorAll('${L} [data-item="assistant"]')].filter((e) => e.textContent.includes('Goal set:')).length,
    answer: [...document.querySelectorAll('${L} [data-item="assistant"]')].filter((e) => e.textContent.includes('시험을 돌려 보겠습니다')).length })`),
  { users: ["/goal 시험이 모두 지날 때까지"], set: 1, answer: 1 });
await shot("w-s49-goal-bubble-kept.png");

// S49b Claude `/code-review`(답 줄의 턴 시간 글은 빼고 센다) — 기록은 사람 말을 글 그대로 돌려주고 로컬 출력은 숨긴다 · 답은 한 번 남고 말풍선은 겹치지 않는다
await setField("/code-review low");
w0 = await callCount();
await press("Enter");
const rsent = await callsOf("chat_tile_send", w0);
await emit({ t: "turnStarted", turn: null }, WX);
await emit({ t: "userAccepted", clientId: rsent[0]?.clientId ?? null, text: rsent[0]?.text }, WX);
await emit({ t: "toolStarted", item: "rv1", name: "Task", summary: "review", input: null }, WX);
await emit({ t: "text", item: null, text: "(none)" }, WX);
await ev(`(window.__transcript = { items: [...window.__transcript.items, { role: 'user', text: '/code-review low', truncated: false, images: 0, tool: null, at: Date.now() - 200 }], cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, WX);
await sleep(900);
const reviewSeen = () => evj(`JSON.stringify({ users: [...document.querySelectorAll('${L} [data-item="user"]')].map((e) => e.textContent.trim()).filter((x) => x.startsWith('/code-review')).length,
  out: [...document.querySelectorAll('${L} [data-item="assistant"]')].filter((e) => { const c = e.cloneNode(true); c.querySelectorAll('[data-msg-time]').forEach((t) => t.remove()); return c.textContent.trim() === '(none)'; }).length })`);
check("S49b `/code-review` 턴 끝 — 말풍선 하나 · 답 (none) 한 번", [rsent.map((a) => a.text), await reviewSeen()], [["/code-review low"], { users: 1, out: 1 }]);
await turn(WX, "w5");
await sleep(900);
check("S49b 다음 턴 뒤에도 그대로", await reviewSeen(), { users: 1, out: 1 });
await shot("w-s49b-code-review-kept.png");
await setRecord([]);

// S50 MCP 풍선 — 시작 전 · 연결된 줄은 로그인 안내 없음 · 꺼지고 도구 없는 줄은 맨 뒤 흐림 · 사건 줄의 Aynx 표 · 읽기 실패는 곧바로 풍선에
await closeCT(wsp);
wsp = await openCT("claude", { permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
WX = wsp.chat.chatId;
await ev(`(window.__ctMcpAnswer = false, 1)`);
await setField("/mcp");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 3000);
await sleep(300);
let wp = await mcpPop();
check("S50 시작 전 — 첫 메시지 뒤에 보인다 · '마지막 턴 기준' · '없습니다' 없음",
  [await ev(`document.querySelector('[data-chat-tile-mcp-empty]')?.textContent.trim() ?? null`), wp?.dim],
  ["CLI가 아직 시작되지 않았습니다 — 첫 메시지를 보낸 뒤 목록이 나타납니다", null]);
await shot("w-s50-mcp-not-started.png");
await press("Escape");
await ev(`(window.__ctMcpAnswer = true, 1)`);
await emit(READY_C, WX);
await setField("/mcp");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('[data-chat-tile-mcp-popover]')`, 3000);
// 서버가 사건 줄에도 표 둘을 얹는다 — 리로드 없이 첫 풍선에서 보인다
await emit({ t: "mcpStatus", source: "list", servers: [
  { name: "old-srv", state: "disabled", auth: null, tools: 0, scope: "user", aynx: false, picked: false },
  { name: "linear", state: "connected", auth: "notLoggedIn", tools: 7, scope: "user", aynx: false, picked: false },
  { name: "aynx-sessions", state: "connected", auth: null, tools: 14, scope: "app", aynx: true, picked: false },
  { name: "gmail", state: "needsAuth", auth: null, tools: null, scope: "cloud", aynx: false, picked: false },
  { name: "tavily", state: "connected", auth: null, tools: 3, scope: "app", aynx: false, picked: true },
] }, WX);
await sleep(300);
wp = await mcpPop();
check("S50 줄 순서 · 표(사건에서) · 로그인 안내는 needsAuth 줄만 · 꺼지고 도구 없는 줄 흐림",
  [wp?.rows, wp?.tags, wp?.login, await ev(`[...document.querySelectorAll('[data-chat-tile-mcp-row].idle')].map((e) => e.dataset.chatTileMcpRow).join(',')`)],
  [["aynx-sessions", "gmail", "linear", "tavily", "old-srv"], ["Aynx", "", "", "Aynx가 실음", ""], ["gmail"], "old-srv"]);
await shot("w-s50-mcp-rows.png");
await clickAt(`document.querySelector('[data-chat-tile-mcp-refresh]')`);
await sleep(200);
check("S50 [새로 고침] → 묻는 중", (await mcpPop())?.asking, true);
await emit({ t: "notice", code: "mcp-status-failed", detail: null }, WX);
await sleep(300);
wp = await mcpPop();
check("S50 읽기 실패 알림 → 묻는 중이 곧바로 풀리고 풍선에 실패 글(빨강)",
  [wp?.asking, wp?.dim, await ev(`document.querySelector('[data-chat-tile-mcp-dim]')?.classList.contains('err') ?? null`)], [false, "MCP 상태를 읽지 못했습니다", true]);
await shot("w-s50-mcp-failed.png");
await press("Escape");

// S51 `/` 메뉴 — 쉬는 포인터 밑에 메뉴가 떠도 줄을 고르지 않는다(실제로 움직일 때만) · 정확히 친 그대로 보내는 명령은 Enter 한 번에 간다
const wrapBox = await evj(`(() => { const r = document.querySelector('${L} [data-flip-composer] .wrap').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + 80), y: Math.round(r.top - 18) }); })()`);
await mouse("mouseMoved", wrapBox.x, wrapBox.y, { buttons: 0 });
await setField("/c");
await sleep(400);
const under = () => ev(`document.elementFromPoint(${wrapBox.x}, ${wrapBox.y})?.closest('[data-chat-tile-slash]')?.dataset.chatTileSlash ?? null`);
let wm = await slashMenu();
const firstPick = wm?.rows?.find((r) => !(wm?.off ?? []).includes(r)) ?? null;
const hovered = await under();
check("S51 쉬는 포인터 밑에 메뉴가 떠도 — 고른 줄은 첫 줄(포인터 밑 줄이 아니다)", [wm?.sel, hovered !== null && hovered !== firstPick], [firstPick, true]);
await mouse("mouseMoved", wrapBox.x, wrapBox.y, { buttons: 0 });
await sleep(200);
check("S51 같은 자리의 움직임 사건 — 그대로", (await slashMenu())?.sel, firstPick);
// 메뉴가 뜬 뒤 첫 움직임은 기준점 — 이어지는 움직임부터 고른다
await mouse("mouseMoved", wrapBox.x + 2, wrapBox.y, { buttons: 0 });
await mouse("mouseMoved", wrapBox.x + 4, wrapBox.y, { buttons: 0 });
await sleep(200);
check("S51 실제로 움직이면 그 줄을 고른다", (await slashMenu())?.sel, await under());
await shot("w-s51-slash-pointer.png");
await mouse("mouseMoved", 5, 5, { buttons: 0 });
await setField("/code-review");
await sleep(300);
w0 = await callCount();
await press("Enter");
await sleep(400);
check("S51 정확히 친 `/code-review` + Enter → 한 번에 보냄 · 칸 비움", [(await callsOf("chat_tile_send", w0)).map((a) => a.text), (await fieldState()).value], [["/code-review"], ""]);
await turn(WX, "w5");
await setField("/code-review");
await sleep(300);
await press("Tab");
check("S51 Tab 은 그대로 넣기 — 보내지 않음", [(await fieldState()).value, (await callsOf("chat_tile_send", w0)).length], ["/code-review ", 1]);
await setField("/review");
await sleep(300);
w0 = await callCount();
await press("Enter");
await sleep(300);
check("S51 별칭 `/review` 도 Enter 한 번 — 친 글 그대로", (await callsOf("chat_tile_send", w0)).map((a) => a.text), ["/review"]);
await turn(WX, "w6");
await setField("/code-rev");
await sleep(300);
w0 = await callCount();
await press("Enter");
await sleep(300);
check("S51 덜 친 이름 + Enter → 줄을 넣기만(보내지 않음)", [(await fieldState()).value, (await callsOf("chat_tile_send", w0)).length], ["/code-review ", 0]);
await setField("/mcp");
await sleep(300);
w0 = await callCount();
await press("Enter");
await sleep(300);
check("S51 Aynx 동작 줄은 그대로(풍선) · 보내지 않음", [await ev(`!!document.querySelector('[data-chat-tile-mcp-popover]')`), (await callsOf("chat_tile_send", w0)).length], [true, 0]);
await press("Escape");
await setField("");
await closeCT(wsp);
await ev(`(window.__ctSnap = null, window.__ctMcpAnswer = undefined, 1)`);
check("W 메인 PC 예외 0", errors.slice(), []);

setLabel("remote-h-1");
setSubGen(1);
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
// S45 원격 창 — 넷 동작(검토 · 목표 시작/멈춤 · MCP 읽기 · 속도) · 속도를 골라도 명세는 그대로 · 목표 시작 거절(재확인)은 카드에 글 · 다시 보내지 않음
const V_PANE = { id: "home-1", kind: "chat", tileKey: "ck", chat: { chatId: CHAT, cli: "codex", model: "", effort: "", cwd: "C:/src/proj" } };
const vMirror = (pane) =>
  ev(`(async () => {
    const s = await ${importApp("mirror/snapshot")};
    const tab = { id: 'home-tab', title: 'c', tabKey: 'tk', workspaceId: 'w1', root: { type: 'leaf', pane: ${JSON.stringify(pane)} } };
    window.__emit('mirror-layout', s.buildSnapshot({ source: 'home', workspace: { id: 'w1', name: 'W' }, tabs: [tab], activeTabId: 'home-tab', focusOf: () => 'home-1' }));
  })()`);
const V_SNAP = { cli: "codex", cliMode: CXMODE, commands: CODEX_CMDS, tiers: TIERS, mcpStatus: { source: "startup", stale: false, servers: MCP_ROWS },
  goal: { objective: "원격에서 본 목표", status: "active", tokensUsed: 120000, tokenBudget: 250000, secondsUsed: 40, auto: false } };
await ev(`(window.__ctSnap = ${JSON.stringify(V_SNAP)}, 1)`);
await vMirror(V_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal]')`, 8000);
await emit(READY_X7, CHAT);
await sleep(400);
const vSpecR = await chatSpec();
let vr0 = await callCount();
check("S45 원격 — 목표 띠 · 120k / 250k", [(await goalBand())?.status, (await goalBand())?.tokens], ["active", "120k / 250k"]);
await shot("v-s45-remote-band.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-pause]')`);
await sleep(300);
check("S45 원격 — [멈춤] → goal_stop{pause}", (await goalCalls(vr0)).map(([c, a]) => [c, a.action]), [["chat_tile_goal_stop", "pause"]]);
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
vr0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-review-start]')`);
await sleep(300);
check("S45 원격 — 검토 → chat_tile_review", (await callsOf("chat_tile_review", vr0)).map((a) => a.target), [{ type: "uncommittedChanges" }]);
await turn(CHAT, "rr1");
await setField("/mcp");
await sleep(200);
vr0 = await callCount();
await press("Enter");
await sleep(300);
check("S45 원격 — MCP 풍선 · 묻기 한 번", [await ev(`!!document.querySelector('[data-chat-tile-mcp-popover]')`), (await mcpAsks(vr0)).length], [true, 1]);
await shot("v-s45-remote-mcp.png");
await press("Escape");
await clickAt(`document.querySelector('${L} [data-chat-model-chip]')`);
await waitFor(`!!document.querySelector('[data-flip-model-menu] [data-flip-tier]')`, 3000);
vr0 = await callCount();
await clickAt(`document.querySelector('[data-flip-model-menu] [data-flip-tier="priority"]')`);
await sleep(400);
check("S45 원격 — 속도 → set_tier{priority} · 칩 번개 · 명세 그대로", [(await callsOf("chat_tile_set_tier", vr0)).map((a) => a.tier), (await tierChip())?.id, JSON.stringify(await chatSpec()) === JSON.stringify(vSpecR)],
  [["priority"], "priority", true]);
await press("Escape");
// 목표 정하기 거절(원격 재확인) — 카드에 글 · 한 번만
await ev(`(window.__ctGoalFail = 'the master password was not confirmed', 1)`);
await setField("/goal 원격 목표");
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
vr0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-set]')`);
await sleep(600);
check("S45 원격 — 목표 정하기 거절 → 카드 글 · goal_start 한 번 · 다시 보내지 않음", [(await goalCard())?.error, (await goalCalls(vr0)).map(([c]) => c)], ["the master password was not confirmed", ["chat_tile_goal_start"]]);
await shot("v-s45-remote-goal-refused.png");
await sleep(1500);
check("S45 원격 — 1.5초 뒤에도 다시 보내지 않음", (await goalCalls(vr0)).length, 1);
await ev(`(window.__ctGoalFail = null, 1)`);
await clickAt(`document.querySelector('${L} [data-chat-tile-goal-cancel]')`);
check("S45 원격 — 명세 그대로", JSON.stringify(await chatSpec()) === JSON.stringify(vSpecR), true);
check("S45 원격 예외 0", errors.slice(), []);

await bootPage({ remote: true, width: 400, height: 844, mobile: true });
errors.length = 0;
// S46 폰 폭 400 — 띠 · MCP 풍선 · 검토 · 목표 카드가 화면 안 · 누르기 좋은 크기 · 예외 0
await ev(`(window.__ctSnap = ${JSON.stringify(V_SNAP)}, 1)`);
await vMirror(V_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal]')`, 8000);
await emit(READY_X7, CHAT);
await sleep(500);
let vph = await goalBand();
check("S46 폰 — 띠 화면 안 · 입력 칸 위 · 단추 띠 안 · 가로 넘침 없음", [vph?.inside, vph?.clear, vph?.btnsIn, vph?.noX], [true, true, true, true]);
check("S46 폰 — 띠 단추 ≥ 36px", await ev(`[...document.querySelectorAll('${L} [data-chat-tile-goal] .btns button')].every((b) => b.getBoundingClientRect().height >= 36)`), true);
await shot("v-s46-phone-band.png");
await setField("/mcp");
await sleep(200);
await press("Enter");
await sleep(400);
const vpm = await mcpPop();
check("S46 폰 — MCP 풍선 화면 안 · 가로 넘침 없음", [vpm?.inside, vpm?.noX], [true, true]);
await shot("v-s46-phone-mcp.png");
await press("Escape");
await setField("/review");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-review-card]')`, 3000);
await clickAt(`document.querySelector('${L} [data-chat-tile-review-kind="commit"]')`);
await sleep(400);
const vpr = await reviewCard();
check("S46 폰 — 검토 카드 화면 안 · 단추 줄 보임 · 라디오 ≥ 40px", [vpr?.inside, vpr?.actionsSeen, vpr?.noX, await ev(`[...document.querySelectorAll('${L} [data-chat-tile-review-kind]')].every((b) => b.getBoundingClientRect().height >= 40)`)],
  [true, true, true, true]);
await shot("v-s46-phone-review.png");
await press("Escape");
// 폰은 Enter 가 줄바꿈 — `/` 메뉴의 줄로 연다
await setField("/goal");
await sleep(200);
await press("Enter");
await waitFor(`!!document.querySelector('${L} [data-chat-tile-goal-card]')`, 3000);
await sleep(400);
const vpg = await goalCard();
check("S46 폰 — 목표 카드 화면 안 · 단추 줄 보임 · 갈음 안내", [vpg?.inside, vpg?.actionsSeen, vpg?.noX, vpg?.replace], [true, true, true, true]);
await shot("v-s46-phone-goal.png");
await press("Escape");
await setField("");
await ev(`(window.__ctSnap = null, 1)`);
check("S46 폰 예외 0", errors.slice(), []);

done();
