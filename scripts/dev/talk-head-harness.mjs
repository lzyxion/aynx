// 헤드리스 검증 — **대화방 위쪽 접기**(`chat/talk/TalkRoomView` · `MemberStack` · `fly-faces`). 스텁 · 도우미는 `chat-tile-kit.mjs`.
// ① 처음은 접힘: 무대 · 자동 대화 줄 없음 · 제목 옆에 겹친 얼굴 · 대화가 맨 아래에 붙어 있음
// ② 제목을 누르면 펼침: 얼굴 사본이 중간 크기로 날고 끝나면 사라진다 · 넓어진 만큼 대화 높이가 준다 · 다시 누르면 접힘 · 빠르게 두 번 눌러도 찌꺼기 없음
//    라운드 고르기는 공용 드롭다운 — 목록이 화면 안에 온전히 뜨고 · 고르면 저장 · Esc 는 목록만 닫는다
// ③ 다른 방을 열어도 펼친 · 접은 상태가 같다
// ④ 여덟 명 + 자동 대화 중: 얼굴 둘 + `+6` · 가려진 사람이 말하면 나온다 · `라운드/최대` [중지] · 제목이 안 잘림
//    머리줄에는 [+] 가 없다 — 초대는 ⋯ 메뉴의 "캐릭터 관리"와 펼친 무대의 [+] · 한글 제목이 가장 좁은 폭(320)에서 온전
// ⑤ 1:1: 얼굴 하나 · 턴 중에는 [중지] · 펼치면 캐릭터 정보 상자가 열리고 접으면 닫힌다
// ⑥ 폰(390): 누르는 대상 44px · 가로 넘침 없음 · ⑦ 콘솔 오류 0
//
//   node scripts/dev/run-harness.mjs talk-head-harness.mjs <outdir> --size 1280x860
import { bootPage, callsOf, check, clickAt, done, errors, ev, evj, importApp, press, shot, sleep, svelteWarnings, waitFor } from "./chat-tile-kit.mjs";

const CHAT = importApp("app/chat-dock.svelte.ts");
const ROOMS = importApp("app/side-chat-rooms.svelte.ts");
const NAMES = ["Planner", "Mina", "Review", "Haru", "Sera", "June", "Noah", "Rio"];
const CLIS = ["claude", "codex", "agy"];

/** 방 넷 — g3(셋) · g2(둘 · 한글 제목) · d1(1:1) · g8(여덟 · 자동 대화 켬) */
const seed = () =>
  ev(`(() => {
    const names = ${JSON.stringify(NAMES)}, clis = ${JSON.stringify(CLIS)};
    const personas = names.map((name, i) => ({ id: 'p-' + i, name, cli: clis[i % 3], icon: ['claude', 'codex', 'gemini', 'grok', 'gpt'][i % 5], roleTag: '', defaultAssistant: i === 0 }));
    const room = (id, title, kind, n, auto) => ({
      room: { id, title, kind, createdAt: 1, updatedAt: 2, linkedTiles: [], unreadCount: 0, lastPreview: '', autoDiscuss: { enabled: auto, maxRounds: n > 3 ? 12 : 6 },
        members: personas.slice(0, n).map((p) => ({ personaId: p.id, chatId: id + '-' + p.id, cli: p.cli, model: null, effort: null })) },
      round: { activeRound: 0, stopped: false }, queued: 0, memberStatuses: Object.fromEntries(personas.slice(0, n).map((p) => [p.id, { status: 'idle' }])),
    });
    window.__rooms = { g3: room('g3', 'Release check', 'group', 3, false), g2: room('g2', '멀티 캐릭터 논의', 'group', 2, false), d1: room('d1', 'Planner', 'direct', 1, false), g8: room('g8', 'All hands', 'group', 8, true) };
    const messages = Array.from({ length: 24 }, (_, i) => { const p = personas[i % 3]; return { id: 'm' + i, seq: i + 1, ts: 2, kind: 'text', text: 'Message ' + (i + 1) + ' — checking the notes for this version.', sender: { ...p, kind: 'persona', personaId: p.id }, mentions: [], dispatch: null, tileRef: null }; });
    window.__answers = { side_chat_personas_list: personas,
      side_chat_room_list: () => ({ rooms: Object.values(window.__rooms) }), side_chat_room_get: (a) => ({ ...window.__rooms[a.roomId], messages }),
      side_chat_room_update: (a) => { const s = window.__rooms[a.roomId]; return (window.__rooms[a.roomId] = { ...s, room: { ...s.room, ...(a.autoDiscuss ? { autoDiscuss: a.autoDiscuss } : {}) } }); },
      side_chat_room_stop: (a) => { window.__stopped = a.roomId; return window.__rooms[a.roomId]; } };
    return true;
  })()`);
