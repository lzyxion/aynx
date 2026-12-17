// 헤드리스 검증 — **채팅 모양 AI 타일 · 작업(하위 에이전트 · 백그라운드)**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// T(작업 — 하위 에이전트 · 백그라운드): 에이전트 도구 줄(설명 · 도는 중 지금 하는 일 · 토큰/도구 수 · 걸린 시간 · 끝나면 ✓ 합계 · 멈춤 표지) ·
// 겹친 동그라미 칩(0개면 없음 · 좁으면 무리마다 하나 + 숫자) · 호버 알약 · 상세 카드(제목 · 모델 · 토큰 수 · 걸린 시간 · 단계 기록 · ←/→ · 셸 출력 꼬리 task_output ·
// 중지 아이콘 → stop_task{taskId} · 멈추는 중 · 빠짐) · 턴이 끝나도 에이전트가 남으면
// 묶기를 켜도 1초 시계가 묶음을 다시 짓지 않음(T2b) · 탭 점 "작업 중"(셸만 남으면 아님) · 자동 턴 표시 줄(꼬리 · 기록 흔적) · 턴 밖 권한 카드에 답하기 · 원격 창 · Codex(같은 사건 — 에이전트 줄 = 이름 마디 ·
// 칩 · 목록의 에이전트 · 셸 · 중지 · 에이전트가 남으면 작업 중) · AI CLI 를 부른 셸(T11b — 에이전트 무리 · 그 CLI 로고 · 모델 · 카드에 명령 한 줄) · agy(턴 끝 다시 읽기 뒤에도 에이전트 줄 ✓ — 기록 도구 id 되돌리기).
//
//   node scripts/dev/run-harness.mjs chat-tile-tasks-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, key, clickAt, check, CONV, bootPage, callsOf, callCount, emit, L, CODEX_PERMS, openChatTile,
  pushMirror, MIRROR_PANE, CMODE, setLabel, setSubGen, done, openAgy, READY_A, AMODE, SET
} from "./chat-tile-kit.mjs";
let c0;

// ═══ T. 작업 — 하위 에이전트 · 백그라운드 작업 ═══════════════════════════════════════════════
setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const TSPEC = await openChatTile("claude", { status: "ready", cliMode: CMODE });
const TC = TSPEC.chat.chatId;
const TTAB = TSPEC.tab;
const T0 = Date.now();
const AGENT = { id: "a1", item: "toolu_A", kind: "agent", background: true, status: "running", description: "채팅 타일 머리줄 칩", activity: null, tools: null, ms: null, startedAt: T0 - 760_000 };
const SHELL = { id: "s1", item: "toolu_B", kind: "shell", background: true, status: "running", description: "채팅 타일 하네스 한 번 돌리기", command: "npm run harness", activity: null, tools: null, ms: null, startedAt: T0 - 48_000 };
const bgOf = (...ts) => ts.map((x) => ({ id: x.id, kind: x.kind, description: x.description, startedAt: x.startedAt, ...(x.command ? { command: x.command } : {}) }));
// 셸 출력 꼬리(`chat_tile_task_output` 스텁이 읽는다)
await ev(`(window.__ctOut = { s1: { text: '> vite\\nready in 812 ms', more: false } }, 1)`);
const toolLine = (name) =>
  evj(`(() => { const b = [...document.querySelectorAll('${L} [data-item="tool"] .tline')].filter((x) => x.dataset.tool === '${name}').pop(); if (!b) return 'null';
    return JSON.stringify({ task: b.dataset.toolTask ?? null, spin: !!b.querySelector('[data-tool-running]'), done: !!b.querySelector('.tdone'), sum: b.querySelector('.tsum')?.textContent.trim() ?? null,
      act: b.querySelector('[data-tool-task-activity]')?.textContent.trim() ?? null, stats: b.querySelector('[data-tool-task-stats]')?.textContent.trim() ?? null,
      flag: b.querySelector('[data-tool-task-flag]')?.textContent.trim() ?? null }); })()`);
