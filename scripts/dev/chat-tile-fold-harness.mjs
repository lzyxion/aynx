// 헤드리스 검증 — **채팅 모양 AI 타일 · 도구 묶음 문장**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// F1 run 마다 문장 한 줄(이름 둘까지 · 외 N개 · 실패 수) · 글이 끼면 새 문장 · 하위 에이전트는 제 줄 · 서버 이름
// F2 문장 → 부른 차례의 도구 목록 → 내용(역할 단계 없음) · F3 도는 동안 = 문장 + 도는 도구 한 줄 · F4 좁은 폭에서 자르지 않음
// F5 묶기를 끄면 도구마다 한 줄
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
await shot("fold-off.png");
check("콘솔 오류 · 예외 0", errors, []);
done();