/** 방 상태 사건 하나 */
const status = async (id, statuses, round = 0) => {
  await ev(`(() => { const s = window.__rooms['${id}']; s.memberStatuses = { ...s.memberStatuses, ...${JSON.stringify(statuses)} }; s.round = { activeRound: ${round}, stopped: false };
    const id = window.__calls.find(([c]) => c === 'side_chat_room_listen')[1].channel.id;
    window.__cbs.get(id)({ index: (window.__roomIdx = (window.__roomIdx ?? -1) + 1), message: { ...s, type: 'status', roomId: '${id}', message: null, windows: [] } }); return 1; })()`);
  await sleep(250);
};
const openRoom = async (id) => {
  await ev(`(async () => { await (await ${ROOMS}).openRoom('${id}'); return 1; })()`);
  await waitFor(`!!document.querySelector('.talk .room article')`, 5000);
  await sleep(400);
};
const head = () =>
  evj(`(() => { const q = (s) => document.querySelector('.talk .room ' + s); const v = q('.scroll'), st = q('[data-room-title]'), bar = q('.bar');
    return JSON.stringify({ expanded: q('.title').getAttribute('aria-expanded'), stage: !!q('.stage'), rounds: !!q('.rounds'),
      faces: document.querySelectorAll('.talk [data-faces="head"] [data-face]').length, more: q('.more')?.textContent ?? null, stop: q('.stop')?.textContent.trim() ?? null,
      plus: !!q('.bar [aria-label="캐릭터 초대"]'), cut: st.scrollWidth > st.clientWidth, over: bar.scrollWidth - bar.clientWidth,
      flights: document.querySelectorAll('[data-face-flight]').length, log: v.clientHeight, bottom: v.scrollHeight - v.clientHeight - v.scrollTop < 2, jump: !!q('[data-flip-jump]') }); })()`);
const TITLE = `document.querySelector('.talk .room .title')`;
/** 누른 직후부터 프레임마다 — 날고 있는 얼굴의 크기 · 남은 원본의 보임 */
const flight = () =>
  evj(`(async () => { const out = []; ${TITLE}.click(); const t0 = performance.now();
    while (performance.now() - t0 < 420) { await new Promise((r) => requestAnimationFrame(r));
      const f = document.querySelector('[data-face-flight]'); const real = document.querySelectorAll('.talk [data-faces] [data-face]');
      out.push({ w: f ? Math.round(f.getBoundingClientRect().width) : null, seen: f ? [...real].filter((e) => getComputedStyle(e).visibility !== 'hidden').length : 0 }); }
    return JSON.stringify(out); })()`);

const dock = async ({ remote, width, height, mobile = false }) => {
  await bootPage({ remote, width, height, mobile });
  errors.length = 0;
  await seed();
  if (mobile) await ev(`(async () => ((await ${importApp("app/mobile-sheets.svelte.ts")}).openMobileChat(), 1))()`);
  else await ev(`(async () => ((await ${CHAT}).toggleChatDock(), 1))()`);
  // 사람 목록은 부팅 때 빈 채로 읽혔다 — 씨앗을 넣은 뒤 다시
  await ev(`(async () => { const m = await ${importApp("app/side-chat-personas.svelte.ts")}; await m.loadPersonas(); document.head.insertAdjacentHTML('beforeend', '<style>.toasts{display:none!important}</style>'); return 1; })()`);
  await waitFor(`document.querySelectorAll('.talk .rooms .row button').length > 0`, 6000);
};

await dock({ remote: false, width: 1280, height: 860 });
await openRoom("g3");
const shut = await head();
check("① 처음은 접힘 — 무대 · 줄 없음 · 얼굴 셋 · 맨 아래", [shut.expanded, shut.stage, shut.rounds, shut.faces, shut.more, shut.bottom, shut.over], ["false", false, false, 3, null, true, 0]);
await shot("talk-head-shut.png");

