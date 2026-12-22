/**
 * 타일의 정지 사본 — 닫히는 타일의 유령(`spawnTileGhost`)과 본문만 갈아 끼울 때 덮는 사본(`coverBody` — 언제 걷는지는 `tile-swap.ts`).
 * 닫히는 타일의 유령 — 진짜 상자는 붙잡지 않는다: 상자가 살아 있으면 `<Terminal>` 도 살고, 그 언마운트가 곧 세션 종료다.
 * - 복제의 선택자(`id` · `data-*`)를 걷는다 — 하네스 · `tabLayers` 가 진짜로 착각하지 않게.
 * - xterm WebGL 은 `preserveDrawingBuffer` 끔이라 캔버스 복사가 투명으로 올 수 있다 — 판(`--term-bg-fill`)이 비쳐 빈 터미널 바탕으로 보인다.
 */

import { TILE_EXIT_MS } from "$lib/layout-anim.svelte.js";
import type { SwapCover } from "$lib/pane/tile-swap";

/** 다시 읽어 들이거나(네트워크 · 재생) 그림이 아닌 것 */
const DROP = "iframe, webview, object, embed, video, audio, script";

export function spawnTileGhost(box: HTMLElement, layer: HTMLElement): HTMLElement | null {
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  if (w === 0 || h === 0) return null;
  const ghost = box.cloneNode(true) as HTMLElement;
  for (const el of ghost.querySelectorAll(DROP)) el.remove();
  copyCanvases(box, ghost);
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) stripSelectors(el);
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.cssText = `left:${box.offsetLeft}px;top:${box.offsetTop}px;width:${w}px;height:${h}px;pointer-events:none;transition:none`;
  layer.appendChild(ghost);
  const fade = glassFade(ghost) ? "--tile-in" : "opacity";
  const anim = ghost.animate(
    [
      { [fade]: 1, transform: "scale(1)" },
      { [fade]: 0, transform: "scale(0.85)" },
    ],
    // cubicIn 은 쓰지 않는다 — 짧은 길이에서 앞부분이 서 있는 것처럼 굼떴다
    { duration: TILE_EXIT_MS, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" },
  );
  anim.onfinish = () => ghost.remove();
  anim.oncancel = () => ghost.remove();
  return ghost;
}

/**
 * 글래스 재질의 크롬 타일은 `opacity` 대신 `--tile-in` 으로 페이드한다 — 상자의 `opacity` 는 배경 뿌리라 그동안 흐림 판이 뒤를 못 보고 빈다.
 * `--tile-in` 은 `PaneHost` 의 `.glass-tile` 규칙이 겹마다 곱한다.
 */
export function glassFade(box: Element): boolean {
  return box.classList.contains("glass-tile") && document.documentElement.dataset.material === "glass";
}

/** 모양이 걸린 표식 — 덮는 사본은 옛 화면과 똑같아야 한다 */
const LOOK_ATTRS: ReadonlySet<string> = new Set(["data-tone", "data-tight", "data-ai-tone"]);

/**
 * 타일 본문을 제 자리에서 덮는다 — 사본은 같은 상자 안 형제라 상자가 줄면 함께 줄고, 상자가 사라지면 함께 사라진다.
 * 새 본문은 `visibility` 가 아니라 `opacity` 로 감춘다 — 감춘 동안에도 입력 칸이 포커스를 받아야 하고, 글래스 재질에서는 사본의 바탕이
 * 투명이라 감추지 않으면 두 본문이 겹쳐 보인다. 누름은 사본을 지나 새 본문에 닿는다.
 */