// 칩 — 글자 없음 · 무리마다 보이는 동그라미 수 · 보이는 숫자(좁은 타일) · +N
const bgChipNow = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-bg-chip]'); if (!c) return 'null'; const vis = (e) => !!e && e.getClientRects().length > 0;
    const g = (k) => { const e = c.querySelector('[data-chat-tile-bg-group="' + k + '"]'); return e ? { avs: [...e.querySelectorAll('[data-chat-tile-bg-av]')].filter(vis).length,
      count: vis(e.querySelector('[data-chat-tile-bg-count]')) ? e.querySelector('[data-chat-tile-bg-count]').textContent.trim() : null, more: vis(e.querySelector('[data-chat-tile-bg-more]')) ? e.querySelector('[data-chat-tile-bg-more]').textContent.trim() : null } : null; };
    return JSON.stringify({ n: c.dataset.chatTileBgChip, agent: g('agent'), shell: g('shell'), label: c.getAttribute('aria-label') }); })()`);
// 상세 카드 — 고른 작업 · 제목 · 둘째 줄 · 중지 단추 · 동그라미 줄(하나뿐이면 없다) · 단계 기록 · 셸 출력
const bgPop = () =>
  evj(`(() => { const p = document.querySelector('[data-chat-tile-bg-popover]'); if (!p) return 'null'; const b = p.querySelector('[data-chat-tile-bg-stop]');
    const tabs = [...p.querySelectorAll('[data-chat-tile-bg-row]')].map((r) => r.dataset.chatTileBgRow);
    return JSON.stringify({ pick: p.dataset.chatTileBgPick, kind: p.dataset.kind, title: p.querySelector('[data-chat-tile-bg-title]')?.textContent.trim() ?? null,
      sub: p.querySelector('[data-chat-tile-bg-sub]')?.textContent.trim() ?? null, rows: tabs.length ? tabs : [p.dataset.chatTileBgPick],
      sel: p.querySelector('[data-chat-tile-bg-row][aria-selected="true"]')?.dataset.chatTileBgRow ?? null,
      stop: b?.getAttribute('aria-label') ?? null, locked: b?.getAttribute('aria-disabled') === 'true',
      icon: !!b && !!b.querySelector('svg') && b.textContent.trim() === '', stopTitle: b ? (b.getAttribute('title') ?? b.dataset.tip) === b.getAttribute('aria-label') : null,
      steps: [...p.querySelectorAll('[data-chat-tile-bg-steps] li')].map((li) => [li.querySelector('.tx')?.textContent.trim(), li.classList.contains('now')]),
      out: p.querySelector('[data-chat-tile-bg-out]')?.textContent ?? null,
      note: p.querySelector('[data-chat-tile-bg-note]')?.textContent.trim() ?? null, err: p.querySelector('[data-chat-tile-bg-error]')?.textContent.trim() ?? null,
      w: Math.round(p.getBoundingClientRect().width), fits: p.getBoundingClientRect().right <= innerWidth && p.getBoundingClientRect().left >= 0 }); })()`);
// 호버 알약 — 칩에 포인터를 올리면 입력 칸 위로 뜬다
const bgFan = () =>
  evj(`(() => { const f = document.querySelector('[data-chat-tile-bg-fan]'); if (!f) return 'null';
    return JSON.stringify([...f.querySelectorAll('[data-chat-tile-bg-pill]')].map((p) => [p.dataset.chatTileBgPill, p.querySelector('.d')?.textContent.trim(), p.querySelector('.m')?.textContent.trim() ?? null])); })()`);
const hoverChip = async () => {
  const r = await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-bg-chip]').getBoundingClientRect(); return JSON.stringify([c.left + c.width / 2, c.top + c.height / 2]); })()`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r[0], y: r[1] });
};
const hoverAway = () => send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
const tTabDot = () => ev(`document.querySelector('[data-tab="${TTAB}"] [data-agent-dot]')?.dataset.agentDot ?? null`);

check("T1 작업이 없으면 칩 없음", await bgChipNow(), null);
// 대화 id 를 알아야 턴 뒤 기록을 받는다(꼬리 → 기록 줄)
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: null, models: [], efforts: {}, conversationId: CONV }, TC);
await emit({ t: "turnStarted", turn: "t1" }, TC);
await emit({ t: "toolStarted", item: "toolu_A", name: "Agent", summary: "채팅 타일 머리줄 칩" }, TC);
await emit({ t: "backgroundTasks", tasks: bgOf(AGENT) }, TC);
await emit({ t: "task", task: AGENT }, TC);
await emit({ t: "toolFinished", item: "toolu_A", ok: true, output: "Async agent launched successfully." }, TC);
await emit({ t: "toolStarted", item: "toolu_B", name: "Bash", summary: "npm run harness" }, TC);
await emit({ t: "backgroundTasks", tasks: bgOf(AGENT, SHELL) }, TC);
await emit({ t: "task", task: SHELL }, TC);
await emit({ t: "toolFinished", item: "toolu_B", ok: true, output: "Command running in background with ID: s1" }, TC);
await emit({ t: "text", item: null, text: "구현을 에이전트에 맡겼습니다. 끝나면 알려 드리겠습니다." }, TC);
await emit({ t: "task", task: { ...AGENT, activity: "Running cargo test…", tools: 34 } }, TC);
await sleep(1300);
let tl = await toolLine("Agent");
check("T2 에이전트 줄 — 설명 · 도는 표시 · 지금 하는 일 · 도구 수 · 걸린 시간(도구 결과가 와도 작업이 끝날 때까지 돈다)",
  [tl?.task, tl?.spin, tl?.sum, tl?.act, /^도구 34 · 12:4\d$/.test(tl?.stats ?? "")], ["running", true, "채팅 타일 머리줄 칩", "· Running cargo test…", true]);
const tick1 = tl?.stats;
await sleep(2100);
tl = await toolLine("Agent");
check("T2 걸린 시간은 화면이 초 단위로 센다(진행 줄 없이도)", tl?.stats !== tick1, true);
const sl = await toolLine("Bash");
check("T2 백그라운드 셸 줄 — 도는 표시 · 걸린 시간(도구 수 · 지금 하는 일 없음)", [sl?.task, sl?.spin, sl?.act, /^0:(4|5)\d$/.test(sl?.stats ?? "")], ["running", true, null, true]);
await shot("t2-agent-running.png");
// T2b 도구 묶기를 켜도 1초 시계는 묶음을 다시 짓지 않는다 — 걸린 시간 글만(호출 수 = V8 정밀 커버리지 · 바로 앞 take 가 0 으로 돌린다)
await ev(`(async () => (await ${SET}).setFoldTools(true))()`);
await sleep(600);
const callsIn = (cov, file, fn) =>
  cov.filter((s) => s.url.includes(file)).flatMap((s) => s.functions).filter((f) => f.functionName === fn).reduce((a, f) => a + f.ranges[0].count, 0);