let seen = await flight();
const mids = seen.map((x) => x.w).filter((w) => w !== null);
check("② 얼굴이 작은 자리에서 큰 자리로 난다", [mids[0] < 34, mids.at(-1) >= 42, mids.every((w, i) => i === 0 || w >= mids[i - 1])], [true, true, true]);
check("② 나는 동안 원본은 안 보인다", Math.max(...seen.map((x) => x.seen)), 0);
await sleep(200);
const open = await head();
check("② 펼침 — 무대 · 자동 대화 줄 · 머리줄 얼굴 없음 · 사본 없음", [open.expanded, open.stage, open.rounds, open.faces, open.flights], ["true", true, true, 0, 0]);
check("② 펼쳐도 대화는 맨 아래 · [맨 아래로] 안 뜸", [open.bottom, open.jump, shut.log - open.log > 100], [true, false, true]);
console.log("대화 높이", shut.log, "→", open.log);
await shot("talk-head-open.png");
const LIMIT = `document.querySelector('.talk .rounds [role="combobox"]')`;
const limitList = () => evj(`(() => { const l = document.querySelector('.talk .rounds [role="listbox"]'); if (!l) return 'null'; const r = l.getBoundingClientRect(); const rows = [...l.querySelectorAll('[role="option"]')];
  const cur = l.querySelector('[aria-selected="true"]'), c = cur.getBoundingClientRect(); const hit = (x, y) => l.contains(document.elementFromPoint(x, y));
  return JSON.stringify({ rows: rows.length, cur: cur.textContent.trim(), inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
    seen: [hit(c.left + 4, c.top + 4), hit(r.left + 12, r.top + 12), hit(r.right - 12, r.bottom - 12)] }); })()`);
const LIST_OK = (cur) => ({ rows: 12, cur, inside: true, seen: [true, true, true] });
check("② 기본 select 없음", await ev(`document.querySelectorAll('.talk select').length`), 0);
await clickAt(LIMIT);
await sleep(300);
check("② 라운드 목록 — 열두 줄 · 6 이 골라짐 · 안 잘림", await limitList(), LIST_OK("6"));
await shot("talk-head-rounds.png");
await press("Escape");
await sleep(200);
check("② Esc — 목록만 닫히고 방은 그대로", [await limitList(), (await head()).expanded, await ev(`document.activeElement === ${LIMIT}`)], [null, "true", true]);
await clickAt(LIMIT);
await ev(`(document.querySelector('.talk .rounds [data-value="8"]').scrollIntoView({ block: 'nearest' }), 1)`); // 목록 안에서만 구른다
await sleep(150);
await clickAt(`document.querySelector('.talk .rounds [role="option"][data-value="8"]')`);
await sleep(300);
check("② 8 을 고르면 저장되고 라벨이 바뀐다", [(await callsOf("side_chat_room_update")).at(-1), await limitList(), await ev(`${LIMIT}.textContent.trim()`), await ev(`document.querySelector('.talk .rounds').textContent.includes('/ 8')`)],
  [{ roomId: "g3", autoDiscuss: { enabled: false, maxRounds: 8 } }, null, "8", true]);
seen = await flight();
check("② 접기 — 큰 얼굴이 작아지고 원본은 안 보인다", [seen[0].w > 34, Math.max(...seen.map((x) => x.seen))], [true, 0]);
await sleep(200);
check("② 접으면 처음 모양 그대로", await head(), shut);
await ev(`(async () => { ${TITLE}.click(); await new Promise((r) => setTimeout(r, 70)); ${TITLE}.click(); await new Promise((r) => setTimeout(r, 70)); ${TITLE}.click(); return 1; })()`);
await sleep(600);
const thrice = await head();
check("② 빠르게 세 번 → 펼침 · 찌꺼기 없음", [thrice.expanded, thrice.stage, thrice.flights, await ev(`document.querySelectorAll('.talk .stage').length`), await ev(`[...document.querySelectorAll('.talk [data-face]')].every((e) => getComputedStyle(e).visibility === 'visible')`)], ["true", true, 0, 1, true]);

await openRoom("g8");
check("③ 다른 방도 펼친 채로", (await head()).expanded, "true");
await clickAt(TITLE);
await sleep(400);
await openRoom("g3");
check("③ 다른 방도 접힌 채로", (await head()).expanded, "false");

