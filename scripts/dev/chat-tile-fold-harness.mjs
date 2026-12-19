// 헤드리스 검증 — **채팅 모양 AI 타일 · 도구 묶음 문장**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// F1 run 마다 문장 한 줄(이름 둘까지 · 외 N개 · 실패 수) · 글이 끼면 새 문장 · 하위 에이전트는 제 줄 · 서버 이름
// F2 문장 → 부른 차례의 도구 목록 → 내용(역할 단계 없음) · F3 도는 동안 = 문장 + 도는 도구 한 줄 · F4 좁은 폭에서 자르지 않음
// F5 묶기를 끄면 도구마다 한 줄 — 펼침 꺾쇠 없음 · 줄을 누르면 내용 · 글줄과 왼쪽 끝이 같다
// F6 웹 검색 — 검색어 없이 시작하면 "웹 검색 중" · 끝나면 검색어 뒤에 결과 사이트 둘과 나머지 수(묶기를 꺼도 같은 글)
// F7 맨 끝 "…하는 중" 줄이 상황 따라 — 생각 · 작업 · 찾아보기 · 답 쓰기 · 압축
// F8 AI CLI 를 부른 명령(`codex exec`)은 하위 에이전트 줄과 같게 — 제 줄 · 그 CLI 로고 · 설명 · 모델 칩 · 끝나도 묶이지 않음
// F9 브라우저 도구 · 읽기 — 도는 동안 · 끝난 문장 모두 "페이지 확인" · 문장은 한 줄(블록 아이콘이 끼면 줄이 갈라진다)
//
//   node scripts/dev/run-harness.mjs chat-tile-fold-harness.mjs <outdir> --size 1280x860
import { bootPage, check, clickAt, emit, errors, ev, evj, openCT, rec, seedRecord, setLabel, setSubGen, shot, sleep, tool, waitFor, done, CMODE, L, READY_C, RVC, SET } from "./chat-tile-kit.mjs";

setLabel("main");
setSubGen(1);
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
await ev(`(async () => (await ${SET}).setFoldTools(true))()`);

const T0 = Date.now() - 60_000;
const call = (name, summary, output = "ok", extra = {}) => rec("tool", null, T0, { tool: tool(name, JSON.stringify({ target: summary }), output, { summary, ...extra }) });
const RECORD = [
  rec("user", "알림 문구가 http 일 때만 뜨게 고쳐 줘", T0),
  rec("assistant", "문구가 있는 자리를 찾아보겠습니다.", T0),
  call("Grep", "http"),
  call("Grep", "https"),
  call("Read", "src/i18n/ko/pane.ts"),
  call("Read", "src/i18n/en/pane.ts"),
  call("Read", "src-tauri/src/web_tile.rs"),
  rec("assistant", "세 파일을 고치고 확인하겠습니다.", T0),
  call("Edit", "src/i18n/ko/pane.ts"),
  call("Edit", "src/i18n/en/pane.ts"),
  call("Edit", "src-tauri/src/web_tile.rs"),
  call("Bash", "npm run check"),
  call("Bash", "cd src-tauri && cargo test", "test only_http ... FAILED", { error: true }),
  call("Bash", "cd src-tauri && cargo test"),
  rec("assistant", "문서와 서버 상태도 함께 확인하겠습니다.", T0),
  call("WebFetch", "https://svelte.dev/docs/svelte/snippet"),
  call("mcp__aynx-sessions__list_sessions", ""),
  call("Agent", "메뉴 줄 짓는 자리 찾기"),
  call("mcp__aynx-sessions__get_scrollback", ""),
  rec("assistant", "알림 문구가 이제 http · https 주소에서만 뜹니다.", T0),
];

const s = await openCT("claude", { permMode: null, cliMode: CMODE });
const CH = s.chat.chatId;
check("기록이 선다", await seedRecord(CH, RECORD, { ...READY_C, conversationId: RVC }, 1), true);
await waitFor(`document.querySelectorAll('${L} [data-tool-fold]').length === 3`, 5000);
const sentences = () => evj(`JSON.stringify([...document.querySelectorAll('${L} [data-tool-fold]')].map((b) => b.textContent.trim()))`);
const typingLabel = () => ev(`document.querySelector('${L} [data-item="typing"] .typing-label')?.textContent.trim() ?? null`);
const lone = () => evj(`JSON.stringify([...document.querySelectorAll('${L} [data-item="tool"] .tline')].filter((x) => !x.closest('[data-tool-fold-rows]')).map((x) => [!!x.querySelector('[data-tool-running]'), x.textContent.replace(/\\s+/g, ' ').trim()]))`);

