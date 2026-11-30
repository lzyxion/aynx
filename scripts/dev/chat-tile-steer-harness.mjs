// 헤드리스 검증 — **채팅 모양 AI 타일 · 답변 중 끼워 넣기**(`chat-tile-kit.mjs` 의 스텁 · 도우미 위 · 전체는 `chat-tile-all.mjs`).
// W(판 46 서버 — 스냅숏 `steer`): 턴 중 글이 있으면 [중지] 왼쪽에 보내기 · 없으면 [중지]만 · Enter → send 하나 · 칸 비움 · 흐린 대기 말풍선(면 · 글 색이 보통과 다름 ·
// 테두리 · 아래 글 없음) · 읽힘 → 읽힌 자리(도구 줄 사이)에 보통 말풍선(효과 없음) · 연달아 둘의 순서 · 카드 대기 중 보내기(카드 · 카드 키 그대로) ·
// 쥔 글 [취소] → cancel_held · userDropped{canceled} 로 걷힘(글 안 돌아옴) · already-passed 는 단추만 걷음 · 넘긴 글에는 [취소] 없음 ·
// userDropped{exited} → 입력 칸에 글(쓰던 글 앞) · 턴 중 `/` 글은 보내지 않음 · Esc = 정지 · 리로드 뒤 스냅숏 queued 로 같은 그림 · 밝은 테마 ·
// 옛 서버(steer 없음 — 턴 중 · 카드 대기 중 보내기 막힘: basics · remote 의 옛 K 판정) · 원격 데스크톱 · 폰 · 예외 0.
//
//   node scripts/dev/run-harness.mjs chat-tile-steer-harness.mjs <outdir> --size 1280x860
import {
  errors, send, ev, evj, sleep, shot, waitFor, key, clickAt, check, CHAT, bootPage, callsOf, callCount, emit, L, STOP, composerShape, openCT, CMODE,
  CLAUDE_CMDS, setLabel, setSubGen, ctrlKey, hintsOf, typeIn, setField, reloadSnap, pushMirror, MIRROR_PANE, quietShot, done,
} from "./chat-tile-kit.mjs";
let c0;

/** 입력 칸 단추 — 보내기 · [중지] 가 있나 · 보내기가 [중지] 왼쪽 · 보내기 켜짐 */
const buttons = () =>
  evj(`(() => { const r = document.querySelector('${L}'); const s = r?.querySelector('[data-flip-send]'), x = r?.querySelector('${STOP}');
    const S = s?.getBoundingClientRect(), X = x?.getBoundingClientRect();
    return JSON.stringify({ send: !!s, stop: !!x, leftOfStop: !!S && !!X ? S.right <= X.left + 0.5 && Math.abs(S.top - X.top) < 2 : null, enabled: s ? !s.disabled : null }); })()`);
/** 대화의 사람 말풍선 — 글 · 대기 상태 · [취소] · 아래 글(설명 글 · `.cut`) 없음 */
const bubbles = () =>
  evj(`JSON.stringify([...document.querySelectorAll('${L} [data-item="user"]')].map((li) => ({ text: li.querySelector('.utext')?.textContent ?? '', wait: li.dataset.waiting ?? null,
    cancel: li.querySelector('[data-wait-cancel]')?.textContent.trim() ?? null, extra: !!li.querySelector('.cut') || [...li.children].some((c) => !c.matches('.utext, .sr, .mcopy, .upics, .chip')),
    files: [...li.querySelectorAll('[data-sent-file]')].map((f) => f.textContent.trim()) })))`);
const waiting = async () => (await bubbles()).filter((b) => b.wait !== null);
/** 대화 순서 — 도구 줄은 도구 이름 · 사람 말은 글(대기면 앞에 ~) · 카드는 card */
const order = () =>
  evj(`JSON.stringify([...document.querySelectorAll('${L} [data-viewer-items] > li')].flatMap((li) => { const k = li.dataset.item;
    if (k === 'tool') return [li.querySelector('[data-tool]')?.dataset.tool ?? 'tool']; if (k === 'user') return [(li.dataset.waiting ? '~' : '') + (li.querySelector('.utext')?.textContent ?? '')];
    if (k === 'live-card') return ['card']; return []; }))`);
