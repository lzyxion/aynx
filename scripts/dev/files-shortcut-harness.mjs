// 헤드리스 검증 — **파일 열기 단축키 하나**(`Ctrl+Shift+L` · `open-localfs` → `app/panes.svelte.ts` 의 `openFilesHere`).
// 포커스한 타일이 폴더를 가지면(로컬 채팅 타일 · 터미널) 그 폴더로, 아니면(파일 타일 · 빈 탭) 로컬 파일로 연다.
// 옛 `Ctrl+Shift+O`(`open-sftp`)는 이제 아무것도 열지 않는다. 스텁 · 도우미는 `chat-tile-kit.mjs`.
//
//   node scripts/dev/run-harness.mjs files-shortcut-harness.mjs <outdir> --size 1280x860
import { bootPage, check, CMODE, done, errors, ev, evj, openCT, send, sleep, W } from "./chat-tile-kit.mjs";

/** 지금 창의 파일 타일들 — 여는 순서대로(타일 id 는 늘어난다) */
const filesTiles = () =>
  evj(`(async () => { const t = await ${W}; const out = []; for (const tab of t.residentWindowTabs()) { const stack = [tab.root]; while (stack.length) { const x = stack.pop(); if (x.type === 'leaf') { if (x.pane.kind === 'localfs' || x.pane.kind === 'sftp') out.push({ id: x.pane.id, kind: x.pane.kind, path: x.pane.path ?? null }); } else stack.push(x.a, x.b); } } return JSON.stringify(out); })()`);
const focusedKind = () => ev(`(async () => { const t = await ${W}; const tab = t.activeTab(); if (!tab) return null; const s = [tab.root]; while (s.length) { const x = s.pop(); if (x.type === 'leaf') { if (x.pane.id === t.paneOf(tab)) return x.pane.kind; } else s.push(x.a, x.b); } return null; })()`);
const VK = { KeyL: 76, KeyO: 79 };
const ctrlShift = async (code) => {
  const base = { code, key: code.slice(3), modifiers: 2 | 8, windowsVirtualKeyCode: VK[code], nativeVirtualKeyCode: VK[code] };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(700);
};

await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;

// ① 로컬 채팅 타일에 포커스 → 그 타일의 폴더
const s = await openCT("claude", { status: "ready", cliMode: CMODE });
check("① 채팅 타일이 포커스", await focusedKind(), "chat");
await ctrlShift("KeyL");
let files = await filesTiles();
check("① Ctrl+Shift+L → 채팅 타일의 폴더로 파일 타일", files.map((f) => [f.kind, f.path]), [["localfs", s.chat.cwd]]);

// ② 파일 타일에 포커스(폴더를 가진 타일이 아님) → 로컬 파일(정해진 자리 없음 = 홈)
check("② 새 파일 타일이 포커스", await focusedKind(), "localfs");
await ctrlShift("KeyL");
files = await filesTiles();
check("② Ctrl+Shift+L → 로컬 파일 하나 더 (경로 없음 = 홈)", files.length === 2 && files.filter((f) => f.path === null).length, 1);

// ③ 옛 Ctrl+Shift+O 는 묶이지 않았다
await ctrlShift("KeyO");
check("③ Ctrl+Shift+O → 아무것도 안 연다", (await filesTiles()).length, 2);

// ④ 빈 탭(타일 없음) → 로컬 파일
await ev(`(async () => { const t = await ${W}; t.openTab(t.newTab()); return 1; })()`);
await sleep(500);
const before = (await filesTiles()).length;
await ctrlShift("KeyL");
check("④ 빈 탭에서 Ctrl+Shift+L → 로컬 파일", [(await filesTiles()).length - before, await focusedKind()], [1, "localfs"]);

check("⑤ 콘솔 오류 0", errors, []);
done();