const takeCov = async () => (await send("Profiler.takePreciseCoverage")).result.result;
await send("Profiler.enable");
await send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
await takeCov();
const fs0 = (await toolLine("Agent"))?.stats;
await sleep(2300);
let cov = await takeCov();
const [fa, fb] = [await toolLine("Agent"), await toolLine("Bash")];
check("T2b 묶기 켬 — 도는 작업의 줄은 묶이지 않고 돈다 · 시계는 간다", [fa?.spin, fb?.spin, fa?.stats !== fs0, await ev(`document.querySelectorAll('${L} [data-item="tool-fold"]').length`)], [true, true, true, 0]);
check("T2b 시계 두 박자 — 묶기(foldTools) 0번 · 걸린 시간은 도는 줄만 다시 셈(toolTaskLine > 0)",
  [callsIn(cov, "/src/lib/tool-fold.ts", "foldTools"), callsIn(cov, "/src/lib/chat-tile/chat-tile-tasks.ts", "toolTaskLine") > 0], [0, true]);
await emit({ t: "task", task: { ...AGENT, activity: "Running cargo test…", tools: 34 } }, TC);
await sleep(300);
cov = await takeCov();
check("T2b 작업 사건이 오면 묶음은 다시 짓는다(재는 길이 살아 있다)", callsIn(cov, "/src/lib/tool-fold.ts", "foldTools") > 0, true);
await send("Profiler.stopPreciseCoverage");
await send("Profiler.disable");
await ev(`(async () => (await ${SET}).setFoldTools(false))()`);
await sleep(400);
// 턴 끝 — 기록에 같은 줄(도구 호출 id)이 있다
const TREC = [
  { role: "user", text: "상단에 동일하게 넣어주세요", truncated: false, images: 0, tool: null, at: T0 - 800_000 },
  { role: "tool", text: null, truncated: false, images: 0, at: T0 - 790_000, tool: { id: "toolu_A", name: "Agent", summary: "채팅 타일 머리줄 칩", input: null, inputTruncated: false, output: "Async agent launched successfully.", outputTruncated: false, error: false } },
  { role: "tool", text: null, truncated: false, images: 0, at: T0 - 60_000, tool: { id: "toolu_B", name: "Bash", summary: "npm run harness", input: null, inputTruncated: false, output: "Command running in background", outputTruncated: false, error: false } },
  { role: "assistant", text: "구현을 에이전트에 맡겼습니다. 끝나면 알려 드리겠습니다.", truncated: false, images: 0, tool: null, at: T0 - 50_000 },
];
await ev(`(window.__transcript = { items: ${JSON.stringify(TREC)}, cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: "t1", outcome: "ok", message: null }, TC);
await sleep(1200);
tl = await toolLine("Agent");
check("T3 턴이 끝나도(기록 줄) 작업이 살아 있으면 도는 표시", [tl?.task, tl?.spin, tl?.act], ["running", true, "· Running cargo test…"]);
check("T3 칩 = 겹친 동그라미(에이전트 1 · 셸 1) · 글자 없음 · 이름은 aria-label", await bgChipNow(),
  { n: "2", agent: { avs: 1, count: null, more: null }, shell: { avs: 1, count: null, more: null }, label: "백그라운드 작업 2개" });
check("T3 칩은 왼쪽 무리([+] 오른쪽) · 권한 모드 칩 왼쪽 · 같은 줄", await ev(`(() => { const p = document.querySelector('${L} [data-chat-tile-plus]').getBoundingClientRect(); const m = document.querySelector('${L} [data-chat-tile-mode-chip]').getBoundingClientRect(); const el = document.querySelector('${L} [data-chat-tile-bg-chip]'); const c = el.getBoundingClientRect(); return !!el.closest('[data-flip-leading]') && c.left >= p.right && c.right <= m.left && Math.abs((c.top + c.bottom) / 2 - (m.top + m.bottom) / 2) < 3; })()`), true);
check("T3 에이전트가 남아 탭 표식은 작업 중", await tTabDot(), "running");
await shot("t3-bg-chip.png");
// 호버 — 알약(에이전트 = 설명 · 시간 / 셸 = 명령 · 시간)
await hoverChip();
await waitFor(`!!document.querySelector('[data-chat-tile-bg-fan]')`, 2000);
await sleep(400);
let fan = await bgFan();
check("T3 호버 알약 — 에이전트 먼저 · 셸은 명령 글", fan?.map((p) => [p[0], p[1], /^\d+:\d\d$/.test(p[2] ?? "")]), [["a1", "채팅 타일 머리줄 칩", true], ["s1", "npm run harness", true]]);
check("T3 알약은 같은 너비 · 칩 바로 위(10px 안) · 칩에 브라우저 툴팁 없음 · 상자 넘침(스크롤 막대) 없음", await evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-bg-chip]'); const ps = [...document.querySelectorAll('[data-chat-tile-bg-fan] [data-chat-tile-bg-pill]')].map((p) => p.getBoundingClientRect()); const last = ps.at(-1); const gap = c.getBoundingClientRect().top - last.bottom;
  const f = document.querySelector('[data-chat-tile-bg-fan]'); return JSON.stringify([new Set(ps.map((r) => Math.round(r.width))).size, gap >= 0 && gap <= 10, c.hasAttribute('title'), f.scrollHeight <= f.clientHeight]); })()`), [1, true, false, true]);
