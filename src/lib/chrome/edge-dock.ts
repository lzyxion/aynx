// 창 끝 독(`Dock.svelte` · `ChatDock.svelte`)의 가장자리 호버로 열기.
// 시작 화면의 표시 띠에서 마우스로 살펴볼 때만 자동으로 접는다. 기존 창 끝 호버는 Esc · 바깥 누르기로 닫는다.
import {
  EDGE_AFTER_CLOSE,
  EDGE_DWELL_MS,
  EDGE_IDLE,
  edgeHoverDue,
  edgeHoverMove,
  inEdgeStrip,
  sideEdgeStrip,
  type EdgeHover,
  type EdgeRect,
} from "$lib/dock";

export interface EdgeDockHost {
  side(): "left" | "right";
  /** 이 독이 이미 열렸거나 모달 · 가림막 · 모바일 배치다 */
  blocked(): boolean;
  open(): void;
  previewPanel(): HTMLElement | null;
  closePreview(): void;
}

export function createEdgeHover(h: EdgeDockHost) {
  /** 창 크기 · 제목줄 높이 · 독 쪽이 바뀌면 버린다(`forgetStrip`) */
  let strip: EdgeRect | null = null;
  let edge: EdgeHover = EDGE_IDLE;
  let edgeTimer: ReturnType<typeof setTimeout> | null = null;

  let overHint = false;
  let preview = false;
  let leaveTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelLeave(): void {
    if (leaveTimer !== null) clearTimeout(leaveTimer);
    leaveTimer = null;
  }

  // 누르거나 입력한 순간부터는 평소처럼 유지한다. 끌기 · 메뉴 · 입력 도중 포커스를 빼앗지 않는다.
  function keepOpen(): void {
    preview = false;
    cancelLeave();
  }

  function leavePreview(): void {
    if (!preview || leaveTimer !== null) return;
    leaveTimer = setTimeout(() => {
      keepOpen();
      if (h.previewPanel()) h.closePreview();
    }, 220);
  }

  function forgetStrip(): void {
    strip = null;
  }

  function chromeTop(): number {
    return document.querySelector(".titlebar")?.getBoundingClientRect().bottom ?? 0;
  }

  function stripNow(): EdgeRect {
    strip ??= sideEdgeStrip(h.side(), { width: window.innerWidth, height: window.innerHeight }, chromeTop());
    return strip;
  }

  /** DOM 을 훑으니 띠 안일 때만 부른다 */
  function edgeAllowed(): boolean {
    if (h.blocked()) return false;
    // 호버 카드가 떠 있는 동안도 열지 않는다 — 카드를 보러 온 손이다
    return document.querySelector(".menu-backdrop, [role='menu'], .hcard") === null;
  }

  /** 창 끝에 겹치는 상태바와 알림을 가리킬 때는 독을 열지 않는다. */
  function onStatusControl(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(".statusbar button, .statusbar [data-signal], .hcard, .toast") !== null;
  }

  function clearEdgeTimer(): void {
    if (edgeTimer !== null) clearTimeout(edgeTimer);
    edgeTimer = null;
  }

  function setEdge(next: EdgeHover): void {
    if (next === edge) return;
    edge = next;
    clearEdgeTimer();
    if (edge.since === null) return;
    edgeTimer = setTimeout(() => {
      edgeTimer = null;
      if (!edgeHoverDue(edge, performance.now()) || !edgeAllowed()) return;
      edge = EDGE_AFTER_CLOSE; // 연 순간부터 띠를 한 번 벗어나야 다시 센다(닫은 뒤 도로 열리지 않게)
      h.open();
      preview = overHint && !!h.previewPanel();
    }, EDGE_DWELL_MS);
  }

  function onEdgePointer(ev: PointerEvent): void {
    if (ev.pointerType === "touch") return;
    if (preview) {
      const panel = h.previewPanel();
      if (!panel || ev.buttons) keepOpen();
      else {
        // 독과 창 끝 사이 여백도 포함한다. 열리는 중에는 transform 전 너비를 쓴다.
        const x = h.side() === "left" ? ev.clientX : window.innerWidth - ev.clientX;
        const inset = h.side() === "left" ? panel.offsetLeft : panel.offsetParent?.clientWidth
          ? panel.offsetParent.clientWidth - panel.offsetLeft - panel.offsetWidth : 0;
        if (x <= panel.offsetWidth + inset + 12) cancelLeave();
        else leavePreview();
      }
    }
    overHint = ev.target instanceof Element && ev.target.getAttribute("data-dock-hint") === h.side();
    const inStrip = overHint || (inEdgeStrip(stripNow(), ev.clientX, ev.clientY) && !onStatusControl(ev.target));
    setEdge(edgeHoverMove(edge, { inStrip, allowed: inStrip && edgeAllowed(), buttons: ev.buttons }, performance.now()));
  }

  function onEdgeLeaveWindow(ev: PointerEvent): void {
    if (ev.relatedTarget === null) {
      resetEdge();
      leavePreview();
    }
  }

  function resetEdge(): void {
    setEdge(EDGE_IDLE);
  }

  /** 독이 열리거나 닫힐 때마다 부른다 — 커서 아래에서 닫힌 독이 도로 열리지 않게 */
  function afterClose(): void {
    if (!h.previewPanel()) keepOpen();
    // 첫 마운트나 커서가 이미 밖에 있을 때는 다음 진입을 막지 않는다.
    if (edge !== EDGE_IDLE) setEdge(EDGE_AFTER_CLOSE);
  }

  /** 캡처 단계다 — 아래 화면(타일 · 끌기 손잡이)이 움직임의 전파를 끊어도 판정은 받는다 */
  function attach(): () => void {
    window.addEventListener("pointerdown", keepOpen, true);
    window.addEventListener("keydown", keepOpen, true);
    window.addEventListener("dragstart", keepOpen, true);
    window.addEventListener("pointermove", onEdgePointer, { passive: true, capture: true });
    window.addEventListener("pointerup", onEdgePointer, { passive: true, capture: true });
    window.addEventListener("pointerout", onEdgeLeaveWindow, { passive: true });
    window.addEventListener("blur", resetEdge);
    window.addEventListener("resize", forgetStrip);
    return () => {
      keepOpen();
      window.removeEventListener("pointerdown", keepOpen, true);
      window.removeEventListener("keydown", keepOpen, true);
      window.removeEventListener("dragstart", keepOpen, true);
      window.removeEventListener("pointermove", onEdgePointer, true);
      window.removeEventListener("pointerup", onEdgePointer, true);
      window.removeEventListener("pointerout", onEdgeLeaveWindow);
      window.removeEventListener("blur", resetEdge);
      window.removeEventListener("resize", forgetStrip);
      clearEdgeTimer();
    };
  }

  return { attach, forgetStrip, afterClose };
}

export type EdgeHoverController = ReturnType<typeof createEdgeHover>;
