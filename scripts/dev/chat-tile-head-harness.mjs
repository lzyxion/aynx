// 헤드리스 검증 — **채팅 모양 AI 타일 · 머리줄 칩**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// J(머리줄 칩 — 터미널 타일과 같은 칩): 폴더 · 브랜치(새 타일 · 자원 없음) · CLI 가 뜨면 자원(표본의 채팅 id) · 대화 제목이 이름 자리 → 칩 · 턴 끝 브랜치 다시 읽기 ·
// 좁으면 제목 먼저(20em → 8em) → 칩 접힘 → 제목 · 누르기(파일 타일 · 브랜치 타일) · 설정에서 끔 · 터미널 타일과 나란히 · 원격 창.
//
//   node scripts/dev/run-harness.mjs chat-tile-head-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, clickAt, DOCK_AI, dockOpenAs, check, importApp, W, SET, DOCKM, CONV, CHAT, bootPage, callsOf,
  callCount, emit, L, pushMirror, MIRROR_PANE, openCT, CMODE, CLAUDE_CMDS, setLabel, done
} from "./chat-tile-kit.mjs";

// ═══ J. 머리줄 칩 — 터미널 타일과 같은 폴더 · 브랜치 · 자원 칩(새 모양 없음) ═══════════════════════════════════════
setLabel("main");
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const MB = 1024 * 1024;
const PROJ = importApp("app/project-list.svelte.ts");
/** 머리줄 — 칩 셋(글자 · 이름표 · 접힌 꼴) · "+N" · 이름 → 칩 → 제목의 차례 · 해당 없는 칩 */
const chipHead = (paneId) =>
  evj(`(() => { const h = document.querySelector('.pane-box[data-pane="${paneId}"] > [data-pane-head]'); if (!h) return 'null';
    const R = (e) => (e && e.getClientRects().length ? e.getBoundingClientRect() : null);
    const one = (sel) => { const e = h.querySelector(sel); const r = R(e); if (!e || !r || getComputedStyle(e).display === 'none') return null;
      return { text: (e.querySelector('.hchip-t')?.textContent ?? '').replace(/\\s+/g, ''), aria: e.getAttribute('aria-label'), fit: e.dataset.fit ?? null, left: r.left }; };
    const n = h.querySelector('.pane-name'), N = R(n), old = h.querySelector('[data-chat-tile-title], .conv-title');
    const fs = n ? parseFloat(getComputedStyle(n).fontSize) || 13 : 13;
    const folder = one('[data-folder-chip]'), branch = one('[data-branch-chip]'), res = one('[data-resource-chip]');
    const m = h.querySelector('[data-chip-more]:not(.idle)');
    const order = [['name', N?.left], ['folder', folder?.left], ['branch', branch?.left], ['resource', res?.left], ['oldTitle', old ? R(old)?.left : null]]
      .filter(([, x]) => typeof x === 'number').sort((a, b) => a[1] - b[1]).map(([k]) => k);
    const firstChip = [folder, branch, res].filter(Boolean).sort((a, b) => a.left - b.left)[0] ?? null;
    return JSON.stringify({ folder, branch, res, more: m && getComputedStyle(m).display !== 'none' ? m.textContent.trim() : null, order,
      name: n ? [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim() : null, lent: !!n && n.classList.contains('lent'),
      chipGap: firstChip && N ? Math.round(firstChip.left - N.right) : null, nameEm: N ? Math.round((N.width / fs) * 10) / 10 : null,
      nameW: N ? Math.round(N.width) : null, nameCut: !!n && n.scrollWidth > n.clientWidth,
      stray: !!h.querySelector('[data-ai-menu-btn], [data-ai-read-chip], [data-ai-chip-disabled], [data-tmux-menu-btn], [data-forward-chip], [data-jump-chip]') }); })()`);
const panesNow = () => evj(`(async () => { const t = await ${W}; const out = []; for (const tab of t.residentWindowTabs()) { const stack = [tab.root]; while (stack.length) { const x = stack.pop();
  if (x.type === 'leaf') out.push({ tab: tab.id, id: x.pane.id, kind: x.pane.kind ?? null, path: x.pane.path ?? null, project: x.pane.branchGraph?.projectId ?? null, stream: x.pane.historyStreamId ?? null }); else stack.push(x.a, x.b); } } return JSON.stringify(out); })()`);