await shot("t3-bg-fan.png");
await hoverAway();
await sleep(80);
check("T3 포인터가 떠나면 바로 접힌다(미룸 없음)", await bgFan(), null);
await sleep(400);
check("T3 접힌 뒤 알약 상자는 숨고 누르기를 받지 않으며 넘침(스크롤 막대) 없음", await ev(`(() => { const f = document.querySelector('[data-chat-tile-bg-chip]') && document.querySelector('.fan'); return !f || (getComputedStyle(f).pointerEvents === 'none' && f.inert && getComputedStyle(f).visibility === 'hidden' && f.scrollHeight <= f.clientHeight); })()`), true);
// 칩 누름 = 첫 작업의 상세 카드
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
let bp = await bgPop();
check("T4 카드 — 첫 작업(에이전트) · 제목 = 설명 · 둘째 줄 = 시간뿐(모델 · 토큰 모름 · 도구 수는 안 보임) · 동그라미 줄 · 단계 기록",
  [bp?.pick, bp?.title, /^\d+:\d\d$/.test(bp?.sub ?? ""), bp?.rows, bp?.sel, bp?.steps, bp?.note],
  ["a1", "채팅 타일 머리줄 칩", true, ["a1", "s1"], "a1", [["Running cargo test…", true]], null]);
check("T4 중지 단추 = 아이콘만 · title = aria-label · 이름", [bp?.icon, bp?.stopTitle, bp?.stop, bp?.locked], [true, true, "이 백그라운드 작업 멈추기", false]);
await shot("t4-bg-card.png");
// 토큰 수 · 모델(뒤 사건에 이름표가 없어도 앞 값을 지킨다)
await emit({ t: "task", task: { ...AGENT, activity: "Running cargo test…", tools: 34, tokens: 29_400, model: "claude-opus-5-5", effort: "high" } }, TC);
await sleep(400);
bp = await bgPop();
check("T4 둘째 줄 = 모델 · 토큰 수 · 시간", /^Opus 5\.5 · High · 29\.4k 토큰 · \d+:\d\d$/.test(bp?.sub ?? ""), true);
check("T4 토큰 수가 오면 에이전트 도구 줄 끝도 토큰 수", /^29\.4k 토큰 · 1\d:\d\d$/.test((await toolLine("Agent"))?.stats ?? ""), true);
await emit({ t: "task", task: { ...AGENT, activity: "Searching for on_task_progress in src-tauri/src/side_chat/claude.rs and every file that mentions it", tools: 35, tokens: 30_100 } }, TC);
await sleep(400);
bp = await bgPop();
check("T4 지금 하는 일이 바뀌면 단계가 쌓인다(마지막 줄이 지금)", bp?.steps, [["Running cargo test…", false], ["Searching for on_task_progress in src-tauri/src/side_chat/claude.rs and every file that mentions it", true]]);
await shot("t4-bg-card-steps.png");
// → 로 셸 — 제목 = 명령 · 둘째 줄 = 설명 · 시간 · 출력 꼬리(보이는 동안만 1초마다)
c0 = await callCount();
await key("ArrowRight");
await sleep(1500);
bp = await bgPop();
check("T4 → 로 셸 — 제목 = 명령 · 둘째 줄 = 설명 · 시간 · 출력 꼬리", [bp?.pick, bp?.sel, bp?.title, /^채팅 타일 하네스 한 번 돌리기 · \d+:\d\d$/.test(bp?.sub ?? ""), bp?.out?.trim()],
  ["s1", "s1", "npm run harness", true, "> vite\nready in 812 ms"]);
check("T4 출력 읽기 = task_output{chat, epoch, taskId} · 1초 간격", [(await callsOf("chat_tile_task_output", c0))[0], (await callsOf("chat_tile_task_output", c0)).length >= 2],
  [{ chat: TC, epoch: 1, taskId: "s1" }, true]);
await shot("t4-bg-card-shell.png");
c0 = await callCount();
await key("ArrowLeft");
await sleep(1500);
check("T4 ← 로 에이전트 — 출력 읽기 멈춤", [(await bgPop())?.pick, (await callsOf("chat_tile_task_output", c0)).length], ["a1", 0]);
// 좁은 창 — 창 크기가 바뀌면 카드가 닫히니 좁힌 뒤 다시 연다
await key("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 520, height: 760, deviceScaleFactor: 1, mobile: false });
await sleep(800);
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
check("T4 좁은 창 — 카드가 창 안에", (await bgPop())?.fits, true);
await shot("t4-bg-card-narrow.png");
await key("Escape");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(500);
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
await clickAt(`document.querySelector('[data-chat-tile-bg-popover] [data-chat-tile-bg-row="s1"]')`);
await sleep(200);
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="s1"]')`);
await sleep(300);
bp = await bgPop();
check("T5 중지 → stop_task{chat, epoch, taskId} · 그 작업은 멈추는 중으로 잠김(이름 · title 도 멈추는 중)", [await callsOf("chat_tile_stop_task", c0), bp?.stop, bp?.locked, bp?.icon, bp?.stopTitle],
  [[{ chat: TC, epoch: 1, taskId: "s1" }], "멈추는 중", true, true, true]);
