// 헤드리스 검증 — **채팅 모양 AI 타일 · 원격 창 · 폰**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// ⑪ 원격 창(remote-h-1) 렌더 · 명세 안 씀 ⑫ 폰 폭 400 · 키 띠 숨김 · 예외 0.
// ⑮ Codex 명령 카드 = 명령 전체 · 폴더 · 이유(따로) ⑯ Codex 꼴 턴 끝 — 흘러나온 글 · 명령 줄 · 거절됨이 남는다 ⑰ Codex MCP 카드 = 서버 · 도구 · 인자 ⑱ 폰 폭 카드 넘침 없음.
// ㉚ Codex 기록의 명령 줄 이름 = 실시간 줄(command) ㊸ 원격 창 칩(명세 안 씀) ㊹ 폰 폭 · H5 원격 창 H6 폰(머리줄 없음)도 입력 칸의 [중지] ·
// K · CK · F 의 원격 창 · 폰 몫(폰에는 카드 번호 없음).
// SEEN 턴이 끝난 뒤 붙은 원격 창(넓은 창 = 그 뒤 입력 · 폰 = 곧바로)이 chat_tile_seen 을 스냅숏 세대 · 번호로 한 번 · 돌고 있는 스냅숏이면 보내지 않음.
//
//   node scripts/dev/run-harness.mjs chat-tile-remote-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, key, clickAt, check, CONV, CHAT, bootPage, callsOf, callCount, emit, chatSpec, L, STOP,
  composerShape, CT_HEAD, headShape, permCard, actionsSeen, CODEX_PERMS, COLLAB, COLLAB_CMD, modeChip, openModeMenu, keysOf, cardButtons,
  SESSION_LABEL, menuIn, ctrlKey, hintsOf, ctrlDown, ctrlUp, badgesOf, PATCH, PATCH_CMD, pushMirror, MIRROR_PANE, setLabel, setSubGen, done, W
} from "./chat-tile-kit.mjs";
let spec, hs, c0, pc;

// ═══ B. 원격 창 — 거울로 선 채팅 잎 · 명세를 쓰지 않는다 ═══════════════════════════════════
setLabel("remote-h-1");
setSubGen(1);
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await pushMirror(MIRROR_PANE);
check("⑪ 원격 창 — 거울의 채팅 잎이 선다 · subscribe(open 없음)", [await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000),
  await waitFor(`window.__calls.some(([c]) => c === 'chat_tile_subscribe')`, 4000), (await callsOf("chat_tile_open")).length], [true, true, 0]);