await ev(`(window.__gitHead = { kind: 'branch', name: 'feat-head-chips' }, 1)`);
const js = await openCT("claude", { cli: "claude", permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
const JC = js.chat.chatId, JP = js.id, JCWD = js.chat.cwd;
// 표본에 이 채팅 id 가 있어도 CLI 가 뜨기 전에는 자원 칩이 없다
await ev(`(window.__resTiles = { ${JSON.stringify(JC)}: { cpu: 12.5, mem: ${300 * MB} } }, 1)`);
await waitFor(`!!document.querySelector('[data-branch-chip="${JP}"]')`, 5000);
await sleep(2500);
let jh = await chipHead(JP);
check("J1 새 타일 — 폴더 칩(타일 폴더 이름 · 이름표 = 경로) · 브랜치 칩 · 자원 칩 없음 · 해당 없는 칩 없음",
  [jh?.folder?.text, jh?.folder?.aria, jh?.branch?.text, jh?.branch?.aria, jh?.res, jh?.stray],
  ["proj", `폴더 열기 · ${JCWD}`, "feat-head-chips", "브랜치 타일 열기 · feat-head-chips", null, false]);
check("J1 git_head{path = 타일 폴더}", (await callsOf("git_head")).some((a) => a.path === JCWD), true);
check("J1 차례 — 이름 → 폴더 → 브랜치 · 제목 전이라 이름 = CLI 이름", [jh?.order, jh?.name, jh?.lent], [["name", "folder", "branch"], "Claude Code", false]);
await shot("j1-before-cli.png");

// J2 CLI 가 뜨면 자원 칩(그 채팅 id 의 표본) · 이름 → 칩 → 제목
await emit({ t: "ready", cli: "claude", version: "2.1.300", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: CONV }, JC);
await emit({ t: "turnStarted", turn: "j1" }, JC);
await waitFor(`!!document.querySelector('[data-resource-chip="${JP}"]')`, 6000);
const J_TITLE = "머리줄 칩 — 폴더 · 브랜치 · 자원을 터미널 타일과 같게 넣는 대화";
await ev(`(window.__convOthers = [{ agent: 'claude', id: '${CONV}', cwd: ${JSON.stringify(JCWD)}, branch: null, title: ${JSON.stringify(J_TITLE)}, titleSource: 'ai', startedAt: Date.now() - 60000,
  updatedAt: Date.now(), model: null, forkedFrom: null, cwdExists: true }], 1)`);
await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).loadConversations())()`);
await waitFor(`!!document.querySelector('.pane-box[data-pane="${JP}"] > [data-pane-head] .pane-name.lent')`, 4000);
await sleep(500);
jh = await chipHead(JP);
check("J2 CLI 가 뜬 뒤 — 자원 칩(CPU · 메모리) · 이름표", [jh?.res?.text, jh?.res?.aria], ["13%·300MB", "이 타일(CLI 와 그 아래) CPU 13% · 메모리 300MB"]);
check("J2 넓은 타일 — 이름 자리 = 대화 제목 → 폴더 → 브랜치 → 자원(칩 뒤 제목 없음) · 칩은 모두 펴짐 · +N 없음",
  [jh?.name, jh?.order, [jh?.folder?.fit, jh?.branch?.fit, jh?.res?.fit], jh?.more], [J_TITLE, ["name", "folder", "branch", "resource"], ["full", "full", "full"], null]);
check("J2 긴 제목 — 상한 20em 에서 말줄임 · 칩이 제목 바로 뒤(이름 여백 + 간격 ≤ 12px)",
  [jh?.nameCut, Math.abs((jh?.nameEm ?? 0) - 20) <= 0.2, (jh?.chipGap ?? 99) <= 12], [true, true, true]);
console.log("J2 넓은 타일", JSON.stringify({ nameW: jh?.nameW, nameEm: jh?.nameEm, chipGap: jh?.chipGap }));
check("J2 탭 제목은 CLI 이름 그대로", await ev(`(async () => { const w = await ${W}; const ti = await ${importApp("app/titles.svelte.ts")}; const s = ti.displayTabTitle(w.activeTab()); return s.includes('Claude Code') && !s.includes('머리줄 칩'); })()`), true);
await shot("j2-wide-chips-title.png");

// J3 턴이 끝나면 브랜치를 다시 읽는다
await ev(`(window.__gitHead = { kind: 'branch', name: 'feat-after-turn' }, 1)`);
let j0 = await callCount();
await emit({ t: "turnEnded", turn: "j1", outcome: "ok", message: null }, JC);
check("J3 턴 끝(running → ready) — git_head 다시 · 브랜치 칩 새 이름",
  [await waitFor(`document.querySelector('[data-branch-chip="${JP}"] .hchip-t')?.textContent.trim() === 'feat-after-turn'`, 4000), (await callsOf("git_head", j0)).some((a) => a.path === JCWD)], [true, true]);

// J4 표본에 그 열쇠가 없으면 자원 칩이 걷힌다(CLI 가 끝남)
await ev(`(window.__resTiles = {}, 1)`);
check("J4 표본에 채팅 id 없음 → 자원 칩 없음", await waitFor(`!document.querySelector('[data-resource-chip="${JP}"]')`, 6000), true);
await ev(`(window.__resTiles = { ${JSON.stringify(JC)}: { cpu: 12.5, mem: ${300 * MB} } }, 1)`);
await waitFor(`!!document.querySelector('[data-resource-chip="${JP}"]')`, 6000);

// J5 좁아지는 차례 — ① 제목이 상한(20em)에서 하한(8em)까지 → ② 칩이 접힌다(글자 → 그림 → +N) → ③ 제목이 더 준다
const chipFits = (x) => [x?.folder?.fit ?? "hidden", x?.branch?.fit ?? "hidden", x?.res?.fit ?? "hidden"];
const sweep = [];
for (const w of [900, 760, 700, 640, 600, 560, 520, 480, 440, 400, 360, 330, 300, 270]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: 760, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const x = await chipHead(JP);
  sweep.push({ w, em: x?.nameEm, fits: chipFits(x).join(","), more: x?.more, cut: x?.nameCut });
  if (w === 640) await shot("j5-medium-title-first.png");
  if (w === 330) await shot("j5-narrow-folded.png");
}
console.log("J5 폭별", JSON.stringify(sweep));
const allFull = (s) => s.fits === "full,full,full";
const allHidden = (s) => s.fits === "hidden,hidden,hidden";
check("J5 ① 칩이 다 펴진 동안에는 제목만 준다 — 상한 20em 에서 하한 8em 사이로 줄어드는 폭이 있다",
  sweep.some((s) => allFull(s) && s.em < 19.5 && s.em >= 7.8), true);
check("J5 ② 칩이 접히기 시작할 때 제목은 하한(8em) 이상 — 칩이 다 숨기 전에는 제목이 8em 아래로 가지 않는다",
  sweep.filter((s) => !allFull(s) && !allHidden(s)).every((s) => s.em >= 7.8), true);
check("J5 ③ 제목이 8em 아래로 가는 폭은 칩이 다 접힌(+N) 뒤뿐", sweep.filter((s) => s.em < 7.8).every((s) => allHidden(s) && s.more !== null), true);
check("J5 좁은 끝(330 이하) — 칩이 접힘 · 제목 말줄임", sweep.filter((s) => s.w <= 330).every((s) => !allFull(s) && s.cut), true);
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await sleep(700);

// J6 칩 누르기 — 폴더 → 그 폴더의 파일 타일 · 브랜치 → 브랜치 타일(그 폴더의 프로젝트)
errors.length = 0;
await clickAt(`document.querySelector('[data-folder-chip="${JP}"]')`);
await sleep(800);
let jp = await panesNow();
check("J6 폴더 칩 → 파일 타일(경로 = 타일 폴더)", jp.filter((p) => p.kind === "localfs").map((p) => p.path), [JCWD]);
await ev(`(async () => { (await ${PROJ}).putProjectLocal({ id: 'JP1', name: 'proj', host: null, path: ${JSON.stringify(JCWD)}, shell: null, command: 'claude', tmux: false }); return 1; })()`);
await sleep(300);
await clickAt(`document.querySelector('[data-branch-chip="${JP}"]')`);
await sleep(800);
jp = await panesNow();
check("J6 브랜치 칩 → 브랜치 타일(그 프로젝트)", jp.filter((p) => p.kind === "branches").map((p) => p.project), ["JP1"]);
check("J6 콘솔 오류 0", errors.slice(), []);
for (const p of jp.filter((x) => x.kind === "localfs" || x.kind === "branches")) await ev(`(async () => (await ${W}).closePaneIn(${JSON.stringify(p.tab)}, ${JSON.stringify(p.id)}))()`);
await sleep(600);

// J7 설정에서 끈 칩은 안 나온다
for (const id of ["folder", "branch", "resource"]) await ev(`(async () => (await ${SET}).setHeaderChipShown('${id}', false))()`);
await sleep(500);
jh = await chipHead(JP);
check("J7 설정에서 폴더 · 브랜치 · 자원을 끔 → 칩 없음", [jh?.folder, jh?.branch, jh?.res], [null, null, null]);
await ev(`(async () => (await ${SET}).resetHeaderChips())()`);
await waitFor(`!!document.querySelector('[data-resource-chip="${JP}"]')`, 6000);

// J8 같은 화면 — 터미널 타일과 채팅 타일의 머리줄
await ev(`(async () => (await ${DOCKM}).openDock('alerts'))()`);
await waitFor(`!!document.querySelector('${DOCK_AI("claude")}')`, 6000);
await sleep(300);
await dockOpenAs("claude", "terminal");
await waitFor(`!!document.querySelector('.pane-box .xterm')`, 8000);
await sleep(1500);
jp = await panesNow();
const term = jp.find((p) => p.kind === "local");if (term?.stream) await ev(`(window.__resTiles = { ${JSON.stringify(JC)}: { cpu: 12.5, mem: ${300 * MB} }, ${JSON.stringify(term.stream)}: { cpu: 4, mem: ${180 * MB} } }, 1)`);
await waitFor(`!!document.querySelector('[data-resource-chip="${term?.id}"]')`, 6000);
await sleep(600);
const th = term ? await chipHead(term.id) : null;
jh = await chipHead(JP);
check("J8 터미널 타일 · 채팅 타일 — 같은 칩 셋(폴더 · 브랜치 · 자원)",
  [[th?.folder?.text, th?.branch?.text, !!th?.res], [jh?.folder?.text, jh?.branch?.text, !!jh?.res]], [["proj", "feat-after-turn", true], ["proj", "feat-after-turn", true]]);
await shot("j8-terminal-and-chat.png");
check("J 예외 0", errors.slice(), []);

// J9 원격 창 — 로컬 터미널 타일과 같은 규칙(칩이 선다 · 명세는 읽기만)
setLabel("remote-h-1");
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await ev(`(window.__gitHead = { kind: 'branch', name: 'feat-head-chips' }, window.__resTiles = { ${JSON.stringify(CHAT)}: { cpu: 3, mem: ${120 * MB} } }, window.__ctSnap = { cli: 'claude', status: 'ready', cliMode: ${JSON.stringify(CMODE)} }, 1)`);
await pushMirror({ ...MIRROR_PANE, chat: { ...MIRROR_PANE.chat, cli: "claude" } });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
const RP = await ev(`document.querySelector('${L}')?.closest('[data-pane]')?.dataset.pane ?? ''`);
await waitFor(`!!document.querySelector('[data-resource-chip="${RP}"]')`, 6000);
jh = await chipHead(RP);
check("J9 원격 창 — 폴더 · 브랜치 · 자원 칩", [jh?.folder?.text, jh?.branch?.text, jh?.res?.text, jh?.stray], ["proj", "feat-head-chips", "3%·120MB", false]);
const R_TITLE = "원격 창에서 본 대화";
await ev(`(window.__convOthers = [{ agent: 'claude', id: '${CONV}', cwd: 'C:/src/proj', branch: null, title: ${JSON.stringify(R_TITLE)}, titleSource: 'ai', startedAt: Date.now() - 60000,
  updatedAt: Date.now(), model: null, forkedFrom: null, cwdExists: true }], 1)`);
await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).loadConversations())()`);
await emit({ t: "ready", cli: "claude", version: "2.1.300", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: CONV }, CHAT);
// 턴이 선 대화만 기록 대화가 된다(`historyConv`)
await emit({ t: "turnStarted", turn: "j9" }, CHAT);
await emit({ t: "turnEnded", turn: "j9", outcome: "ok", message: null }, CHAT);
await waitFor(`!!document.querySelector('.pane-box[data-pane="${RP}"] > [data-pane-head] .pane-name.lent')`, 4000);
jh = await chipHead(RP);
check("J9 원격 창 — 대화 제목이 이름 자리에 · 칩은 그 뒤", [jh?.name, jh?.order], [R_TITLE, ["name", "folder", "branch", "resource"]]);
await ev(`(window.__convOthers = null, 1)`);
await shot("j9-remote-chips.png");
await ev(`(window.__ctSnap = null, 1)`);
check("J9 원격 창 예외 0", errors.slice(), []);

done();