/** 말풍선의 그려진 꼴 — 면 · 글 색 · 테두리 · 외곽선 · 그림자 · 애니메이션 */
const look = (pred) =>
  evj(`(() => { const li = [...document.querySelectorAll('${L} [data-item="user"]')].find((x) => ${pred}); if (!li) return 'null'; const s = getComputedStyle(li); const u = li.querySelector('.utext');
    return JSON.stringify({ bg: s.backgroundColor, color: getComputedStyle(u ?? li).color, border: s.borderTopStyle === 'none' || parseFloat(s.borderTopWidth) === 0 ? 'none' : s.borderTopStyle,
      outline: s.outlineStyle, shadow: s.boxShadow, anims: li.getAnimations().length }); })()`);
const lastSendId = async (from) => (await callsOf("chat_tile_send", from)).at(-1)?.clientId ?? null;
const field = () => ev(`document.querySelector('${L} [data-flip-input]').value`);
const PING = "ping 을 돌리고 a.txt, b.txt 를 읽어 요약해 줘";
const STEER = "b.txt 말고 m1.txt 를 읽어 줘";

// ═══ A. 메인 PC — 턴 중 보내기 · 대기 말풍선 · 읽힘 ═══════════════════════════════════════
setLabel("main");
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
const sp = await openCT("claude", { cli: "claude", permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
const CH = sp.chat.chatId;
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: null }, CH);
c0 = await callCount();
await typeIn(PING);
await key("Enter");
const c1 = await lastSendId(c0);
check("W 쉬는 중 보내기 — 지금 그대로(새 턴 · 대기 말풍선 없음)", [(await callsOf("chat_tile_send", c0)).length, (await waiting()).length], [1, 0]);
await emit({ t: "turnStarted", turn: "w1" }, CH);
await emit({ t: "userAccepted", clientId: c1, text: PING, files: [] }, CH);
await emit({ t: "toolStarted", item: "b1", name: "Bash", summary: "ping -n 8 127.0.0.1", input: { command: "ping -n 8 127.0.0.1" } }, CH);
await sleep(400);
check("W 턴 중 · 빈 칸 — [중지]만(보내기 없음)", await buttons(), { send: false, stop: true, leftOfStop: null, enabled: null });
await typeIn(STEER);
check("W 턴 중 · 글 있음 — 보내기가 [중지] 왼쪽 · 켜짐", await buttons(), { send: true, stop: true, leftOfStop: true, enabled: true });
await shot("steer-typing.png");
c0 = await callCount();
await key("Enter");
await waitFor(`!!document.querySelector('${L} [data-item="user"][data-waiting]')`, 3000);
await sleep(300);
const s1 = await lastSendId(c0);
check("W Enter → send 하나(그 글) · 칸 비움 · [중지]만", [(await callsOf("chat_tile_send", c0)).map((a) => [a.chat === CH, a.text]), await field(), (await buttons()).send], [[[true, STEER]], "", false]);
check("W 대기 말풍선 — 대화 끝 · passed · [취소] 없음 · 아래 글 없음", await waiting(), [{ text: STEER, wait: "passed", cancel: null, extra: false, files: [] }]);
const wl = await look(`!!x.dataset.waiting`), nl = await look(`!x.dataset.waiting`);
check("W 대기 말풍선 꼴 — 면 · 글 색이 보통과 다름 · 테두리 없음", [wl?.bg !== nl?.bg, wl?.color !== nl?.color, wl?.border, nl?.border], [true, true, "none", "none"]);
await quietShot("steer-waiting-dark.png");
// 연달아 둘 — 보낸 순서
c0 = await callCount();
await typeIn("그리고 c.txt 도");
await key("Enter");
await sleep(400);
const s2 = await lastSendId(c0);
check("W 연달아 둘 — 보낸 순서로 쌓인다", (await waiting()).map((b) => b.text), [STEER, "그리고 c.txt 도"]);
// 읽힘 — 읽힌 자리(도구 줄 사이) · 보통 말풍선 · 효과 없음
await emit({ t: "toolFinished", item: "b1", ok: true, output: "Reply from 127.0.0.1" }, CH);
await emit({ t: "userAccepted", clientId: s1, text: STEER, files: [] }, CH);
await emit({ t: "toolStarted", item: "r1", name: "Read", summary: "m1.txt", input: { file_path: "C:/src/proj/m1.txt" } }, CH);
await sleep(400);
check("W 읽힘 — 도구 줄 사이에 보통 말풍선 · 남은 대기 글은 끝", await order(), [PING, "Bash", STEER, "Read", "~그리고 c.txt 도"]);
const rl = await look(`x.querySelector('.utext')?.textContent === ${JSON.stringify(STEER)}`);
check("W 읽힌 말풍선 — 보통 꼴(강조 테두리 · 그림자 · 반짝임 없음)", [rl?.bg === nl?.bg, rl?.color === nl?.color, rl?.border, rl?.outline, rl?.shadow, rl?.anims], [true, true, "none", "none", "none", 0]);
await emit({ t: "userAccepted", clientId: s2, text: "그리고 c.txt 도", files: [] }, CH);
await emit({ t: "text", item: "a1", text: "ping 은 8회 모두 응답했고, 말씀대로 b.txt 대신 m1.txt 를 읽었습니다." }, CH);
await sleep(400);
check("W 둘째도 읽힘 — 대기 없음", [(await waiting()).length, (await order()).filter((x) => x.startsWith("~")).length], [0, 0]);
await quietShot("steer-read.png");
await emit({ t: "turnEnded", turn: "w1", outcome: "ok", message: null }, CH);
await sleep(500);