export function coverBody(body: HTMLElement): SwapCover | null {
  if (body.offsetWidth === 0 || body.offsetHeight === 0) return null;
  const cover = body.cloneNode(true) as HTMLElement;
  const from = [...body.querySelectorAll<HTMLElement>("*")];
  const to = [...cover.querySelectorAll<HTMLElement>("*")];
  // 밑에서 잰 거리로 맞춘다 — 폭이 줄어 줄이 다시 접혀도 보던 끝이 그대로다
  const scrolled = from.flatMap((el, i) =>
    el.scrollTop > 0 ? [{ el: to[i], below: el.scrollHeight - el.clientHeight - el.scrollTop }] : [],
  );
  copyCanvases(body, cover);
  from.forEach((el, i) => {
    if (el instanceof HTMLImageElement && el.currentSrc.startsWith("blob:")) freezeImage(el, to[i]);
  });
  for (const svg of cover.querySelectorAll<SVGElement>("svg[data-flip-outline]")) stretchOutline(svg);
  for (const el of cover.querySelectorAll(DROP)) el.remove();
  for (const el of [cover, ...cover.querySelectorAll("*")]) stripSelectors(el, LOOK_ATTRS, el.closest("svg") !== null);
  cover.setAttribute("aria-hidden", "true");
  cover.inert = true;
  cover.style.pointerEvents = "none";
  cover.style.overflow = "hidden";
  body.after(cover);
  // 사본이 붙으며 다시 시작한 등장 애니메이션은 끝 모양으로 — 도는 표시(끝이 없는 것)는 그대로 돈다
  for (const a of cover.getAnimations({ subtree: true })) {
    const end = a.effect?.getComputedTiming().endTime;
    if (typeof end === "number" && Number.isFinite(end)) a.finish();
  }
  const settle = () => {
    for (const s of scrolled) s.el.scrollTop = s.el.scrollHeight - s.el.clientHeight - s.below;
  };
  settle();
  const ro = new ResizeObserver(settle);
  for (const s of scrolled) ro.observe(s.el);
  body.style.opacity = "0";
  let rising: Animation | null = null;
  let hidden = true;
  const show = () => {
    if (!hidden) return;
    hidden = false;
    // 덮인 동안 기록 칸 밑에 줄이 서면(사람 필요 카드 등) 칸이 줄어 끝이 잘린다 — 보이기 직전에 끝으로 다시 앉힌다
    for (const el of body.querySelectorAll<HTMLElement>("[data-viewer-body]")) el.scrollTop = el.scrollHeight;
    body.style.opacity = "";
  };
  return {
    reveal(ms) {
      show();
      // 두 곡선을 엇갈려 가운데에서 옅어지지 않게 — 같은 글은 겹쳐도 그대로 보인다
      rising = body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: "ease-out" });
      cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-in", fill: "forwards" });
    },
    remove() {
      ro.disconnect();
      rising?.cancel();
      show();
      cover.remove();
    },
  };
}

/** 옛 본문이 내려가며 제 `blob:` 을 거둔다 — 사본의 `<img>` 는 다시 읽다 깨지므로 그려진 그대로를 캔버스로 바꾼다 */
function freezeImage(img: HTMLImageElement, copy: HTMLElement): void {
  if (!img.complete || img.naturalWidth === 0 || img.offsetWidth === 0) return;
  const cs = getComputedStyle(img);
  const scale = Math.min(1, (2 * Math.max(img.offsetWidth, img.offsetHeight)) / Math.max(img.naturalWidth, img.naturalHeight));
  const still = document.createElement("canvas");
  still.width = Math.max(1, Math.round(img.naturalWidth * scale));
  still.height = Math.max(1, Math.round(img.naturalHeight * scale));
  still.className = img.className;
  still.style.cssText = `width:${img.offsetWidth}px;height:${img.offsetHeight}px;box-sizing:border-box;display:${cs.display};object-fit:${cs.objectFit};border-radius:${cs.borderRadius}`;
  still.getContext("2d")?.drawImage(img, 0, 0, still.width, still.height);
  copy.replaceWith(still);
}

/** 입력 칸 윤곽(`ChatComposer`)은 잰 폭으로 그린 그림이라 사본에서는 다시 재지 않는다 — 상자를 따라 늘고 줄게 한다 */
function stretchOutline(svg: SVGElement): void {
  const w = svg.getAttribute("width");
  const h = svg.getAttribute("height");
  if (!w || !h) return;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.style.width = "calc(100% + 2px)";
}

/** `keepIds` = svg 안의 `id` — 마스크 · 그라데이션이 `url(#…)` 로 가리킨다 */
function stripSelectors(el: Element, keep: ReadonlySet<string> | null = null, keepIds = false): void {
  for (const name of [...el.getAttributeNames()]) {
    if (keep?.has(name) || (keepIds && name === "id")) continue;
    if (name === "id" || name === "tabindex" || name === "autofocus" || name === "name" || name.startsWith("data-")) {
      el.removeAttribute(name);
    }
  }
}

function copyCanvases(from: HTMLElement, to: HTMLElement): void {
  const src = from.querySelectorAll("canvas");
  const dst = to.querySelectorAll("canvas");
  src.forEach((c, i) => {
    const d = dst[i];
    if (!d || c.width === 0 || c.height === 0) return;
    try {
      d.getContext("2d")?.drawImage(c, 0, 0);
    } catch {
      // 오염된 캔버스 등 — 판만 남긴다
    }
  });
}
