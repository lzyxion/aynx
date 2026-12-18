// 헤드리스 검증 — **사이드 채팅 입력 칸의 @멘션 칩**(`pane/ChatComposer` 의 `marks` · 칸 뒤 판). 스텁 · 도우미는 `chat-tile-kit.mjs`.
// ① 칸 뒤 판이 칸과 같은 자리 · 크기 · 패딩 · 글꼴 ② 여러 줄 · 스크롤에서도 같은 스크롤 위치
// ③ 가운데 시각 줄(`chat/talk/time-marks`) — 지난 날은 년 · 월 · 일까지 · 비슷한 시각은 생략 · 답하는 중은 글 없이 점 셋 ④ 콘솔 오류 0
//
//   node scripts/dev/run-harness.mjs mention-chip-harness.mjs <outdir> --size 1280x860
import { bootPage, check, done, errors, ev, evj, importApp, shot, sleep, waitFor } from "./chat-tile-kit.mjs";

const CHAT = importApp("app/chat-dock.svelte.ts");
const ROOMS = importApp("app/side-chat-rooms.svelte.ts");

await bootPage({ remote: false, width: 1280, height: 860 });
errors.length = 0;
await ev(`(() => {
  const personas = ['총괄', '리뷰어'].map((name, i) => ({ id: 'p-' + i, name, cli: ['claude', 'codex'][i], icon: ['claude', 'codex'][i], roleTag: '', defaultAssistant: i === 0 }));
  const room = { room: { id: 'g2', title: '멀티 캐릭터 논의', kind: 'group', createdAt: 1, updatedAt: 2, linkedTiles: [], unreadCount: 0, lastPreview: '', autoDiscuss: { enabled: false, maxRounds: 6 },
    members: personas.map((p) => ({ personaId: p.id, chatId: 'g2-' + p.id, cli: p.cli, model: null, effort: null })) },
    round: { activeRound: 0, stopped: false }, queued: 0, memberStatuses: { 'p-1': { status: 'running' } } };
  const d = new Date(), y = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 23, 26).getTime(), t = Date.now() - 60_000;
  const p0 = { kind: 'persona', personaId: 'p-0', name: '총괄', icon: 'claude', roleTag: '' };
  const msg = (seq, ts, text, sender) => ({ id: 'm' + seq, seq, ts, kind: 'text', text, sender, mentions: [], dispatch: null, tileRef: null });
  const messages = [msg(1, y, '@총괄 안녕', { kind: 'user' }), msg(2, y + 20_000, '안녕하세요.', p0), msg(3, t, '@총괄 @리뷰어 인사해', { kind: 'user' }), msg(4, t + 5_000, '@리뷰어 반가워요.', p0)];
  window.__answers = { side_chat_personas_list: personas, side_chat_room_list: () => ({ rooms: [room] }), side_chat_room_get: () => ({ ...room, messages }) };
  return true;
})()`);
await ev(`(async () => ((await ${CHAT}).toggleChatDock(), 1))()`);
await ev(`(async () => { const m = await ${importApp("app/side-chat-personas.svelte.ts")}; await m.loadPersonas(); document.head.insertAdjacentHTML('beforeend', '<style>.toasts{display:none!important}</style>'); return 1; })()`);
await waitFor(`document.querySelectorAll('.talk .rooms .row button').length > 0`, 6000);
await ev(`(async () => { await (await ${ROOMS}).openRoom('g2'); return 1; })()`);
await waitFor(`!!document.querySelector('.talk .room [data-flip-input]')`, 5000);
await sleep(400);

const type = (text) =>
  ev(`(() => { const el = document.querySelector('.talk .room [data-flip-input]'); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
const geo = () =>
  evj(`(() => { const el = document.querySelector('.talk .room [data-flip-input]'); const b = document.querySelector('.talk .room [data-flip-backdrop]');
    if (!b) return JSON.stringify(null);
    const r = (e) => { const x = e.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.top), Math.round(el.clientWidth), Math.round(e.clientHeight)]; };
    const cs = (e) => { const c = getComputedStyle(e); return [c.paddingTop, c.paddingRight, c.paddingBottom, c.paddingLeft, c.fontSize, c.lineHeight, c.fontFamily.slice(0, 20), c.letterSpacing]; };
    const tr = el.getBoundingClientRect(), br = b.getBoundingClientRect();
    return JSON.stringify({ dx: Math.round(br.left - tr.left), dy: Math.round(br.top - tr.top), dw: Math.round(b.clientWidth - el.clientWidth), dh: Math.round(b.clientHeight - el.clientHeight),
      pad: JSON.stringify(cs(el)) === JSON.stringify(cs(b)), csT: cs(el), csB: cs(b), scroll: [el.scrollTop, b.scrollTop], top: b.style.top, left: b.style.left, offs: [el.offsetTop, el.offsetLeft, el.offsetParent?.className] }); })()`);

await type("@총괄 @리뷰어");
await sleep(300);
const one = await geo();
console.log(JSON.stringify(one));
check("① 칸 뒤 판이 칸과 같은 자리 · 크기 · 패딩 · 글꼴", one && [one.dx, one.dy, one.dw, one.dh, one.pad], [0, 0, 0, 0, true]);
await shot("mention-chip-one.png");

await type(Array.from({ length: 12 }, (_, i) => `줄 ${i + 1} @리뷰어 확인`).join("\n"));
await sleep(300);
await ev(`(() => { const el = document.querySelector('.talk .room [data-flip-input]'); el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); return 1; })()`);
await sleep(300);
const many = await geo();
console.log(JSON.stringify(many));
check("② 여러 줄 · 스크롤 — 자리 · 스크롤 위치 같음", many && [many.dx, many.dy, many.dw, many.scroll[0] === many.scroll[1]], [0, 0, 0, true]);
await shot("mention-chip-many.png");

const when = await evj(`JSON.stringify({ marks: [...document.querySelectorAll('.talk .room time.when')].map((e) => e.textContent), typing: document.querySelector('.talk .room .typing')?.textContent ?? null, dots: document.querySelectorAll('.talk .room .typing i').length })`);
console.log(JSON.stringify(when));
check("③ 시각 줄 둘(어제는 년 · 월 · 일까지) · 점 셋만", [when.marks.length, /\d{4}/.test(when.marks[0] ?? ""), /\d{4}/.test(when.marks[1] ?? ""), when.typing, when.dots], [2, true, false, "", 3]);
await ev(`(() => { document.querySelector('.talk .room [data-flip-input]').value = ''; document.querySelector('.talk .room [data-flip-input]').dispatchEvent(new Event('input', { bubbles: true })); const s = document.querySelector('.talk .room .scroll'); s.scrollTop = 0; return 1; })()`);
await sleep(300);
await shot("mention-chip-times.png");

check("④ 콘솔 오류 0", errors, []);
done();