check("F1 run 마다 문장 한 줄 · 실패 수 · 앞의 cd 는 뗀다", await sentences(), [
  "http, https 찾기 · ko/pane.ts, en/pane.ts 외 1개 읽기",
  "ko/pane.ts, en/pane.ts 외 1개 수정 · npm run check, cargo test 실행 1번 실패",
  "svelte.dev 참고 · aynx-sessions 도구 2개 사용",
]);
check("F1 하위 에이전트는 제 줄", await lone(), [[false, "메뉴 줄 짓는 자리 찾기"]]);
await shot("fold-closed.png");

const SECOND = `document.querySelectorAll('${L} [data-tool-fold]')[1]`;
const ROWS = `${L} [data-tool-fold-rows] .tline`;
await clickAt(SECOND);
await waitFor(`document.querySelectorAll('${ROWS}').length === 6`, 3000);
check("F2 펼치면 부른 차례로 도구 하나에 한 줄 · 실패 표지", await evj(`JSON.stringify([...document.querySelectorAll('${ROWS}')].map((x) => x.textContent.replace(/\\s+/g, ' ').trim()))`), [
  "src/i18n/ko/pane.ts", "src/i18n/en/pane.ts", "src-tauri/src/web_tile.rs", "npm run check", "cd src-tauri && cargo test 실패", "cd src-tauri && cargo test",
]);
await clickAt(`document.querySelectorAll('${ROWS}')[4]`);
await waitFor(`!!document.querySelector('${L} [data-tool-fold-rows] [data-tool-body]')`, 3000);
check("F2 도구를 누르면 내용", await ev(`document.querySelector('${L} [data-tool-fold-rows] [data-tool-body]')?.textContent.includes('only_http ... FAILED') ?? false`), true);
await shot("fold-open.png");
await clickAt(SECOND);
await waitFor(`document.querySelectorAll('${ROWS}').length === 0`, 3000);

await emit({ t: "turnStarted", turn: "f1" }, CH);
await emit({ t: "text", item: "f-m", text: "한 번 더 확인하겠습니다." }, CH);
await emit({ t: "toolStarted", item: "f-1", name: "Bash", summary: "npm run check", input: { command: "npm run check" } }, CH);
await emit({ t: "toolFinished", item: "f-1", ok: true, output: "ok" }, CH);
await sleep(300);
check("F3 최근 도구는 끝나도 다음 도구까지 제 줄", (await lone()).at(-1), [false, "npm run check 실행"]);
await emit({ t: "toolStarted", item: "f-2", name: "Bash", summary: "cargo test", input: { command: "cargo test" } }, CH);
await waitFor(`!!document.querySelector('${L} [data-tool-running]')`, 3000);
await sleep(300);
check("F7 명령이 도는 동안", await typingLabel(), "작업하는 중");
check("F3 도는 동안 — 끝난 도구는 문장 · 도는 도구는 한 줄", [(await sentences()).at(-1), (await lone()).at(-1)], ["npm run check 실행", [true, "cargo test 실행 중"]]);
await shot("fold-running.png");

await ev(`(() => { const b = document.querySelector('${L} [data-viewer-body]'); b.style.maxWidth = '330px'; return 1; })()`);
await sleep(300);
check("F4 좁으면 다음 줄로 — 잘린 글 없음 · 칸을 넘지 않음", await evj(`(() => { const b = document.querySelector('${L} [data-viewer-body]'); const r = b.getBoundingClientRect(); const xs = [...b.querySelectorAll('[data-tool-fold]')];
  return JSON.stringify([xs.some((x) => x.getBoundingClientRect().height > 30), xs.every((x) => x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= r.right), b.scrollWidth <= b.clientWidth]); })()`), [true, true, true]);
await shot("fold-narrow.png");
await ev(`(() => { document.querySelector('${L} [data-viewer-body]').style.maxWidth = ''; return 1; })()`);