await shot("t5-stopping.png");
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="s1"]')`);
await sleep(200);
check("T5 잠긴 작업은 다시 보내지 않는다", (await callsOf("chat_tile_stop_task", c0)).length, 1);
await emit({ t: "task", task: { ...SHELL, status: "stopped" } }, TC);
await emit({ t: "backgroundTasks", tasks: bgOf(AGENT) }, TC);
await sleep(400);
bp = await bgPop();
check("T5 멈춤 확인(목록에서 빠짐) — 카드는 남은 첫 작업으로 · 칩 1", [bp?.rows, bp?.pick, (await bgChipNow())?.n], [["a1"], "a1", "1"]);
check("T5 셸 줄 — 멈춤 표지", (await toolLine("Bash"))?.flag, "멈춤");
await key("Escape");
await sleep(200);
check("T5 Esc 로 풍선이 닫힌다", await ev(`!document.querySelector('[data-chat-tile-bg-popover]')`), true);
// 턴 밖 권한 요청 — 백그라운드 에이전트가 묻는다
c0 = await callCount();
await emit({ t: "permission", requestId: "p-bg", kind: "tool", title: "Bash", detail: "Run tests", toolName: "Bash", input: { command: "npm test", description: "Run tests" } }, TC);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="p-bg"]')`, 3000);
check("T6 턴 밖 권한 카드가 선다", await ev(`!!document.querySelector('${L} [data-chat-tile-perm="p-bg"] .perm-actions button')`), true);
await clickAt(`[...document.querySelectorAll('${L} [data-chat-tile-perm="p-bg"] .perm-actions button')].find((b) => b.textContent.trim() === '허용')`);
await sleep(300);
check("T6 [허용] → decide{allow}", (await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision]), [["p-bg", "allow"]]);
await emit({ t: "permissionResolved", requestId: "p-bg", decision: "allow", by: "human" }, TC);
// 에이전트 끝 → CLI 가 연 알림 턴
await emit({ t: "task", task: { ...AGENT, status: "completed", activity: "Running cargo test…", tools: 58, ms: 1_265_000 } }, TC);
await emit({ t: "backgroundTasks", tasks: [] }, TC);
await emit({ t: "turnStarted", turn: "t2" }, TC);
await emit({ t: "taskTurn", tasks: [{ kind: "agent", status: "completed", description: "채팅 타일 머리줄 칩" }] }, TC);
await emit({ t: "text", item: null, text: "에이전트가 끝났습니다. 캡처를 확인하고 게이트를 돌렸습니다." }, TC);
await sleep(500);
check("T7 칩 사라짐(0개)", await bgChipNow(), null);
check("T7 자동 턴 표시 줄 · 말풍선 없음", [await ev(`document.querySelector('${L} [data-chat-tile-notice="task-turn"]')?.textContent.trim() ?? null`),
  await ev(`[...document.querySelectorAll('${L} [data-item="user"]')].length`)], ["백그라운드 작업 완료 · 에이전트 · 채팅 타일 머리줄 칩", 1]);
tl = await toolLine("Agent");
check("T7 끝난 에이전트 줄 — ✓ + 합계(도구 수 · CLI 가 알린 시간)", [tl?.task, tl?.spin, tl?.done, tl?.act, tl?.stats], ["done", false, true, null, "도구 58 · 21:05"]);
await shot("t7-auto-turn.png");
await emit({ t: "task", task: { ...AGENT, status: "completed", activity: "Running cargo test…", tools: 58, tokens: 36_400, ms: 1_265_000 } }, TC);
await sleep(300);
check("T7 끝난 줄도 토큰 수가 있으면 토큰 수 · 시간", (await toolLine("Agent"))?.stats, "36.4k 토큰 · 21:05");
await ev(`(window.__transcript.items.push({ role: 'assistant', text: '에이전트가 끝났습니다. 캡처를 확인하고 게이트를 돌렸습니다.', truncated: false, images: 0, tool: null, at: Date.now() + 1000 }), 1)`);
await emit({ t: "turnEnded", turn: "t2", outcome: "ok", message: null }, TC);
await sleep(1200);
check("T8 턴 뒤 — 표시 줄은 기록 흔적으로 그 답 앞에", await evj(`(() => { const r = document.querySelector('${L}'); const tr = r.querySelector('[data-chat-tile-task-turn-trace]'); const as = [...r.querySelectorAll('[data-item="assistant"]')].pop();
  return JSON.stringify([!!tr, tr ? !!(tr.compareDocumentPosition(as) & Node.DOCUMENT_POSITION_FOLLOWING) : null, !!r.querySelector('[data-chat-tile-notice="task-turn"]')]); })()`), [true, true, false]);
