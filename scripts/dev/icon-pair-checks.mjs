// 원격 AI 타일의 겹친 로고(`PaneIcon` 의 `.pair`) — 쉴 때 겹치고, 진짜 포인터를 올리면 나란히 벌어지고, 나가면 다시 겹친다.
// 하네스가 불러 쓴다. `sel` = 로고 쌍을 품은 자리(머리줄 · 탭)의 선택자.
export async function checkIconPair({ ev, send, sleep, check, sel, label, shot = async () => {} }) {
  const q = `document.querySelector('${sel} [data-pane-icon-pair]')`;
  const read = async () =>
    JSON.parse(await ev(`(() => { const p = ${q}; if (!p) return 'null'; const d = [...p.children].map((e) => e.getBoundingClientRect());
      return JSON.stringify({ n: d.length, gap: Math.round((d[1].left - d[0].right) * 10) / 10, w: d[0].width, x: d[0].left, y: d[0].top + d[0].height / 2,
        filled: [...p.children].every((e) => !!e.querySelector('svg, img, .emoji')), cut: getComputedStyle(p.children[0]).maskImage.includes('radial-gradient') }); })()`));
  const move = async (x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, buttons: 0, button: "none" });
  };
  await move(640, 420); // 왼쪽 끝은 독이 열린다
  await sleep(350);
  const rest = await read();
  check(`${label} — 로고 둘(AI · 호스트)이 겹쳐 선다`, [rest?.n, rest?.gap, rest?.filled, rest?.cut], [2, -6, true, true]);
  if (!rest) return;
  await shot("rest");
  await ev(`(() => { window.__pair = []; const t0 = performance.now(); const t = () => { const d = [...(${q}?.children ?? [])].map((e) => e.getBoundingClientRect()); if (d.length === 2) window.__pair.push(d[1].left - d[0].right);
    if (performance.now() - t0 < 600) requestAnimationFrame(t); }; t(); return 1; })()`);
  await move(rest.x + rest.w / 2, rest.y);
  await sleep(700);
  const open = await read();
  const mid = JSON.parse(await ev(`JSON.stringify(window.__pair.filter((g) => g > -5.5 && g < 1.5).length)`));
  check(`${label} — 올리면 나란히(벌어지는 동안 이어 움직인다)`, [open?.gap, open?.x === rest.x, mid > 1], [2, true, true]);
  await shot("hover");
  await move(640, 420);
  await sleep(450);
  check(`${label} — 나가면 다시 겹친다`, (await read())?.gap, -6);
}