// ═══ B. 카드 대기 중 — 끼워 넣지만 카드의 답이 아니다 ═══════════════════════════════════
await emit({ t: "turnStarted", turn: "w2" }, CH);
await emit({ t: "permission", requestId: "wp1", kind: "command", title: "rm -r src/legacy", detail: "rm -r src/legacy", toolName: "Bash", input: { command: "rm -r src/legacy" } }, CH);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="wp1"]')`, 3000);
await sleep(300);
const ARCH = "지우지 말고 archive 폴더로 옮겨 줘";
await typeIn(ARCH);
c0 = await callCount();
await key("Enter");
await sleep(400);
const s3 = await lastSendId(c0);
check("W 카드 대기 중 Enter → send 하나 · decide 0 · 칸 비움 · 카드 그대로", [(await callsOf("chat_tile_send", c0)).map((a) => a.text), (await callsOf("chat_tile_decide", c0)).length, await field(),
  await ev(`!!document.querySelector('${L} [data-chat-tile-perm="wp1"] [data-chat-tile-allow]')`)], [[ARCH], 0, "", true]);
check("W 카드 대기 중 — 대기 말풍선은 카드 뒤(대화 끝)", (await order()).slice(-2), ["card", "~" + ARCH]);
check("W 카드 키 그대로 — 번호 1 · 2", await hintsOf("wp1"), ["1", "2"]);
await quietShot("steer-card.png");
c0 = await callCount();
await ctrlKey("Digit2");
check("W 카드 Ctrl+2 = decide{deny} 하나 · 보내기 0", [(await callsOf("chat_tile_decide", c0)).map((a) => [a.requestId, a.decision]), (await callsOf("chat_tile_send", c0)).length], [[["wp1", "deny"]], 0]);
await emit({ t: "permissionResolved", requestId: "wp1", decision: "deny", by: "human" }, CH);
await emit({ t: "userAccepted", clientId: s3, text: ARCH, files: [] }, CH);
await sleep(300);
check("W 카드 답 뒤 읽힘 — 보통 말풍선", [(await waiting()).length, (await order()).at(-1)], [0, ARCH]);
await emit({ t: "turnEnded", turn: "w2", outcome: "ok", message: null }, CH);
await sleep(400);

// ═══ C. 쥔 글 — [취소] ═══════════════════════════════════════════════════════════════
await emit({ t: "turnStarted", turn: "w3" }, CH);
await emit({ t: "compaction", phase: "started", trigger: "manual", preTokens: null, postTokens: null }, CH);
await ev(`(window.__ctHold = true, 1)`);
const HELD = "끝나면 테스트도 돌려 줘";
await typeIn(HELD);
c0 = await callCount();
await key("Enter");
await sleep(400);
const s4 = await lastSendId(c0);
check("W 쥔 글 — held · [취소] 하나 · 아래 다른 글 없음", await waiting(), [{ text: HELD, wait: "held", cancel: "취소", extra: false, files: [] }]);
const cx = await evj(`(() => { const li = document.querySelector('${L} [data-item="user"][data-waiting="held"]'); const b = li?.querySelector('[data-wait-cancel]'); if (!b) return 'null';
  const L1 = li.getBoundingClientRect(), B = b.getBoundingClientRect(); return JSON.stringify({ below: B.top >= L1.bottom - 0.5, right: Math.abs(B.right - L1.right) < 2, aria: b.getAttribute('aria-label') }); })()`);