check("T8 탭 표식 — 작업이 끝나면 작업 중 아님", (await tTabDot()) !== "running", true);
await shot("t8-agent-done.png");
// 셸만 남은 것은 작업 중으로 보지 않는다
await emit({ t: "backgroundTasks", tasks: bgOf({ ...SHELL, id: "s2", startedAt: Date.now() }) }, TC);
await sleep(400);
check("T9 셸만 남음 — 칩 1(셸 무리만) · 탭 표식은 작업 중 아님", [(await bgChipNow())?.n, (await bgChipNow())?.agent, (await tTabDot()) !== "running"], ["1", null, true]);
// 좁은 타일 — 무리마다 맨 앞 하나 + 숫자
await send("Emulation.setDeviceMetricsOverride", { width: 520, height: 760, deviceScaleFactor: 1, mobile: false });
await sleep(800);
check("T10 좁은 타일 — 칩은 맨 앞 하나 + 숫자", await bgChipNow(), { n: "1", agent: null, shell: { avs: 1, count: "1", more: null }, label: "백그라운드 작업 1개" });
await shot("t10-narrow.png");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(500);
// 서버가 목록 밖이라 거절 — 풍선에 문구 · 잠금 풂
await emit({ t: "backgroundTasks", tasks: bgOf({ ...SHELL, id: "s2", startedAt: Date.now() }) }, TC);
await ev(`(window.__ctBg = [], 1)`);
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="s2"]')`);
await sleep(400);
bp = await bgPop();
check("T11 거절 — 오류 줄 · 잠금 풂 · 출력 없음은 조용한 한 줄", [bp?.err, bp?.locked, bp?.note], ["이미 끝났거나 목록에 없는 작업입니다", false, "아직 출력이 없습니다"]);
await key("Escape");
// AI CLI 를 부른 셸(`codex exec`)은 하위 에이전트와 같게 — 에이전트 무리 · Codex 로고 · 설명 · -m 모델 · 카드에 원래 명령 한 줄
const CX = { ...SHELL, id: "s3", item: "toolu_C", description: "관문 압축 구현", command: "cd C:/w; codex exec -m gpt-6.3-astra -C C:/w - < c.md > r.log 2>&1", startedAt: Date.now() - 41_000 };
await emit({ t: "backgroundTasks", tasks: bgOf({ ...SHELL, id: "s2", startedAt: Date.now() }, CX) }, TC);
await sleep(400);
const cxChip = await bgChipNow();
check("T11b AI CLI 셸 — 에이전트 무리 1 · 셸 무리 1", [cxChip?.n, cxChip?.agent?.avs, cxChip?.shell?.avs], ["2", 1, 1]);
check("T11b AI CLI 셸이 남으면 탭 표식은 작업 중(다른 셸만 남으면 아님 — T9)", await tTabDot(), "running");
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
await clickAt(`document.querySelector('[data-chat-tile-bg-row="s3"]')`);
await sleep(300);
check("T11b 카드 — 에이전트 · 설명 제목 · 모델 · 원래 명령 한 줄 · Codex 로고", await evj(`(() => { const p = document.querySelector('[data-chat-tile-bg-popover]');
  return JSON.stringify({ kind: p.dataset.kind, title: p.querySelector('[data-chat-tile-bg-title]')?.textContent.trim(), sub: (p.querySelector('[data-chat-tile-bg-sub]')?.textContent ?? '').split(' · ')[0],
    cmd: p.querySelector('[data-chat-tile-bg-cmd]')?.textContent.startsWith('cd C:/w; codex exec') ?? false, logo: !!p.querySelector('.head .av.agent svg') }); })()`),
  { kind: "agent", title: "관문 압축 구현", sub: "GPT-6.3-Astra", cmd: true, logo: true });
await shot("t11b-cli-agent-card.png");
await key("Escape");
check("T 콘솔 오류 0", errors.slice(), []);

