// 헤드리스 검증 — **채팅 모양 AI 타일 · 작업(하위 에이전트 · 백그라운드)**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// T(작업 — 하위 에이전트 · 백그라운드): 에이전트 도구 줄(설명 · 도는 중 지금 하는 일 · 도구 수 · 걸린 시간 · 끝나면 ✓ 합계 · 멈춤 표지) ·
// "백그라운드 N" 칩(0개면 없음 · 좁으면 숫자) · 목록 풍선(줄 · 걸린 시간 · [중지] → stop_task{taskId} · 멈추는 중 · 빠짐) · 턴이 끝나도 에이전트가 남으면
// 탭 점 "작업 중"(셸만 남으면 아님) · 자동 턴 표시 줄(꼬리 · 기록 흔적) · 턴 밖 권한 카드에 답하기 · 원격 창 · Codex(같은 사건 — 에이전트 줄 = 이름 마디 ·
// 칩 · 목록의 에이전트 · 셸 · [중지] · 에이전트가 남으면 작업 중).
//
//   node scripts/dev/run-harness.mjs chat-tile-tasks-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, key, clickAt, check, CONV, bootPage, callsOf, callCount, emit, L, CODEX_PERMS, openChatTile,
  pushMirror, MIRROR_PANE, CMODE, setLabel, setSubGen, done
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
const SHELL = { id: "s1", item: "toolu_B", kind: "shell", background: true, status: "running", description: "채팅 타일 하네스 한 번 돌리기", activity: null, tools: null, ms: null, startedAt: T0 - 48_000 };
const bgOf = (...ts) => ts.map((x) => ({ id: x.id, kind: x.kind, description: x.description, startedAt: x.startedAt }));
const toolLine = (name) =>
  evj(`(() => { const b = [...document.querySelectorAll('${L} [data-item="tool"] .tline')].filter((x) => x.dataset.tool === '${name}').pop(); if (!b) return 'null';
    return JSON.stringify({ task: b.dataset.toolTask ?? null, spin: !!b.querySelector('[data-tool-running]'), done: !!b.querySelector('.tdone'), sum: b.querySelector('.tsum')?.textContent.trim() ?? null,
      act: b.querySelector('[data-tool-task-activity]')?.textContent.trim() ?? null, stats: b.querySelector('[data-tool-task-stats]')?.textContent.trim() ?? null,
      flag: b.querySelector('[data-tool-task-flag]')?.textContent.trim() ?? null }); })()`);
const bgChipNow = () =>
  evj(`(() => { const c = document.querySelector('${L} [data-chat-tile-bg-chip]'); if (!c) return 'null'; const vis = (s) => { const e = c.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; };
    return JSON.stringify({ n: c.dataset.chatTileBgChip, word: vis('.word') ? c.querySelector('.word').textContent.trim() : null, num: vis('.num'), ring: !!c.querySelector('[data-busy-ring]') }); })()`);
const bgPop = () =>
  evj(`(() => { const p = document.querySelector('[data-chat-tile-bg-popover]'); if (!p) return 'null'; return JSON.stringify({ title: p.querySelector('.title')?.textContent.trim(),
    rows: [...p.querySelectorAll('[data-chat-tile-bg-row]')].map((r) => ({ id: r.dataset.chatTileBgRow, head: [...r.querySelectorAll('.r1 > span')].map((x) => x.textContent.trim()).join(' '),
      act: r.querySelector('[data-chat-tile-bg-activity]')?.textContent.trim() ?? null, time: r.querySelector('[data-chat-tile-bg-time]')?.textContent.trim() ?? null,
      stop: r.querySelector('[data-chat-tile-bg-stop]')?.textContent.trim(), locked: r.querySelector('[data-chat-tile-bg-stop]')?.getAttribute('aria-disabled') === 'true' })),
    note: p.querySelector('[data-chat-tile-bg-note]')?.textContent.trim() ?? null, err: p.querySelector('[data-chat-tile-bg-error]')?.textContent.trim() ?? null }); })()`);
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
  [tl?.task, tl?.spin, tl?.sum, tl?.act, /^도구 34 · 12:4\d$/.test(tl?.stats ?? "")], ["running", true, "— 채팅 타일 머리줄 칩", "· Running cargo test…", true]);
const tick1 = tl?.stats;
await sleep(2100);
tl = await toolLine("Agent");
check("T2 걸린 시간은 화면이 초 단위로 센다(진행 줄 없이도)", tl?.stats !== tick1, true);
const sl = await toolLine("Bash");
check("T2 백그라운드 셸 줄 — 도는 표시 · 걸린 시간(도구 수 · 지금 하는 일 없음)", [sl?.task, sl?.spin, sl?.act, /^0:(4|5)\d$/.test(sl?.stats ?? "")], ["running", true, null, true]);
await shot("t2-agent-running.png");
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
check("T3 칩 = 도는 표시 + 백그라운드 2", await bgChipNow(), { n: "2", word: "백그라운드 2", num: false, ring: true });
check("T3 칩은 왼쪽 무리([+] 오른쪽) · 권한 모드 칩 왼쪽 · 같은 줄", await ev(`(() => { const p = document.querySelector('${L} [data-chat-tile-plus]').getBoundingClientRect(); const m = document.querySelector('${L} [data-chat-tile-mode-chip]').getBoundingClientRect(); const el = document.querySelector('${L} [data-chat-tile-bg-chip]'); const c = el.getBoundingClientRect(); return !!el.closest('[data-flip-leading]') && c.left >= p.right && c.right <= m.left && Math.abs((c.top + c.bottom) / 2 - (m.top + m.bottom) / 2) < 3; })()`), true);
check("T3 에이전트가 남아 탭 표식은 작업 중", await tTabDot(), "running");
await shot("t3-bg-chip.png");
// 목록 풍선
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
let bp = await bgPop();
check("T4 목록 — 제목 · 줄(종류 · 설명 · 지금 하는 일 · 시간 · [중지]) · 안내",
  [bp?.title, bp?.rows.map((r) => [r.id, r.head, r.act, /^\d+:\d\d$/.test(r.time ?? ""), r.stop, r.locked]), bp?.note],
  ["백그라운드 작업 2", [["a1", "에이전트 · 채팅 타일 머리줄 칩", "Running cargo test…", true, "중지", false], ["s1", "셸 · 채팅 타일 하네스 한 번 돌리기", null, true, "중지", false]],
    "입력 칸의 중지(■)는 지금 답만 멈춥니다. 백그라운드 작업은 여기서 따로 멈춥니다."]);