check("W [취소] — 말풍선 아래 오른쪽 · 이름표(aria)", cx, { below: true, right: true, aria: `보내기 취소: ${HELD}` });
await quietShot("steer-held.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-wait-cancel]')`);
await sleep(400);
check("W [취소] → cancel_held{chat, epoch, clientId} 하나 · 말풍선 걷힘 · 글은 입력 칸에 돌아오지 않음",
  [(await callsOf("chat_tile_cancel_held", c0)).map((a) => [a.chat === CH, typeof a.epoch, a.clientId === s4]), (await waiting()).length, await field()], [[[true, "number", true]], 0, ""]);
// 그 사이 넘어간 글 — [already-passed] 는 단추만 걷는다(오류 줄 없음)
await typeIn("또 하나");
c0 = await callCount();
await key("Enter");
await sleep(400);
const s5 = await lastSendId(c0);
await ev(`(window.__ctQ[${JSON.stringify(s5)}].state = 'passed', 1)`);
await clickAt(`document.querySelector('${L} [data-wait-cancel]')`);
await sleep(400);
check("W already-passed — 단추만 걷힘 · 말풍선 그대로 · 오류 줄 없음", [await waiting(), await ev(`!document.querySelector('${L} [data-chat-tile-error]')`)],
  [[{ text: "또 하나", wait: "held", cancel: null, extra: false, files: [] }], true]);
await emit({ t: "userQueued", clientId: s5, text: "또 하나", files: [], state: "passed" }, CH);
await sleep(200);
check("W 넘어간 글(passed) — [취소] 없음", (await waiting()).map((b) => [b.wait, b.cancel]), [["passed", null]]);
await ev(`(window.__ctHold = false, 1)`);
await emit({ t: "compaction", phase: "done", trigger: "manual", preTokens: 36000, postTokens: 8000 }, CH);
await emit({ t: "turnEnded", turn: "w3", outcome: "ok", message: null }, CH);
await emit({ t: "turnStarted", turn: "w4" }, CH);
await emit({ t: "userAccepted", clientId: s5, text: "또 하나", files: [] }, CH);
await sleep(300);
check("W 턴 끝 뒤 새 턴에서 읽힘", [(await waiting()).length, (await order()).at(-1)], [0, "또 하나"]);

// ═══ D. CLI 끝 — 빠진 글은 입력 칸으로(쓰던 글 앞) ═══════════════════════════════════════
const BACK = "이건 돌아와야 함";
await typeIn(BACK);
c0 = await callCount();
await key("Enter");
await sleep(300);
const s6 = await lastSendId(c0);
await typeIn("쓰던 글");
await emit({ t: "exited", code: 1, reason: "crash" }, CH);
await emit({ t: "userDropped", clientId: s6, reason: "exited", text: BACK, files: [] }, CH);
await sleep(400);
check("W userDropped{exited} — 말풍선 걷힘 · 글이 입력 칸에(쓰던 글 앞에 줄 바꿈)", [(await waiting()).length, await field()], [0, `${BACK}\n쓰던 글`]);
await setField("");

// ═══ E. 턴 중 `/` 글 · Esc ═══════════════════════════════════════════════════════════════
await emit({ t: "ready", cli: "claude", version: "2.1.332", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: null }, CH);
await emit({ t: "turnStarted", turn: "w5" }, CH);
await sleep(300);
await typeIn("/compact");
c0 = await callCount();
await key("Enter");
await sleep(400);
check("W 턴 중 `/compact` + Enter — 보내지 않음 · 압축 없음 · 글 남음 · 대기 없음",
  [(await callsOf("chat_tile_send", c0)).length, (await callsOf("chat_tile_compact", c0)).length, await field(), (await waiting()).length], [0, 0, "/compact", 0]);
await setField("abc");
c0 = await callCount();
await key("Escape");
await sleep(300);
check("W 글이 있어도 Esc = 정지 그대로 — interrupt 하나 · 보내지 않음 · 글 남음", [(await callsOf("chat_tile_interrupt", c0)).length, (await callsOf("chat_tile_send", c0)).length, await field()], [1, 0, "abc"]);
await emit({ t: "turnEnded", turn: "w5", outcome: "interrupted", message: null }, CH);
await setField("");
check("A 예외 0", errors.slice(), []);

// ═══ F. 리로드 — 스냅숏 queued 로 같은 그림 · 밝은 테마 ═══════════════════════════════════
await reloadSnap({ status: "running", conversationId: null, queued: [
  { clientId: "s-held", text: "압축 뒤에 읽어 줘", files: ["shot.png"], state: "held" },
  { clientId: "s-pass", text: "이것도 봐 줘", files: [], state: "passed" },
] });
errors.length = 0;
await waitFor(`document.querySelectorAll('${L} [data-item="user"][data-waiting]').length === 2`, 5000);
check("W 리로드 — 스냅숏 queued 의 순서 · 상태 · [취소]는 쥔 글만 · 첨부 칩", await waiting(), [
  { text: "압축 뒤에 읽어 줘", wait: "held", cancel: "취소", extra: false, files: ["shot.png"] },
  { text: "이것도 봐 줘", wait: "passed", cancel: null, extra: false, files: [] },
]);
await quietShot("steer-reload-dark.png");
await ev(`(document.documentElement.dataset.theme = 'light', 1)`);
await sleep(400);
const lw = await look(`!!x.dataset.waiting`);
check("W 밝은 테마 — 대기 말풍선 글이 바탕과 다른 색(읽힌다)", !!lw && lw.color !== lw.bg && lw.border === "none", true);
await quietShot("steer-waiting-light.png");
await ev(`(delete document.documentElement.dataset.theme, 1)`);
check("F 예외 0", errors.slice(), []);

// ═══ G. 옛 서버(steer 없음) — 지금 동작 그대로(basics · remote 의 옛 K 판정을 옮겨 왔다) ═══════════════
await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
await ev(`window.__ctSetOld(true)`);
const op = await openCT("claude", { cli: "claude", permMode: null, cliMode: CMODE, commands: CLAUDE_CMDS });
const OC = op.chat.chatId;
await emit({ t: "ready", cli: "claude", version: "2.1.300", model: "claude-sonnet-5-5", models: [], efforts: {}, conversationId: null }, OC);
await emit({ t: "turnStarted", turn: "o1" }, OC);
await typeIn("턴 중 글");
c0 = await callCount();
await key("Enter");
await sleep(300);
check("K(옛 서버) 턴 중 — 글이 있어도 보내기 없음 · Enter 로 send 0 · 글 남음", [await buttons(), (await callsOf("chat_tile_send", c0)).length, await field()],
  [{ send: false, stop: true, leftOfStop: null, enabled: null }, 0, "턴 중 글"]);
await setField("");
await emit({ t: "permission", requestId: "op1", kind: "tool", title: "Edit main.ts", detail: "edit src/main.ts", toolName: "Edit", input: { file_path: "C:/src/proj/src/main.ts", old_string: "a", new_string: "b" } }, OC);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-perm="op1"]')`, 3000);
await sleep(300);
check("K(옛 서버) 카드가 떠도 입력 칸 그대로 · 보내기 단추 대신 [중지]", await composerShape(), { shown: true, value: "", readonly: false, send: false, stop: true });
await typeIn("카드 뒤에 할 일");
c0 = await callCount();
await key("Enter");
await sleep(300);
check("K(옛 서버) 카드 대기 중 — 친 글이 보이고 Enter 는 보내지 않는다 · 카드 답도 아님", [(await callsOf("chat_tile_send", c0)).length, (await callsOf("chat_tile_decide", c0)).length, await field()], [0, 0, "카드 뒤에 할 일"]);
await emit({ t: "permissionResolved", requestId: "op1", decision: "allow", by: "human" }, OC);
await emit({ t: "turnEnded", turn: "o1", outcome: "ok", message: null }, OC);
await sleep(500);
check("K(옛 서버) 턴 끝 — 쓰던 글이 남고 보내기 단추가 살아 있다 · 대기 말풍선은 없다", [await field(), (await buttons()).enabled, (await waiting()).length], ["카드 뒤에 할 일", true, 0]);
c0 = await callCount();
await key("Enter");
await sleep(400);
check("K(옛 서버) 답한 뒤 Enter = 쓰던 글 그대로 send 하나 · 답에 delivery 없음", (await callsOf("chat_tile_send", c0)).map((a) => a.text), ["카드 뒤에 할 일"]);
await ev(`window.__ctSetOld(false)`);
check("G 예외 0", errors.slice(), []);