await ev(`(async () => (await ${SET}).setFoldTools(false))()`);
await sleep(400);
check("F5 묶기 끔 — 문장 없음 · 도구마다 한 줄", [(await sentences()).length, (await lone()).length], [0, 17]);
const LINE0 = `[...document.querySelectorAll('${L} [data-item="tool"] .tline')][0]`;
const offShape = () => evj(`(() => { const x = ${LINE0}; const li = x.closest('[data-item="tool"]'); const said = li.parentElement.querySelector('[data-item="assistant"] .md, [data-item="assistant"]');
  return JSON.stringify({ chev: !!x.querySelector('.chev'), open: x.getAttribute('aria-expanded'), body: !!li.querySelector('[data-tool-body]'), firstIsIcon: x.firstElementChild?.classList.contains('kic') ?? false }); })()`);
check("F5 펼침 꺾쇠 없음 · 맨 앞은 도구 아이콘", await offShape(), { chev: false, open: "false", body: false, firstIsIcon: true });
await ev(`(${LINE0}.click(), 1)`);
await sleep(250);
check("F5 줄을 누르면 내용이 열린다", await offShape(), { chev: false, open: "true", body: true, firstIsIcon: true });
await ev(`(${LINE0}.click(), 1)`);
await sleep(250);
await shot("fold-off.png");

// Codex 는 검색어 없이 시작을 알리고, 끝날 때 같은 줄에 검색어를 다시 싣는다(`side_chat/codex.rs` 의 `web_finished`)
await ev(`(async () => (await ${SET}).setFoldTools(true))()`);
await emit({ t: "toolFinished", item: "f-2", ok: true, output: "ok" }, CH);
await emit({ t: "toolStarted", item: "f-w", name: "webSearch", summary: "" }, CH);
await waitFor(`!!document.querySelector('${L} [data-tool-running]')`, 3000);
await sleep(200);
check("F6 검색어 없이 도는 동안", (await lone()).at(-1), [true, "웹 검색 중"]);
check("F7 웹 검색이 도는 동안", await typingLabel(), "찾아보는 중");
await emit({ t: "toolStarted", item: "f-w", name: "webSearch", summary: "svelte 5 snippet props" }, CH);
await emit({ t: "toolFinished", item: "f-w", ok: true, output: "Snippets\nhttps://svelte.dev/docs/svelte/snippet\nhttps://github.com/sveltejs/svelte\nhttps://www.svelte.dev/b\nhttps://stackoverflow.com/q/1" }, CH);
await sleep(300);
const WEB = "svelte 5 snippet props 검색 · svelte.dev, github.com 외 1개";
check("F6 끝나면 검색어 뒤에 결과 사이트", (await lone()).at(-1), [false, WEB]);
check("F7 도구가 끝난 뒤", await typingLabel(), "생각하는 중");
await emit({ t: "textDelta", item: "f-t", text: "찾은 문서에 따르면" }, CH);
await sleep(250);
check("F7 답 글이 흐르는 동안", await typingLabel(), "답을 쓰는 중");
await emit({ t: "compaction", phase: "started", trigger: "auto" }, CH);
await sleep(250);
check("F7 압축하는 동안", await typingLabel(), "대화 압축하는 중");
await shot("fold-web.png");
await ev(`(async () => (await ${SET}).setFoldTools(false))()`);
await sleep(400);
check("F6 묶기를 꺼도 같은 글", await ev(`[...document.querySelectorAll('${L} [data-item="tool"] .tline')].at(-1)?.textContent.replace(/\\s+/g, ' ').trim()`), WEB);

await emit({ t: "compaction", phase: "done", preTokens: 100, postTokens: 10 }, CH);
await ev(`(async () => (await ${SET}).setFoldTools(true))()`);
const CODEX_RUN = 'cd C:/w/fix-1217; codex exec -m gpt-6.3-astra -C "C:/w/fix-1217" -s workspace-write - < "C:/t/c.md" > "C:/t/r.log" 2>&1; echo "exit $?"';
await emit({ t: "toolStarted", item: "f-cx", name: "Bash", summary: CODEX_RUN, input: { command: CODEX_RUN, description: "관문 압축 · 부팅 동시 실행 구현", run_in_background: true } }, CH);
await waitFor(`[...document.querySelectorAll('${L} [data-item="tool"] .tline')].some((x) => x.textContent.includes('관문 압축'))`, 3000);
await sleep(200);
const cxLine = () => evj(`(() => { const xs = [...document.querySelectorAll('${L} [data-item="tool"] .tline')]; const x = xs.find((y) => y.textContent.includes('관문 압축')); const sub = xs.find((y) => y.textContent.includes('메뉴 줄 짓는'));
  return JSON.stringify({ text: x.textContent.replace(/\\s+/g, ' ').trim(), logo: !!x.querySelector('.kic svg.logo'), otherLogo: x.querySelector('.kic')?.innerHTML !== sub?.querySelector('.kic')?.innerHTML,
    model: x.querySelector('[data-tool-task-model]')?.textContent ?? null, folded: !!x.closest('[data-tool-fold-rows]') }); })()`);
