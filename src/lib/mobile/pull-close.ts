// 아래에서 올라온 시트를 끌어내려 닫기(`MobileSheet` · `ShareSheet`). 안쪽 목록이 맨 위에 있을 때만 시트가 움직이고, 아니면 목록이 스크롤한다.
// `translate` 만 쓴다 — 나가는 움직임(`motion.ts` 의 `sheetOut`)은 `transform` 이라 끌던 자리에서 이어진다.

import { swipeCommits } from "$lib/mobile/tile-swipe";

const SLOP = 8;
const BACK_MS = 200;
const SPEED_WINDOW_MS = 100;

/** 손가락 아래의 목록이 위로 더 올라갈 수 있나 */
function scrolledDown(target: EventTarget | null, root: Element): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

export function pullClose(node: HTMLElement, onclose: () => void): { update: (fn: () => void) => void; destroy: () => void } {
  let close = onclose;
  let press: { x: number; y: number; target: EventTarget | null } | null = null;
  let pull: { y0: number; dy: number; height: number; samples: { y: number; at: number }[] } | null = null;

  const back = () => {
    const now = node.style.translate;
    if (now === "") return;
    node.style.translate = "";
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.animate([{ translate: now }, { translate: "0 0" }], { duration: reduced ? 0 : BACK_MS, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  };
  const onStart = (ev: TouchEvent) => {
    press = null;
    if (ev.touches.length !== 1) {
      pull = null;
      back();
      return;
    }
    const p = ev.touches[0];
    press = { x: p.clientX, y: p.clientY, target: ev.target };
  };
  const onMove = (ev: TouchEvent) => {
    const t = ev.touches[0];
    if (press) {
      const dx = t.clientX - press.x;
      const dy = t.clientY - press.y;
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      const mine = ev.cancelable && dy > Math.abs(dx) && !scrolledDown(press.target, node);
      press = null;
      if (!mine) return;
      pull = { y0: t.clientY, dy: 0, height: node.getBoundingClientRect().height, samples: [] };
    }
    if (!pull) return;
    if (ev.cancelable) ev.preventDefault();
    const at = performance.now();
    pull.dy = Math.max(0, t.clientY - pull.y0);
    pull.samples = [...pull.samples.filter((s) => at - s.at <= SPEED_WINDOW_MS), { y: t.clientY, at }];
    // % — 원격의 UI 크기(루트 CSS zoom)에서는 화면 좌표와 CSS px 가 다르다
    node.style.translate = `0 ${(pull.dy / pull.height) * 100}%`;
  };
  const onEnd = (ev: TouchEvent) => {
    press = null;
    const p = pull;
    pull = null;
    if (!p) return;
    const now = performance.now();
    const s = p.samples.filter((v) => now - v.at <= SPEED_WINDOW_MS);
    const span = s.length < 2 ? 0 : s[s.length - 1].at - s[0].at;
    const speed = span > 0 ? (s[s.length - 1].y - s[0].y) / span : 0;
    if (ev.type !== "touchend" || p.dy === 0 || !swipeCommits(p.dy, p.height, speed)) return back();
    close();
    // 부르는 쪽이 닫지 않았으면(나가는 움직임이 `inert` 를 세운다) 제자리로
    requestAnimationFrame(() => {
      if (node.isConnected && !node.inert) back();
    });
  };
  node.addEventListener("touchstart", onStart, { passive: true });
  node.addEventListener("touchmove", onMove, { passive: false });
  node.addEventListener("touchend", onEnd, { passive: true });
  node.addEventListener("touchcancel", onEnd, { passive: true });
  return {
    update: (fn) => (close = fn),
    destroy: () => {
      node.removeEventListener("touchstart", onStart);
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
      node.removeEventListener("touchcancel", onEnd);
    },
  };
}