// ═══ H. 원격 데스크톱 창 — 같은 보내기 · [취소] ═══════════════════════════════════════════
setLabel("remote-h-1");
setSubGen(1);
await bootPage({ remote: true, width: 1280, height: 860 });
errors.length = 0;
await pushMirror(MIRROR_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000);
await emit({ t: "ready", cli: "codex", version: "0.172.0", model: "gpt-6-sol", models: [], efforts: {}, conversationId: null }, CHAT);
await emit({ t: "turnStarted", turn: "r1" }, CHAT);
await emit({ t: "toolStarted", item: "rc1", name: "commandExecution", summary: "npm test", input: { command: "npm test" } }, CHAT);
await sleep(400);
await typeIn("원격에서 끼워 넣기");
check("W 원격 — 보내기가 [중지] 왼쪽", await buttons(), { send: true, stop: true, leftOfStop: true, enabled: true });
c0 = await callCount();
await key("Enter");
await sleep(400);
check("W 원격 — send 하나 · 대기 말풍선", [(await callsOf("chat_tile_send", c0)).map((a) => a.text), (await waiting()).map((b) => [b.text, b.wait])], [["원격에서 끼워 넣기"], [["원격에서 끼워 넣기", "passed"]]]);
await ev(`(window.__ctHold = true, 1)`);
await typeIn("원격 쥔 글");
await key("Enter");
await sleep(400);
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-wait-cancel]')`);
await sleep(400);
check("W 원격 [취소] → cancel_held 하나 · 걷힘", [(await callsOf("chat_tile_cancel_held", c0)).length, (await waiting()).map((b) => b.text)], [1, ["원격에서 끼워 넣기"]]);
await ev(`(window.__ctHold = false, 1)`);
await quietShot("steer-remote.png");
check("H 예외 0", errors.slice(), []);