check("F8 도는 동안 — 설명 · 모델 칩 · Codex 로고(Claude 하위 에이전트와 다른 로고)", await cxLine(), { text: "GPT-6.3-Astra 관문 압축 · 부팅 동시 실행 구현", logo: true, otherLogo: true, model: "GPT-6.3-Astra", folded: false });
check("F8 아래 줄", await typingLabel(), "하위 에이전트 기다리는 중");
await shot("fold-cli-agent.png");
// 뒤로 돌린 명령은 도구가 바로 끝난다 — 줄의 도는 표시는 그 셸 작업을 따른다(기존 하위 에이전트 줄과 같은 길)
await emit({ t: "task", task: { id: "s-cx", item: "f-cx", kind: "shell", background: true, status: "running", description: "관문 압축 · 부팅 동시 실행 구현", command: CODEX_RUN, activity: null, tools: null, ms: null, startedAt: Date.now() - 5_000 } }, CH);
await emit({ t: "toolFinished", item: "f-cx", ok: true, output: "Command running in background" }, CH);
await sleep(300);
check("F8 뒤로 돌린 동안 도는 표시가 남는다", await ev(`!![...document.querySelectorAll('${L} [data-item="tool"] .tline')].find((y) => y.textContent.includes('관문 압축'))?.querySelector('[data-tool-running]')`), true);
await emit({ t: "toolStarted", item: "f-z", name: "Bash", summary: "npm test", input: { command: "npm test" } }, CH);
await emit({ t: "toolFinished", item: "f-z", ok: true, output: "ok" }, CH);
await sleep(300);
check("F8 끝나도 묶이지 않고 제 줄", (await cxLine()).folded, false);
await emit({ t: "textDelta", item: "f-t2", text: "화면을 보겠습니다." }, CH);
await emit({ t: "toolStarted", item: "f-pg", name: "mcp__aynx-sessions-dev__read_browser_page", summary: "", input: { page: "ab12" } }, CH);
await waitFor(`[...document.querySelectorAll('${L} [data-item="tool"] .tline')].at(-1)?.textContent.includes('페이지 확인')`, 3000);
check("F9 페이지를 읽는 동안", (await lone()).at(-1), [true, "페이지 확인"]);
await emit({ t: "toolFinished", item: "f-pg", ok: true, output: JSON.stringify({ page: "ab12", url: "http://localhost:5173/orders?x=1", title: "주문" }) }, CH);
await emit({ t: "textDelta", item: "f-t3", text: "주문 화면입니다." }, CH);
await waitFor(`[...document.querySelectorAll('${L} [data-tool-fold]')].at(-1)?.textContent.includes('페이지 확인')`, 3000);
await sleep(250);
check("F9 끝난 문장 — 호스트와 경로", (await sentences()).at(-1), "페이지 확인 · localhost:5173/orders");
check("F9 문장은 한 줄 — 첫 문장과 같은 높이", await ev(`(() => { const b = [...document.querySelectorAll('${L} [data-tool-fold]')]; return Math.round(b.at(-1).offsetHeight - b[0].offsetHeight); })()`), 0);
for (const [name, label] of [["act_browser_page", "페이지 조작"], ["open_browser_page", "페이지 열기"]]) {
  await emit({ t: "toolStarted", item: name, name: "mcp__aynx-sessions-dev__" + name, summary: "", input: {} }, CH);
  await emit({ t: "toolFinished", item: name, ok: true, output: JSON.stringify({ page: "ab12", url: "https://example.org/orders" }) }, CH);
  await emit({ t: "textDelta", item: "after-" + name, text: "주문을 확인했습니다." }, CH);
  await waitFor(`[...document.querySelectorAll('${L} [data-tool-fold]')].at(-1)?.textContent.includes('${label}')`, 3000);
  check("F9 " + label, (await sentences()).at(-1), label + " · example.org/orders");
}
await shot("fold-page.png");
check("콘솔 오류 · 예외 0", errors, []);
done();
