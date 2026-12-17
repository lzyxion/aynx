/**
 * 구성원 얼굴이 무대(`data-faces="stage"`)와 제목 옆(`head`) 사이를 난다.
 * 무대는 가로 스크롤이고 접히는 동안 높이도 잘려서, 제자리에서 움직이면 밖이 안 보인다 — 사본을 방 위에 띄운다.
 */
import { ACCORDION_MS } from "$lib/browser/tree-accordion";

const TIMING = { duration: ACCORDION_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

const facesIn = (root: HTMLElement, where: "stage" | "head") =>
  [...root.querySelectorAll<HTMLElement>(`[data-faces="${where}"] [data-face]`)];

const titleOf = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-room-title]");

/** 지금 보이는 얼굴 · 제목(빈 키)의 자리. 바꾸기 **전에** 잰다 */
export function faceRects(root: HTMLElement): Map<string, DOMRect> {
  // 접는 도중에는 사라지는 무대도 아직 남아 있다
  const head = facesIn(root, "head");
  const rects = new Map((head.length ? head : facesIn(root, "stage")).map((el) => [el.dataset.face!, el.getBoundingClientRect()]));
  const title = titleOf(root);
  if (title) rects.set("", title.getBoundingClientRect());
  return rects;
}

export function flyFaces(root: HTMLElement, from: ReadonlyMap<string, DOMRect>, to: "stage" | "head"): void {
  for (const old of root.querySelectorAll("[data-face-flight]")) old.remove();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const base = root.getBoundingClientRect();
  const title = titleOf(root);
  const was = from.get("");
  if (title && was) {
    title.animate([{ transform: `translateX(${was.left - title.getBoundingClientRect().left}px)` }, { transform: "none" }], TIMING);
  }
  const leaving = new Map(facesIn(root, to === "stage" ? "head" : "stage").map((el) => [el.dataset.face, el]));
  for (const el of facesIn(root, to)) {
    const a = from.get(el.dataset.face!);
    const b = el.getBoundingClientRect();
    const face = el.firstElementChild;
    if (!a || !b.width || !face) continue;
    const copy = document.createElement("span");
    copy.dataset.faceFlight = "";
    copy.setAttribute("aria-hidden", "true");
    copy.append(face.cloneNode(true));
    copy.style.cssText = `position:absolute;z-index:3;pointer-events:none;transform-origin:0 0;left:${b.left - base.left}px;top:${b.top - base.top}px`;
    root.append(copy);
    // 애니메이션으로 가린다 — 도중에 다시 눌러 사본이 지워져도 가린 값이 남지 않는다
    for (const real of [el, leaving.get(el.dataset.face)]) real?.animate([{ visibility: "hidden" }, { visibility: "hidden" }], TIMING);
    const shift = `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`;
    copy.animate([{ transform: shift }, { transform: "none" }], TIMING).onfinish = () => copy.remove();
  }
}