await shot("t4-bg-list.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="s1"]')`);
await sleep(300);
bp = await bgPop();
check("T5 [중지] → stop_task{chat, epoch, taskId} · 그 줄은 멈추는 중으로 잠김", [await callsOf("chat_tile_stop_task", c0), bp?.rows.find((r) => r.id === "s1")?.stop, bp?.rows.find((r) => r.id === "s1")?.locked],
  [[{ chat: TC, epoch: 1, taskId: "s1" }], "멈추는 중", true]);
await shot("t5-stopping.png");
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="s1"]')`);
await sleep(200);
check("T5 잠긴 줄은 다시 보내지 않는다", (await callsOf("chat_tile_stop_task", c0)).length, 1);
await emit({ t: "task", task: { ...SHELL, status: "stopped" } }, TC);
await emit({ t: "backgroundTasks", tasks: bgOf(AGENT) }, TC);
await sleep(400);
bp = await bgPop();
check("T5 멈춤 확인(목록에서 빠짐) · 칩 1", [bp?.rows.map((r) => r.id), (await bgChipNow())?.n], [["a1"], "1"]);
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
check("T9 셸만 남음 — 칩 1 · 탭 표식은 작업 중 아님", [(await bgChipNow())?.n, (await tTabDot()) !== "running"], ["1", true]);
// 좁은 타일 — 도는 표시 + 숫자
await send("Emulation.setDeviceMetricsOverride", { width: 520, height: 760, deviceScaleFactor: 1, mobile: false });
await sleep(800);
check("T10 좁은 타일 — 칩은 도는 표시 + 숫자", await bgChipNow(), { n: "1", word: null, num: true, ring: true });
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
check("T11 거절 — 오류 줄 · 잠금 풂", [bp?.err, bp?.rows[0]?.locked], ["이미 끝났거나 목록에 없는 작업입니다", false]);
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
  [tl?.task, tl?.spin, tl?.sum, tl?.act, /^도구 1 · 0:2\d$/.test(tl?.stats ?? "")], ["running", true, "— ping", "· ping -n 6 127.0.0.1", true]);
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
check("T12 Codex 턴 뒤(기록 줄) — 살아 있는 에이전트 줄은 돈다", [tl?.task, tl?.spin, tl?.sum, tl?.act], ["running", true, "— checks", "· cargo test"]);
check("T12 Codex 칩 = 백그라운드 2 · 탭 표식 작업 중", [await bgChipNow(), await xTabDot()], [{ n: "2", word: "백그라운드 2", num: false, ring: true }, "running"]);
await shot("t12-codex-bg-chip.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-bg-chip]')`);
await waitFor(`!!document.querySelector('[data-chat-tile-bg-popover]')`, 3000);
bp = await bgPop();
check("T12 Codex 목록 — 에이전트(이름 마디 · 지금 하는 일) · 셸(명령 글)",
  bp?.rows.map((r) => [r.id, r.head, r.act, /^\d+:\d\d$/.test(r.time ?? ""), r.stop, r.locked]),
  [[SUB2, "에이전트 · checks", "cargo test", true, "중지", false], [XEXEC, "셸 · npm run dev", null, true, "중지", false]]);
await shot("t12-codex-bg-list.png");
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-bg-stop="${SUB2}"]')`);
await sleep(300);
bp = await bgPop();
check("T12 Codex [중지] → stop_task{taskId: 하위 스레드} · 멈추는 중", [await callsOf("chat_tile_stop_task", c0), bp?.rows.find((r) => r.id === SUB2)?.stop],
  [[{ chat: XTC, epoch: 1, taskId: SUB2 }], "멈추는 중"]);
await emit({ t: "task", task: { ...XA2, background: true, status: "stopped", activity: "cargo test", tools: 3, ms: 9_000 } }, XTC);
await emit({ t: "backgroundTasks", tasks: bgOf(XSH) }, XTC);
await sleep(400);
bp = await bgPop();
check("T12 Codex 멈춤 확인 — 빠짐 · 칩 1 · 셸만 남아 작업 중 아님", [bp?.rows.map((r) => r.id), (await bgChipNow())?.n, (await xTabDot()) !== "running"], [[XEXEC], "1", true]);
check("T12 Codex 멈춘 에이전트 줄 — 멈춤 표지", (await toolLine("Agent"))?.flag, "멈춤");
await key("Escape");
check("T12 콘솔 오류 0", errors.slice(), []);

// T13 원격 창 — 스냅숏의 목록으로 칩 · 풍선 · [중지]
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
check("T13 원격 창 — [중지] = stop_task 하나", (await callsOf("chat_tile_stop_task", c0)).map((a) => a.taskId), ["a1"]);
await shot("t13-remote.png");
await ev(`(window.__ctSnap = null, 1)`);
check("T13 원격 창 예외 0", errors.slice(), []);

done();