// ═══ I. 폰 — [취소] 는 터치 크기 ═══════════════════════════════════════════════════════
await bootPage({ remote: true, width: 400, height: 844, mobile: true });
errors.length = 0;
await pushMirror(MIRROR_PANE);
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
await emit({ t: "turnStarted", turn: "m1" }, CHAT);
await emit({ t: "textDelta", item: "m", text: "검토하는 중입니다" }, CHAT);
await ev(`(window.__ctHold = true, 1)`);
await typeIn("폰에서 보낸 글");
check("W 폰 — 보내기가 [중지] 왼쪽", await buttons(), { send: true, stop: true, leftOfStop: true, enabled: true });
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-flip-send]')`);
await sleep(400);
const ph = await evj(`(() => { const b = document.querySelector('${L} [data-wait-cancel]'); if (!b) return 'null'; const a = getComputedStyle(b, '::after'); const B = b.getBoundingClientRect();
  return JSON.stringify({ hitH: B.height - 2 * parseFloat(a.top), inside: B.left >= 0 && B.right <= innerWidth + 0.5, scroll: document.documentElement.scrollWidth <= innerWidth + 1 }); })()`);
check("W 폰 — send 하나 · 쥔 글 [취소] 누르는 자리 ≥ 44px · 화면 안 · 가로 넘침 없음", [(await callsOf("chat_tile_send", c0)).length, ph], [1, { hitH: 44, inside: true, scroll: true }]);
await quietShot("steer-phone.png");
c0 = await callCount();
await clickAt(`document.querySelector('${L} [data-wait-cancel]')`);
await sleep(400);
check("W 폰 [취소] → cancel_held 하나 · 걷힘", [(await callsOf("chat_tile_cancel_held", c0)).length, (await waiting()).length], [1, 0]);
await ev(`(window.__ctHold = false, 1)`);
check("I 예외 0", errors.slice(), []);
done();