await openRoom("g2");
const width = (px) => ev(`(async () => ((await ${CHAT}).setChatDockWidth(${px}), 1))()`);
await width(320);
await sleep(300);
let h = await head();
check("④ 둘 · 한글 제목 — 폭 320 에서 온전", [h.faces, h.cut, h.over, (await ev(`document.querySelector('.talk').clientWidth`)) <= 320], [2, false, 0, true]);
await shot("talk-head-korean.png");
await clickAt(`document.querySelector('.talk .room > .bar [aria-haspopup="menu"]')`);
await clickAt(`[...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((e) => e.textContent.trim() === '캐릭터 관리')`);
await sleep(300);
check("④ ⋯ › 캐릭터 관리 → 고르는 창", await ev(`document.querySelectorAll('.talk [role="dialog"] .choices input').length`), 8);
await ev(`([...document.querySelectorAll('.talk [role="dialog"] .btn-ghost')][0].click(), 1)`);
await width(380);

await openRoom("g8");
h = await head();
check("④ 여덟 명 · 쉬는 중 — 얼굴 셋 +5", [h.faces, h.more, h.stop, h.plus, h.cut], [3, "+5", null, false, false]);
await shot("talk-head-eight.png");
await status("g8", { "p-5": { status: "running" } }, 3);
h = await head();
check("④ 자동 대화 중 — 얼굴 둘 +6 · 3/12 · 제목 온전", [h.faces, h.more, h.stop, h.plus, h.cut, h.over], [2, "+6", "3/12", false, false, 0]);
check("④ 가려진 사람이 말하면 나온다", await ev(`document.querySelector('.talk [data-face][data-status="running"]')?.dataset.face ?? null`), "g8-p-5");
await shot("talk-head-running.png");
await clickAt(`document.querySelector('.talk .stop')`);
check("④ [중지] → 그 방을 멈춘다", await ev(`window.__stopped ?? null`), "g8");
await status("g8", { "p-5": { status: "idle" }, "p-0": { status: "permission" } }, 3);
await shot("talk-head-permission.png");

await openRoom("d1");
h = await head();
check("⑤ 1:1 — 얼굴 하나", [h.faces, h.more, h.stop, h.plus], [1, null, null, false]);
await status("d1", { "p-0": { status: "running" } });
h = await head();
check("⑤ 1:1 턴 중 — [중지]", [h.stop, h.plus, h.cut], ["중지", false, false]);
await shot("talk-head-direct.png");
await clickAt(TITLE);
await sleep(400);
await clickAt(`document.querySelector('.talk .stage .person')`);
check("⑤ 펼친 무대의 캐릭터 정보가 열린다", await ev(`!!document.querySelector('.talk .details')`), true);
await ev(`(${TITLE}.click(), 1)`); // 정보 상자가 머리줄을 덮는다
await sleep(400);
check("⑤ 접으면 정보 상자도 닫힌다", await ev(`!!document.querySelector('.talk .details')`), false);
check("⑦ 콘솔 오류 0 · Svelte 경고 0", [errors, svelteWarnings.filter((w) => w.includes("talk"))], [[], []]);

await dock({ remote: true, width: 390, height: 844, mobile: true });
await openRoom("g8");
await status("g8", { "p-1": { status: "running" } }, 12);
h = await head();
const small = await evj(`JSON.stringify([...document.querySelectorAll('.talk .room > .bar button')].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44 || r.right > innerWidth).length)`);
check("⑥ 폰 — 누르는 대상 44px · 넘침 없음", [small, h.over], [0, 0]);
check("⑥ 폰 · 자동 대화 중 — 말하는 얼굴 하나 · 제목 온전", [h.faces, h.more, h.stop, h.cut], [1, null, "12/12", false]);
await shot("talk-head-phone.png");
await clickAt(TITLE);
await sleep(400);
await shot("talk-head-phone-open.png");
await clickAt(LIMIT);
await sleep(300);
check("⑥ 폰 — 라운드 목록이 화면 안에 온전 · 손잡이 44px", [await limitList(), await ev(`${LIMIT}.getBoundingClientRect().height >= 44`)], [LIST_OK("12"), true]);
await shot("talk-head-phone-rounds.png");
await press("Escape");
await sleep(200);
await clickAt(TITLE);
await openRoom("d1");
await status("d1", { "p-0": { status: "running" } });
h = await head();
check("⑥ 폰 1:1 턴 중 — 제목 온전 · 넘침 없음", [h.stop, h.plus, h.cut, h.over], ["중지", false, false, 0]);
await shot("talk-head-phone-direct.png");
check("⑦ 폰 콘솔 오류 0", errors, []);
done();