// T12 Codex 타일 — 같은 사건 · 같은 화면(에이전트 줄 = 띄움 표지 줄 · 이름 마디 · 셸 작업 id = 명령 줄 id)
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const TX = await openChatTile("codex", { cli: "codex", status: "ready", cliMode: { mode: "auto", choices: CODEX_PERMS } });
const XTC = TX.chat.chatId;
const XTAB = TX.tab;
const XCONV = "01a21e84-57cc-76a1-b8f1-0000000000c2";
const X0 = Date.now();
const SUB1 = "01a00000-0000-7000-8000-0000000000e2";
const SUB2 = "01a00000-0000-7000-8000-0000000000e4";
const XEXEC = "exec-00000000-0000-4000-8000-0000000000b1";
const XA1 = { id: SUB1, item: "call_x1", kind: "agent", background: false, status: "running", description: "ping", activity: null, tools: null, ms: null, startedAt: X0 - 21_000 };
const XA2 = { id: SUB2, item: "call_x2", kind: "agent", background: false, status: "running", description: "checks", activity: null, tools: null, ms: null, startedAt: X0 - 9_000 };
const XSH = { id: XEXEC, item: XEXEC, kind: "shell", background: true, status: "running", description: "npm run dev", activity: null, tools: null, ms: null, startedAt: X0 - 5_000 };
const xTabDot = () => ev(`document.querySelector('[data-tab="${XTAB}"] [data-agent-dot]')?.dataset.agentDot ?? null`);
await emit({ t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6.2-astra", models: [], efforts: {}, conversationId: XCONV }, XTC);
await emit({ t: "turnStarted", turn: "x1" }, XTC);
await emit({ t: "toolStarted", item: "call_x1", name: "Agent", summary: "ping" }, XTC);
await emit({ t: "task", task: XA1 }, XTC);
await emit({ t: "toolFinished", item: "call_x1", ok: true, output: null }, XTC);
await emit({ t: "task", task: { ...XA1, activity: "ping -n 6 127.0.0.1", tools: 1 } }, XTC);
await sleep(1200);
tl = await toolLine("Agent");
check("T12 Codex 에이전트 줄 — 이름 마디 · 도는 표시 · 지금 하는 일(명령 글) · 도구 수 · 걸린 시간",
  [tl?.task, tl?.spin, tl?.sum, tl?.act, /^도구 1 · 0:2\d$/.test(tl?.stats ?? "")], ["running", true, "ping", "· ping -n 6 127.0.0.1", true]);
check("T12 Codex 앞에서 도는 에이전트 — 칩 없음", await bgChipNow(), null);
await shot("t12-codex-agent-running.png");
await emit({ t: "task", task: { ...XA1, status: "completed", activity: "ping -n 6 127.0.0.1", tools: 1, ms: 16_847 } }, XTC);
await sleep(300);
tl = await toolLine("Agent");
check("T12 Codex 끝난 에이전트 줄 — ✓ + 합계(도구 수 · 하위 턴 시간)", [tl?.task, tl?.spin, tl?.done, tl?.act, tl?.stats], ["done", false, true, null, "도구 1 · 0:16"]);
await shot("t12-codex-agent-done.png");
// 기다리지 않는 에이전트 · 끝나지 않은 명령 — 본 턴 끝에 백그라운드로(목록이 턴 끝보다 먼저 온다)
await emit({ t: "toolStarted", item: "call_x2", name: "Agent", summary: "checks" }, XTC);
await emit({ t: "task", task: XA2 }, XTC);
await emit({ t: "toolFinished", item: "call_x2", ok: true, output: null }, XTC);
await emit({ t: "toolStarted", item: XEXEC, name: "command", summary: "npm run dev" }, XTC);
await emit({ t: "text", item: null, text: "에이전트와 개발 서버를 띄웠습니다." }, XTC);
await emit({ t: "task", task: XSH }, XTC);
await emit({ t: "task", task: { ...XA2, background: true, activity: "cargo test", tools: 3 } }, XTC);
await emit({ t: "backgroundTasks", tasks: bgOf(XA2, XSH) }, XTC);
// 기록 — 띄움 표지 줄은 호출 id(call_…)로 맞는다. 명령 줄의 기록 id 는 실시간 id(exec-…)와 달라 기록 줄에는 작업이 실리지 않는다(남은 구멍)
const XREC = [
  { role: "user", text: "핑과 검사를 맡겨 주세요", truncated: false, images: 0, tool: null, at: X0 - 30_000 },
  { role: "tool", text: null, truncated: false, images: 0, at: X0 - 21_000, tool: { id: "call_x1", name: "Agent", summary: "ping", input: null, inputTruncated: false, output: null, outputTruncated: false, error: false } },
  { role: "tool", text: null, truncated: false, images: 0, at: X0 - 9_000, tool: { id: "call_x2", name: "Agent", summary: "checks", input: null, inputTruncated: false, output: null, outputTruncated: false, error: false } },
  { role: "assistant", text: "에이전트와 개발 서버를 띄웠습니다.", truncated: false, images: 0, tool: null, at: X0 - 4_000 },
];
await ev(`(window.__transcript = { items: ${JSON.stringify(XREC)}, cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: "x1", outcome: "ok", message: null }, XTC);
await sleep(1200);
tl = await toolLine("Agent");
check("T12 Codex 턴 뒤(기록 줄) — 살아 있는 에이전트 줄은 돈다", [tl?.task, tl?.spin, tl?.sum, tl?.act], ["running", true, "checks", "· cargo test"]);
check("T12 Codex 칩 = 에이전트 1 · 셸 1 · 탭 표식 작업 중", [await bgChipNow(), await xTabDot()],
  [{ n: "2", agent: { avs: 1, count: null, more: null }, shell: { avs: 1, count: null, more: null }, label: "백그라운드 작업 2개" }, "running"]);
await shot("t12-codex-bg-chip.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
bp = await bgPop();
check("T12 Codex 카드 — 에이전트(이름 마디 · 지금 하는 일 · 도구 수는 안 보임) · 셸이 동그라미 줄에",
  [bp?.pick, bp?.title, /^\d+:\d\d$/.test(bp?.sub ?? ""), bp?.steps, bp?.rows, bp?.stop, bp?.locked],
  [SUB2, "checks", true, [["cargo test", true]], [SUB2, XEXEC], "이 백그라운드 작업 멈추기", false]);
await shot("t12-codex-bg-list.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="${SUB2}"]')`);
await sleep(300);
bp = await bgPop();
check("T12 Codex 중지 → stop_task{taskId: 하위 스레드} · 멈추는 중", [await callsOf("chat_tile_stop_task", c0), bp?.stop],
  [[{ chat: XTC, epoch: 1, taskId: SUB2 }], "멈추는 중"]);
await emit({ t: "task", task: { ...XA2, background: true, status: "stopped", activity: "cargo test", tools: 3, ms: 9_000 } }, XTC);
await emit({ t: "backgroundTasks", tasks: bgOf(XSH) }, XTC);
await sleep(400);
bp = await bgPop();
check("T12 Codex 멈춤 확인 — 빠짐 · 칩 1 · 셸만 남아 작업 중 아님", [bp?.rows, (await bgChipNow())?.n, (await xTabDot()) !== "running"], [[XEXEC], "1", true]);
check("T12 Codex 멈춘 에이전트 줄 — 멈춤 표지", (await toolLine("Agent"))?.flag, "멈춤");
await key("Escape");
check("T12 콘솔 오류 0", errors.slice(), []);

// T12a agy 타일 — 기록의 도구 id(`agy-<step>-<n>`)는 앱이 지은 값이라 턴 끝에 본 호출 id 로 되돌려야 끝난 에이전트 줄이 남는다
await bootPage({ remote: false, width: 1280, height: 860, agy: true });
errors.length = 0;
const TA = await openAgy({ cli: "agy", status: "ready", cliMode: AMODE });
const ATC = TA.chat.chatId;
const A0 = Date.now();
const ACALL = "call_7346732835411953363";
const AAG = { id: ACALL, item: ACALL, kind: "agent", background: true, status: "running", description: "Pinger (general)", activity: null, tools: null, ms: null, startedAt: A0 - 20_000 };
await emit(READY_A, ATC);
await emit({ t: "turnStarted", turn: null }, ATC);
await emit({ t: "userAccepted", clientId: "a-c1", text: "하위 에이전트로 ping" }, ATC);
await emit({ t: "toolStarted", item: ACALL, name: "invoke_subagent", summary: "Pinger (general)" }, ATC);
await emit({ t: "task", task: AAG }, ATC);
await emit({ t: "backgroundTasks", tasks: bgOf(AAG) }, ATC);
await emit({ t: "toolFinished", item: ACALL, ok: true, output: null }, ATC);
await emit({ t: "task", task: { ...AAG, activity: "Ping localhost 100 times" } }, ATC);
await sleep(1200);
tl = await toolLine("invoke_subagent");
check("T12a agy 도는 동안 — 에이전트 줄 · 지금 하는 일", [tl?.task, tl?.spin, tl?.act], ["running", true, "· Ping localhost 100 times"]);
const AREC = [
  { role: "user", text: "하위 에이전트로 ping", truncated: false, images: 0, tool: null, at: A0 - 25_000 },
  { role: "tool", text: null, truncated: false, images: 0, at: A0 - 20_000, tool: { id: "agy-3-0", name: "invoke_subagent", summary: "Pinger (general)", input: null, inputTruncated: false, output: "spawned", outputTruncated: false, error: false } },
  { role: "assistant", text: "핑을 마쳤습니다.", truncated: false, images: 0, tool: null, at: A0 - 1_000 },
];
await ev(`(window.__transcript = { items: ${JSON.stringify(AREC)}, cursor: null }, 1)`);
await emit({ t: "text", item: "agy-text-1", text: "핑을 마쳤습니다." }, ATC);
await emit({ t: "task", task: { ...AAG, status: "completed", ms: 33_000 } }, ATC);
await emit({ t: "backgroundTasks", tasks: [] }, ATC);
await emit({ t: "turnEnded", turn: null, outcome: "ok", message: null }, ATC);
await sleep(1500);
tl = await toolLine("invoke_subagent");
check("T12a agy 턴 끝 다시 읽기 뒤 — 기록 줄에도 ✓ · 걸린 시간(도구 수 없음)", [tl?.task, tl?.spin, tl?.done, tl?.act, tl?.stats], ["done", false, true, null, "0:33"]);
check("T12a agy 꼬리는 걷혔다(기록 줄 하나)", await ev(`[...document.querySelectorAll('${L} [data-item="tool"] .tline')].filter((x) => x.dataset.tool === 'invoke_subagent').length`), 1);
await shot("t12a-agy-agent-done.png");
check("T12a 콘솔 오류 0", errors.slice(), []);

// T13 원격 창 — 스냅숏의 목록으로 칩 · 풍선 · 중지
setLabel("remote-h-1");
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__ctSnap = { cli: 'claude', status: 'ready', cliMode: ${JSON.stringify(CMODE)}, tasks: [${JSON.stringify({ ...AGENT, activity: "Running cargo test…", tools: 3, startedAt: Date.now() - 30_000 })}], background: ${JSON.stringify(bgOf({ ...AGENT, startedAt: Date.now() - 30_000 }))} }, 1)`);
await pushMirror({ ...MIRROR_PANE, chat: { ...MIRROR_PANE.chat, cli: "claude" } });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-bg-chip]')`, 8000);
check("T13 원격 창 — 칩", (await bgChipNow())?.n, "1");
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="a1"]')`);
await sleep(300);
check("T13 원격 창 — 중지 = stop_task 하나", (await callsOf("chat_tile_stop_task", c0)).map((a) => a.taskId), ["a1"]);
await shot("t13-remote.png");
await ev(`(window.__ctSnap = null, 1)`);
check("T13 원격 창 예외 0", errors.slice(), []);

done();