await emit({ t: "ready", cli: "codex", version: "0.80.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: CONV }, CHAT);
await emit({ t: "turnStarted", turn: "r1" }, CHAT);
await emit({ t: "userAccepted", clientId: "c-remote", text: "메인 PC 에서 보낸 말" }, CHAT);
await emit({ t: "permission", requestId: "q1", kind: "command", title: "npm test", detail: "npm test", toolName: "commandExecution" }, CHAT);
await sleep(500);
spec = await chatSpec();
check("⑪ 원격 — 다른 창이 보낸 사람 말풍선 · Codex 명령 카드 · 명세에 conv 안 씀",
  [await ev(`document.querySelector('${L}').textContent.includes('메인 PC 에서 보낸 말')`), await ev(`document.querySelector('${L} [data-chat-tile-perm="q1"]')?.dataset.chatTilePermKind ?? null`), "conv" in (spec?.chat ?? {})],
  [true, "command", false]);
hs = await headShape();
check("H5 원격 창 — 카드가 떠 있어도 머리줄 [중지] 없음 · 입력 칸이 보이고 보내기 자리가 [중지] · 안내 줄 · 띠 없음",
  [hs?.stop, await composerShape(), await ev(`!document.querySelector('${L} [data-chat-tile-held], [data-chat-tile-bar]')`)],
  [false, { shown: true, value: "", readonly: false, send: false, stop: true }, true]);
await shot("chat-tile-remote.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-deny]')`);
await sleep(300);
check("⑪ 원격 [거절] = decide{deny}", (await callsOf("chat_tile_decide", c0)).map((a) => a.decision), ["deny"]);
await emit({ t: "permissionResolved", requestId: "q1", decision: "deny", by: "human" }, CHAT);
await emit({ t: "turnEnded", turn: "r1", outcome: "ok", message: null }, CHAT);
await sleep(600);

// ⑮ Codex 명령 카드 — 실제 명령 전체(줄바꿈 · 잘림 없음) · 폴더 · 에이전트의 이유는 따로
const CMD = "Set-Content -LiteralPath 'note-codex.txt' -Value 'hello' -Encoding ascii -ErrorAction Stop\n[System.IO.File]::ReadAllText((Resolve-Path 'note-codex.txt').Path) -ceq \"hello`r`n\"";
const REASON = "현재 폴더가 읽기 전용으로 설정되어 있습니다. 요청하신 note-codex.txt 파일 쓰기를 허용하시겠어요?";
const PARTIAL = "쓰기 권한이 거절되어 다른 방법을 찾아보겠습니다. 먼저 폴더 권한을";
await emit({ t: "turnStarted", turn: "r2" }, CHAT);
await emit({ t: "userAccepted", clientId: "c-r2", text: "note-codex.txt 를 만들어 줘" }, CHAT);
await emit({ t: "toolStarted", item: "cmd1", name: "command", summary: "Set-Content -LiteralPath 'note-codex.txt' -Value 'hello' -Encoding ascii -ErrorAction Stop [System.IO.File]::Rea…", input: null }, CHAT);
await emit({ t: "permission", requestId: "q2", kind: "command", title: "Set-Content -LiteralPath 'note-codex.txt' -Val…", detail: `${REASON}\nC:\\repo`, toolName: "commandExecution",
  input: { command: CMD, cwd: "C:\\repo", reason: REASON } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="q2"]')`, 3000);
await sleep(300);
pc = await permCard("q2");
check("⑮ Codex 명령 카드 — 명령 전체 · 폴더 · 이유(따로) · 서버 글 칸 없음 · 단추 둘 · 타일 안 · 줄바꿈",
  [pc.kind, pc.command, pc.cwd, pc.reason, pc.text, pc.buttons, pc.inside, pc.wrap],
  ["command", CMD, "폴더C:\\repo", `에이전트가 밝힌 이유${REASON}`, null, ["허용", "거절"], true, true]);
await shot("chat-tile-codex-command.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="q2"] [data-chat-tile-deny]')`);
await sleep(300);
check("⑮ [거절] = decide{deny}", (await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision]), [["q2", "deny"]]);
await emit({ t: "permissionResolved", requestId: "q2", decision: "deny", by: "human" }, CHAT);
await emit({ t: "toolFinished", item: "cmd1", ok: false, output: null }, CHAT);
await emit({ t: "textDelta", item: "m2", text: PARTIAL }, CHAT);
await sleep(300);
const liveCmdRow = await ev(`[...document.querySelectorAll('${L} [data-item="tool"] [data-tool]')].map((b) => b.dataset.tool).find((n) => n === 'command') ?? null`);
await shot("chat-tile-codex-before-end.png");

// ⑯ Codex 꼴 턴 끝([중지]) — 롤아웃에는 부분 답이 없고 도구는 코드 모드 기록에서 읽은 명령 줄 · 거절 표지
// 기록 줄은 Rust 기록 읽기의 꼴 그대로 — `exec_command` 는 실시간 줄처럼 `command` · 줄을 이은 명령(120자)
const REC_SUM = (() => { const j = CMD.trim().split(/\s+/).join(" "); return [...j].length > 120 ? [...j].slice(0, 120).join("").trimEnd() + "…" : j; })();
await ev(`(window.__transcript = { items: [
  { role: 'user', text: '메인 PC 에서 보낸 말', truncated: false, images: 0, tool: null, at: Date.now() - 9000 },
  { role: 'user', text: 'note-codex.txt 를 만들어 줘', truncated: false, images: 0, tool: null, at: Date.now() - 5000 },
  { role: 'tool', text: null, truncated: false, images: 0, at: Date.now() - 4000, tool: { name: 'command', summary: ${JSON.stringify(REC_SUM)},
    input: ${JSON.stringify(JSON.stringify({ cmd: CMD, workdir: "C:\\repo" }, null, 2))}, inputTruncated: false, output: 'Script error: rejected by user', outputTruncated: false, error: true, denied: true } },
  { role: 'interrupted', text: null, truncated: false, images: 0, tool: null, at: Date.now() - 3000 },
], cursor: null }, 1)`);
await emit({ t: "turnEnded", turn: "r2", outcome: "interrupted", message: null }, CHAT);
await sleep(1500);
const endState = await evj(`(() => { const r = document.querySelector('${L}'); const tool = [...r.querySelectorAll('[data-item="tool"]')].find((x) => x.textContent.includes('Set-Content'));
  return JSON.stringify({ partial: r.textContent.includes(${JSON.stringify(PARTIAL)}), tool: !!tool, denied: !!tool?.querySelector('[data-tool-denied]'), raw: r.textContent.includes('tools.exec_command'),
    interrupted: !!r.querySelector('[data-item="interrupted"]') || r.textContent.includes('중단'), card: !!r.querySelector('[data-chat-tile-perm="q2"]'),
    name: tool?.querySelector('[data-tool]')?.dataset.tool ?? null, second: tool?.querySelector('.tsum')?.textContent.includes('[System.IO.File]') ?? false }); })()`);
check("⑯ 턴 끝 — 흘러나온 글 그대로 · 명령 줄(코드 조각 아님) · 거절됨 · 중단 표식",
  [endState.partial, endState.tool, endState.denied, endState.raw, endState.interrupted], [true, true, true, false, true]);
check("㉚ Codex 명령 줄 — 실시간 · 기록 모두 이름 command · 기록 줄도 둘째 줄까지", [liveCmdRow, endState.name, endState.second], ["command", "command", true]);
await shot("chat-tile-codex-turn-end.png");

// ⑰ Codex MCP 카드 — CLI 의 영어 물음 글 대신 서버 · 도구 · 인자
await emit({ t: "turnStarted", turn: "r3" }, CHAT);
await emit({ t: "permission", requestId: "q3", kind: "mcpTool", title: "aynx-sessions-dev · list_sessions", detail: 'Allow the aynx-sessions-dev MCP server to run tool "list_sessions"?',
  toolName: "mcp__aynx-sessions-dev__list_sessions", input: { server: "aynx-sessions-dev", tool: "list_sessions", arguments: { scope: "all", limit: 5 } } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="q3"]')`, 3000);
await sleep(300);
pc = await permCard("q3");
check("⑰ Codex MCP 카드 — 서버 · 도구 · 인자 · 영어 물음 글 없음 · 타일 안",
  [pc.kind, pc.server, pc.tool, pc.args?.includes('"limit": 5'), await ev(`document.querySelector('${L} [data-chat-tile-perm="q3"]').textContent.includes('Allow the')`), pc.inside],
  ["mcp", "서버aynx-sessions-dev", "도구list_sessions", true, false, true]);
await shot("chat-tile-codex-mcp.png");
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="q3"] [data-chat-tile-allow]')`);
await emit({ t: "permissionResolved", requestId: "q3", decision: "allow", by: "human" }, CHAT);
await emit({ t: "turnEnded", turn: "r3", outcome: "ok", message: null }, CHAT);
await sleep(500);

// ㊸ E11 원격 창 — 칩이 돈다 · 명세에 permMode 를 쓰지 않는다
await emit({ t: "cliMode", mode: "readOnly", choices: CODEX_PERMS }, CHAT);
await sleep(300);
check("㊸ E11 원격 — 칩 Read Only", (await modeChip()).text, "Read Only");
await openModeMenu();
c0 = await callCount();
await clickAt(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-collab="plan"]')`);
await sleep(300);
check("㊸ E11 원격 — [Plan] = set_collab_mode{chat, epoch, mode:plan} · 권한 보내기 없음", [(await callsOf(COLLAB_CMD, c0)).map((a) => [keysOf(a), a.chat === CHAT, a.mode]), (await callsOf("chat_tile_set_perm_mode", c0)).length],
  [[[["chat", "epoch", "mode"], true, "plan"]], 0]);
await clickAt(`document.querySelector('[data-chat-tile-codex-menu] [data-chat-tile-mode="autoReview"]')`);
await sleep(300);
check("㊸ E11 원격 — 이어서 [Auto] = set_perm_mode{mode:autoReview}", (await callsOf("chat_tile_set_perm_mode", c0)).map((a) => a.mode), ["autoReview"]);
await key("Escape");
await emit({ t: "cliCollab", mode: "plan", choices: COLLAB, chosen: "plan" }, CHAT);
await emit({ t: "cliMode", mode: "autoReview", choices: CODEX_PERMS, chosen: "autoReview" }, CHAT);
await sleep(300);
spec = await chatSpec();
check("㊸ E11 원격 — 칩 Plan · 명세에 permMode · collabMode 없음", [(await modeChip()).text, "permMode" in (spec?.chat ?? {}), "collabMode" in (spec?.chat ?? {})], ["Plan", false, false]);
await shot("e11-remote-mode.png");

// K 원격 창 — 카드 대기 중 입력 칸: Enter = 끼워 넣기(카드 답 아님 · 옛 서버의 막힘은 steer 조각) · 주변 칩 · 포커스 없어도 [중지] · 턴 중에 쓴 글은 답한 뒤 그대로 보냄
await emit({ t: "turnStarted", turn: "k1" }, CHAT);
await emit({ t: "permission", requestId: "k-p", kind: "command", title: "npm run build", detail: "npm run build", toolName: "commandExecution", input: { command: "npm run build", cwd: "C:\\src\\proj" } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="k-p"]')`, 3000);
await sleep(300);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await send("Input.insertText", { text: "빌드 뒤에 테스트도" });
c0 = await callCount();
await key("Enter");
await sleep(300);
const kCid = (await callsOf("chat_tile_send", c0))[0]?.clientId;
check("K 원격 — Enter 로 끼워 넣기 send 하나 · decide 0 · 칸 비움 · 빈 칸이면 보내기 단추 대신 [중지]", [(await callsOf("chat_tile_send", c0)).map((a) => a.text), (await callsOf("chat_tile_decide", c0)).length, await composerShape()],
  [["빌드 뒤에 테스트도"], 0, { shown: true, value: "", readonly: false, send: false, stop: true }]);
check("K 원격 — 모델 칩은 턴 중처럼 잠김", await ev(`document.querySelector('${L} [data-chat-model-chip]')?.getAttribute('aria-disabled') ?? null`), "true");
check("K 원격 — 모드 칩은 턴 중처럼 열린다", await openModeMenu(), true);
await key("Escape");
check("K 원격 — Esc 로 모드 메뉴만 닫힘 · 카드 그대로", await ev(`!document.querySelector('[data-chat-tile-mode-menu]') && !!document.querySelector('${L} [data-chat-tile-perm="k-p"] [data-chat-tile-allow]')`), true);
await shot("k-remote-card-composer.png");
await ev(`(document.activeElement?.blur(), 1)`);
await sleep(200);
check("K 원격 — 포커스가 타일 밖이어도 [중지] 보임", [await ev(`!document.querySelector('${L}').contains(document.activeElement)`), (await composerShape())?.stop], [true, true]);
c0 = await callCount();
await clickAt(`document.querySelector('${L} ${STOP}')`);
await sleep(300);
check("K 원격 — 카드 대기 중 [중지] = interrupt 하나 · decide 0", [(await callsOf("chat_tile_interrupt", c0)).map((a) => a.chat === CHAT), (await callsOf("chat_tile_decide", c0)).length], [[true], 0]);
await send("Input.insertText", { text: "빌드 뒤에 테스트도" });
await clickAt(`document.querySelector('${L} [data-chat-tile-perm="k-p"] [data-chat-tile-deny]')`);
await emit({ t: "permissionResolved", requestId: "k-p", decision: "deny", by: "human" }, CHAT);
await emit({ t: "userAccepted", clientId: kCid, text: "빌드 뒤에 테스트도", files: [] }, CHAT);
await emit({ t: "turnEnded", turn: "k1", outcome: "interrupted", message: null }, CHAT);
await sleep(600);
check("K 원격 — 턴 끝 · 턴 중에 쓰던(보내지 않은) 글 그대로 · 보내기 단추", [(await composerShape())?.value, (await composerShape())?.send, await ev(`!document.querySelector('${L} ${STOP}')`)], ["빌드 뒤에 테스트도", true, true]);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
c0 = await callCount();
await key("Enter");
await sleep(400);
check("K 원격 — 답한 뒤 Enter = 쓰던 글 그대로 send 하나", (await callsOf("chat_tile_send", c0)).map((a) => [a.chat === CHAT, a.text]), [[true, "빌드 뒤에 테스트도"]]);
// CK 원격 데스크톱 창 — Ctrl 을 누르면 번호가 보이고 키가 돈다
await emit({ t: "turnStarted", turn: "k2" }, CHAT);
await emit({ t: "permission", requestId: "k-p2", kind: "command", title: "npm test", detail: "npm test", toolName: "commandExecution", input: { command: "npm test", cwd: "C:\\src\\proj" } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="k-p2"]')`, 3000);
await sleep(300);
check("CK 원격 — 권한 카드 번호 1 · 2", await hintsOf("k-p2"), ["1", "2"]);
await ev(`document.querySelector('${L} [data-flip-input]').focus()`);
await ctrlDown();
await sleep(350);
const remoteBadge = (await badgesOf("k-p2"))?.op;
await ctrlUp();
await sleep(200);
check("CK 원격 — Ctrl 을 누르는 동안만 번호가 보인다", [remoteBadge, (await badgesOf("k-p2"))?.op], [["1", "1"], ["0", "0"]]);
c0 = await callCount();
await ctrlKey("Digit1");
check("CK 원격 — Ctrl+1 = decide{allow} 하나", (await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision]), [["k-p2", "allow"]]);
await emit({ t: "permissionResolved", requestId: "k-p2", decision: "allow", by: "human" }, CHAT);
await emit({ t: "turnEnded", turn: "k2", outcome: "ok", message: null }, CHAT);
await sleep(400);
check("B 예외 0", errors.slice(), []);

// ═══ C. 폰 폭 400 ═══════════════════════════════════════════════════════════════════
await bootPage({ remote: true, width: 400, height: 844, mobile: true });
errors.length = 0;
await pushMirror(MIRROR_PANE);
const phoneUp = await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
check("⑫ 폰 — 채팅 잎", phoneUp, true);
await sleep(500);
const inField = () => ev(`document.activeElement?.matches('input, textarea') ?? false`);
check("⑫ 폰 — 채팅 타일이 떠도 입력 칸에 포커스가 없다(화면 키보드)", await inField(), false);
await ev(`(async () => { const t = await ${W}; const tab = t.activeTab(); t.focusTile(tab.id, t.focusedPane().id); })()`);
await sleep(500);
check("⑫ 폰 — 앱이 채팅 타일로 데려가도 포커스가 없다", await inField(), false);
await emit({ t: "turnStarted", turn: "m1" }, CHAT);
await emit({ t: "textDelta", item: "m", text: "폰에서도 보입니다" }, CHAT);
await sleep(500);
const fit = await evj(`(() => { const f = document.querySelector('${L} [data-chat-tile-face]'); const c = document.querySelector('${L} [data-flip-composer] .wrap'); if (!f || !c) return 'null';
  const F = f.getBoundingClientRect(), C = c.getBoundingClientRect(); return JSON.stringify({ face: F.left >= -0.5 && F.right <= innerWidth + 0.5, composer: C.left >= 0 && C.right <= innerWidth + 0.5 && C.bottom <= innerHeight + 0.5 && C.height > 0,
    scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("⑫ 폰 — 잎 · 입력 칸이 화면 안 · 가로 넘침 없음", fit, { face: true, composer: true, scroll: true });
check("⑫ 폰 — 터미널 키 띠 숨김", await ev(`(() => { const k = document.querySelector('.mobile-keys'); return k ? getComputedStyle(k).display : 'missing'; })()`), "none");
await shot("chat-tile-phone.png");
// ⑱ 폰 — 명령 · MCP 카드가 화면 안(명령은 줄바꿈 · 가로 넘침 없음)
await emit({ t: "permission", requestId: "m-cmd", kind: "command", title: "Set-Content …", detail: "", toolName: "commandExecution",
  input: { command: CMD + " | Out-File -FilePath C:\\repo\\very\\long\\path\\that\\keeps\\going\\and\\going\\log.txt", cwd: "C:\\repo", reason: REASON } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-cmd"]')`, 3000);
await sleep(400);
const phoneCard = async (id) => evj(`(() => { const c = document.querySelector('[data-chat-tile-perm="${id}"]'); const R = c.getBoundingClientRect(); const pre = c.querySelector('pre');
  return JSON.stringify({ inside: R.left >= -0.5 && R.right <= innerWidth + 0.5, wrap: !pre || pre.scrollWidth <= pre.clientWidth + 1, scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("⑱ 폰 — 명령 카드 화면 안 · 줄바꿈", await phoneCard("m-cmd"), { inside: true, wrap: true, scroll: true });
// H6 폰 — 머리줄이 없어도 카드 대기 중 [중지]는 입력 칸의 보내기 자리 · 누르면 끊는다
check("H6 폰 — 머리줄 없음 · 안내 줄 없음 · 입력 칸 보임 · [중지] 하나 · 화면 안",
  [await ev(`!${CT_HEAD}`), await ev(`!document.querySelector('${L} [data-chat-tile-held]')`), await ev(`document.querySelectorAll('${STOP}').length`), await composerShape()],
  [true, true, 1, { shown: true, value: "", readonly: false, send: false, stop: true }]);
await shot("h6-phone-card-stop.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} ${STOP}')`);
await sleep(300);
check("H6 폰 — 입력 칸 [중지] = chat_tile_interrupt 하나", (await callsOf("chat_tile_interrupt", c0)).map((a) => a.chat === CHAT), [true]);
check("㉘ 폰 — 명령 카드의 단추 줄이 굴리지 않아도 보임 · 카드가 대화 칸 안", await actionsSeen("m-cmd").then((x) => [x.actions, x.fits]), [true, true]);
await shot("chat-tile-phone-command-actions.png");
await ev(`document.querySelector('[data-chat-tile-perm="m-cmd"]').scrollIntoView({ block: 'center' })`);
await sleep(300);
await shot("chat-tile-phone-command.png");
await emit({ t: "permissionResolved", requestId: "m-cmd", decision: "deny", by: "human" }, CHAT);
await emit({ t: "permission", requestId: "m-mcp", kind: "mcpTool", title: "aynx-sessions-dev · list_sessions", detail: "", toolName: "mcp__aynx-sessions-dev__list_sessions",
  input: { server: "aynx-sessions-dev", tool: "list_sessions", arguments: { scope: "all", note: "a fairly long argument value that should wrap inside the card on a phone" } } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-mcp"]')`, 3000);
await sleep(400);
check("⑱ 폰 — MCP 카드 화면 안", await phoneCard("m-mcp"), { inside: true, wrap: true, scroll: true });
await ev(`document.querySelector('[data-chat-tile-perm="m-mcp"]').scrollIntoView({ block: 'center' })`);
await sleep(300);
await shot("chat-tile-phone-mcp.png");
await emit({ t: "permissionResolved", requestId: "m-mcp", decision: "deny", by: "human" }, CHAT);
await sleep(300);

// ㊹ E13 폰 — 모드 칩 · 메뉴가 화면 안 · 질문 · 패치 카드도 화면 안 · 단추 줄이 보인다
await emit({ t: "cliMode", mode: "readOnly", choices: CODEX_PERMS }, CHAT);
await sleep(300);
check("㊹ E13 폰 — 칩이 입력 칸 안", await ev(`(() => { const c = document.querySelector('${L} [data-chat-tile-mode-chip]'); const w = document.querySelector('${L} [data-flip-composer] .wrap'); if (!c || !w) return false; const C = c.getBoundingClientRect(), W2 = w.getBoundingClientRect(); return C.left >= W2.left && C.right <= W2.right && C.bottom <= W2.bottom; })()`), true);
check("㊹ E13 폰 — 칩은 사이드 채팅 폰과 같은 자리(오른쪽 무리 · 모델 칩 바로 왼쪽)", await ev(`(() => { const c = document.querySelector('${L} [data-chat-tile-mode-chip]'); const m = document.querySelector('${L} [data-chat-model-chip]'); if (!c || !m) return false; const C = c.getBoundingClientRect(), M = m.getBoundingClientRect(); return !!c.closest('[data-flip-in-field]') && C.right <= M.left + 0.5 && M.left - C.right <= 8; })()`), true);
await openModeMenu();
check("㊹ E13 폰 — Codex 풍선이 화면 안 · 권한 줄 넷", await menuIn(), { inside: true, rows: 4 });
check("㊹ E13 폰 — 풍선 오른쪽 끝 = 입력 칸 상자 오른쪽 끝", await ev(`(() => { const m = document.querySelector('[data-chat-tile-codex-menu]'); const w = document.querySelector('${L} [data-flip-composer] .wrap'); return !!m && !!w && Math.abs(m.getBoundingClientRect().right - w.getBoundingClientRect().right) < 1.5; })()`), true);
check("㊹ E13 폰 — 풍선 폭은 입력 칸 상자 안 · 넘치면 안에서 구른다", await ev(`(() => { const m = document.querySelector('[data-chat-tile-codex-menu]'); const w = document.querySelector('${L} [data-flip-composer] .wrap'); if (!m || !w) return false; const M = m.getBoundingClientRect(), W2 = w.getBoundingClientRect(); return M.width <= W2.width + 0.5 && (m.scrollHeight <= m.clientHeight + 1 || getComputedStyle(m).overflowY === 'auto'); })()`), true);
await shot("e13-phone-mode-menu.png");
await key("Escape");
await emit({ t: "permission", requestId: "m-q", kind: "tool", title: "request_user_input", detail: "", toolName: "request_user_input",
  input: { questions: [{ id: "env", header: "Env", question: "Which environment should this deploy go to?", isOther: true, isSecret: false, options: [{ label: "dev", description: "local machine" }, { label: "staging", description: "shared test server" }, { label: "prod", description: "live" }] }] } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-q"]')`, 3000);
await sleep(400);
check("㊹ E13 폰 — 질문 카드 화면 안 · 단추 줄 보임", [await phoneCard("m-q"), await actionsSeen("m-q").then((x) => [x.actions, x.fits])], [{ inside: true, wrap: true, scroll: true }, [true, true]]);
await shot("e13-phone-question.png");
await emit({ t: "permissionResolved", requestId: "m-q", decision: "deny", by: "human" }, CHAT);
await emit({ t: "permission", requestId: "m-patch", kind: "command", title: "apply_patch", detail: "", toolName: "commandExecution",
  input: { command: PATCH_CMD, cwd: "C:\\src\\proj", patch: PATCH, patchKind: "applyPatch", files: ["src/a.ts"] } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-patch"]')`, 3000);
await sleep(400);
check("㊹ E13 폰 — 패치 카드 화면 안 · 단추가 카드 안 · 단추 줄 보임", [await phoneCard("m-patch"), (await cardButtons("m-patch")).inside, await actionsSeen("m-patch").then((x) => x.actions)], [{ inside: true, wrap: true, scroll: true }, true, true]);
await shot("e13-phone-patch.png");
await emit({ t: "permissionResolved", requestId: "m-patch", decision: "deny", by: "human" }, CHAT);
await emit({ t: "permission", requestId: "m-sess", kind: "command", title: "npm run check", detail: "", toolName: "commandExecution",
  input: { command: "npm run check && npm test", cwd: "C:\\src\\proj" }, sessionAllow: { kind: "command", detail: "npm run check && npm test" } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-sess"]')`, 3000);
await sleep(400);
check("㊹ E13 폰 — 늘 허용 카드 단추 셋이 카드 안 · 화면 안", [await cardButtons("m-sess"), await actionsSeen("m-sess").then((x) => x.actions)],
  [{ buttons: ["허용", "거절", SESSION_LABEL.command], inside: true, scroll: true }, true]);
check("CK 폰 — 터치 배치에는 카드 키 번호가 없다", [await hintsOf("m-sess"), await ev(`document.querySelectorAll('${L} [data-key-hint]').length`)], [[], 0]);
await shot("e13-phone-session.png");
await emit({ t: "permissionResolved", requestId: "m-sess", decision: "deny", by: "human" }, CHAT);
// F 폰 — 새 파일 diff · 긴 규칙 단추 · 답한 계획 덩어리가 화면 안(가로 넘침 없음)
await emit({ t: "permission", requestId: "m-new", kind: "fileChange", title: "x2.txt", detail: "", toolName: "fileChange",
  input: { files: ["C:\\Users\\h\\AppData\\Local\\Temp\\proj\\x2.txt"], patch: `@@ -0,0 +1,2 @@\n+two\n+${"long-content-".repeat(20)}\n`, patchKind: "unified" },
  sessionAllow: { kind: "rules", detail: "Read(//c/Users/h/AppData/Roaming/aynx-dev/attachments/0ad9a153eab8fe73eb597ca3a5088ff88a99719acb25a0cd93c1e869616b9ac2/**)" } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-new"]')`, 3000);
await sleep(500);
check("F 폰 — 새 파일 카드 화면 안 · diff 가로 스크롤 없음 · 단추가 카드 안",
  [await phoneCard("m-new"), await ev(`(() => { const d = document.querySelector('${L} [data-chat-tile-perm="m-new"] [data-chat-tile-perm-diff]'); return d.scrollWidth <= d.clientWidth + 1; })()`), (await cardButtons("m-new")).inside],
  [{ inside: true, wrap: true, scroll: true }, true, true]);
await shot("f-phone-new-file.png");
await emit({ t: "permissionResolved", requestId: "m-new", decision: "deny", by: "human" }, CHAT);
await emit({ t: "permission", requestId: "m-plan", kind: "tool", title: "ExitPlanMode", detail: "## 계획\n\n1. `const d = 0;`", toolName: "ExitPlanMode", input: { plan: "## 계획\n\n1. `const d = 0;`", planFilePath: "C:\\Users\\h\\.claude\\plans\\a-very-long-plan-file-name-for-the-phone-width-check.md" } }, CHAT);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="m-plan"]')`, 3000);
await emit({ t: "permissionResolved", requestId: "m-plan", decision: "allow", by: "human" }, CHAT);
await sleep(400);
check("F 폰 — 답한 계획 덩어리 화면 안 · 결과 글", [await phoneCard("m-plan"), await ev(`document.querySelector('${L} [data-chat-tile-perm="m-plan"] [data-chat-tile-plan-block]')?.dataset.chatTilePlanOutcome ?? null`)],
  [{ inside: true, wrap: true, scroll: true }, "approved"]);
await shot("f-phone-plan-done.png");

if (errors.length) console.log("ERRORS\n  " + errors.join("\n  "));
check("⑫ 잡히지 않은 예외 · 콘솔 오류 0", errors.length, 0);

// ═══ D. 턴이 끝난 뒤 붙은 원격 창 — 사건 없이 스냅숏만으로 완료 확인을 보낸다 ═══════════════════
// 스텁 기본 스냅숏은 세대 0(띄우기 전)이라 보내지 않는다 — 여기서만 띄운 프로세스(세대 3 · 번호 50)를 준다
const SEEN_SNAP = { cli: "codex", epoch: 3, status: "ready" };
const attachAfterEnd = async (opts, extra) => {
  await bootPage(opts);
  errors.length = 0;
  await ev(`(window.__ctSnap = ${JSON.stringify(extra)}, window.__ctSeq = 50, 1)`);
  await pushMirror(MIRROR_PANE);
  return waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
};
const nudge = async () => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 600, y: 300 });
  await sleep(120);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 640, y: 340 });
  await sleep(500);
};
check("SEEN 넓은 원격 창 — 턴이 끝난 뒤 붙음 · 채팅 잎", await attachAfterEnd({ remote: true, width: 1280, height: 860 }, SEEN_SNAP), true);
await nudge();
await waitFor(`window.__calls.some(([c]) => c === 'chat_tile_seen')`, 3000);
await nudge();
check("SEEN 넓은 원격 창 — 그 뒤 입력이 있으면 chat_tile_seen{chat, 스냅숏 세대 · 번호} 한 번", await callsOf("chat_tile_seen"), [{ chat: CHAT, epoch: 3, seq: 50 }]);
check("SEEN 넓은 원격 창 예외 0", errors.slice(), []);

check("SEEN 폰 — 턴이 끝난 뒤 붙음 · 채팅 잎", await attachAfterEnd({ remote: true, width: 400, height: 844, mobile: true }, SEEN_SNAP), true);
await waitFor(`window.__calls.some(([c]) => c === 'chat_tile_seen')`, 4000);
await sleep(600);
check("SEEN 폰 — 입력 없이 곧바로 chat_tile_seen{chat, 스냅숏 세대 · 번호} 한 번", await callsOf("chat_tile_seen"), [{ chat: CHAT, epoch: 3, seq: 50 }]);
check("SEEN 폰 예외 0", errors.slice(), []);

check("SEEN 폰 — 돌고 있는 스냅숏 · 채팅 잎", await attachAfterEnd({ remote: true, width: 400, height: 844, mobile: true }, { ...SEEN_SNAP, status: "running" }), true);
await sleep(1500);
check("SEEN 폰 — 돌고 있는 스냅숏이면 chat_tile_seen 없음", await callsOf("chat_tile_seen"), []);
check("SEEN 돌고 있는 스냅숏 예외 0", errors.slice(), []);

done();
