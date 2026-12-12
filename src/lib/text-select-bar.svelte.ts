// 글 화면(채팅 타일 · 사이드 채팅 · 문서 타일 · 대화 기록 보기 · 프로듀서 대화)의 고른 글 — 폰 · 태블릿에서 브라우저 띠 대신 세우는 앱 띠(`term/TouchSelection.svelte`)의 자리와,
// "이 `contextmenu` 가 손가락에서 왔는가" 의 판정. 고르기 · 손잡이는 브라우저 것이다 — 여기서는 띠만 다룬다.
// 컴포넌트 초기화 중에 부른다(`$effect` 를 건다).
import { TOUCH_BAR_H } from "$lib/term/touch-select";
import { writeClipboard } from "$lib/clipboard";
import { toast } from "$lib/toast.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";

export interface TextSelectHost {
  /** 고를 수 있는 본문 — 선택이 이 밖에 걸치면 띠가 없다 */
  body(): HTMLElement | null;
  /** 띠를 그리는 상자(`position` 이 잡힌 조상) — 자리는 이 상자 기준이다 */
  box(): HTMLElement | null;
  /** 띠를 세울 때인가(폰 취급 · 이 면이 보이는 중) */
  on(): boolean;
}

const GAP = 8;
/** 브라우저의 손잡이가 선택 아래로 내려오는 높이 — 아래에 서는 띠가 이만큼 비킨다 */
const HANDLE_DROP = 28;
/** 손가락을 뗀 뒤 이 안에 온 `contextmenu` 는 그 손가락의 것이다 */
const TOUCH_MS = 800;
const MAX_TEXT = 64 * 1024;
/** 손가락 자리와 고른 글 사이에 봐주는 틈(px) */
const PICK_SLOP = 12;

export function createTextSelectBar(h: TextSelectHost) {
  /** 고른 글은 띠가 뜬 순간의 것을 쥔다 — 단추를 누르는 동안 선택이 풀려도 복사된다 */
  let bar = $state<{ text: string; top: number } | null>(null);
  let touchDown = false;
  let touchAt = -Infinity;

  /**
   * 선택이 본문에서 시작했고 한쪽 끝만 밖으로 나갔다 — 문서 타일에서 본문 머리 위로 끌면 끝이 본문을 감싼 스크롤 상자(`.body`)까지 간다.
   * 이것도 이 본문의 선택으로 친다(아니면 띠가 걷히고 `blockUnlocated` 도 빠져 브라우저 띠가 선다 — 2026-12-12 에뮬레이터에서 재현).
   */
  function spills(body: HTMLElement, sel: Selection): boolean {
    if (sel.isCollapsed || !sel.anchorNode || !sel.focusNode) return false;
    return body.contains(sel.anchorNode) !== body.contains(sel.focusNode);
  }

  function text(): string {
    const body = h.body();
    const sel = window.getSelection();
    if (!body || !sel || sel.isCollapsed || sel.rangeCount === 0) return "";
    const inside = body.contains(sel.getRangeAt(0).commonAncestorContainer);
    return inside || spills(body, sel) ? sel.toString().slice(0, MAX_TEXT) : "";
  }

  /** 본문 밖으로 나간 끝을 본문 가장자리로 당긴다 — 손가락을 뗀 뒤에만(끄는 중에 바꾸면 브라우저의 끌기와 다툰다) */
  function clampToBody(): void {
    const body = h.body();
    const sel = window.getSelection();
    const a = sel?.anchorNode;
    const f = sel?.focusNode;
    if (!body || !sel || !a || !f || !spills(body, sel)) return;
    const whole = document.createRange();
    whole.selectNodeContents(body);
    const edge = (node: Node, offset: number) => (whole.comparePoint(node, offset) < 0 ? 0 : body.childNodes.length);
    if (body.contains(a)) sel.setBaseAndExtent(a, sel.anchorOffset, body, edge(f, sel.focusOffset));
    else sel.setBaseAndExtent(body, edge(a, sel.anchorOffset), f, sel.focusOffset);
  }

  function place(): void {
    const box = h.box();
    const sel = window.getSelection();
    const picked = text();
    if (!box || !sel || picked === "" || sel.rangeCount === 0) {
      bar = null;
      return;
    }
    const r = sel.getRangeAt(0).getBoundingClientRect();
    const view = box.getBoundingClientRect();
    // 원격의 UI 크기는 루트 CSS zoom 이다 — 잰 값(화면 px)을 상자 안의 px 로 되돌린다.
    const zoom = box.offsetWidth > 0 && view.width > 0 ? view.width / box.offsetWidth : 1;
    const above = (r.top - view.top) / zoom - TOUCH_BAR_H - GAP;
    const below = (r.bottom - view.top) / zoom + HANDLE_DROP + GAP;
    const max = view.height / zoom - TOUCH_BAR_H - GAP;
    // 상자가 스스로 스크롤하면(문서 타일의 Markdown 본문) 안의 띠도 함께 밀린다 — 밀린 만큼 더한다.
    bar = { text: picked, top: (above >= GAP ? above : below <= max ? below : GAP) + box.scrollTop };
  }

  /**
   * 손잡이를 끌다 놓거나 길게 눌렀다 뗄 때 브라우저가 한 번 더 내는 `contextmenu` 는 누른 자리가 아니라 포커스 요소(없으면 문서)로 온다 —
   * 터치 이벤트도 없고 `pointerType` 도 `mouse` 라 손가락 것으로 못 가린다. 포커스 요소가 본문 밖이면(문서 타일의 타일 뿌리) 브라우저 띠가 서고,
   * 본문 안이면(대화 면의 말풍선) 본문의 처리기가 마우스 우클릭으로 알고 메뉴를 연다. 앱 띠가 서 있거나 선택이 본문에서 넘친 동안
   * 그것을 여기서 끝낸다(진짜 마우스 우클릭은 `button` 이 2 다).
   */
  function blockUnlocated(ev: MouseEvent): void {
    if (ev.button === 2) return;
    const at = ev.target;
    if (at !== document && at !== document.body && at !== document.documentElement && at !== document.activeElement) return;
    const body = h.body();
    const sel = window.getSelection();
    if (bar === null && !(body && sel && spills(body, sel))) return;
    ev.preventDefault();
    ev.stopPropagation();
    clampToBody();
  }

  /** `pointerType` 만으로는 못 가른다 — Android 는 길게 누른 `contextmenu` 를 `mouse` 로 내기도 하고, 뗄 때 내기도 한다. */
  function byTouch(ev: MouseEvent): boolean {
    return (ev as PointerEvent).pointerType === "touch" || touchDown || performance.now() - touchAt < TOUCH_MS;
  }

  $effect(() => {
    const box = h.box();
    if (!h.on() || !box) {
      bar = null;
      return;
    }
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    document.addEventListener("selectionchange", later);
    document.addEventListener("contextmenu", blockUnlocated, true);
    box.addEventListener("scroll", later, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", later);
      document.removeEventListener("contextmenu", blockUnlocated, true);
      box.removeEventListener("scroll", later, { capture: true });
    };
  });

  return {
    get bar() {
      return bar;
    },
    text,
    /** 상자의 `touchstart` · `touchend` · `touchcancel` 에 건다 */
    onTouch(ev: TouchEvent): void {
      touchDown = ev.touches.length > 0;
      if (!touchDown) touchAt = performance.now();
    },
    byTouch,
    /**
     * 길게 누른 그 자리의 글이 골라졌는가 — 브라우저는 `contextmenu` 를 내기 전에 낱말을 고른다. 거짓이면 빈 곳을 누른 것이다
     * (다른 데 남아 있던 선택은 치지 않는다).
     */
    pickedAt(x: number, y: number): boolean {
      const body = h.body();
      const sel = window.getSelection();
      if (!body || !sel || sel.isCollapsed || sel.rangeCount === 0) return false;
      const range = sel.getRangeAt(0);
      if (!body.contains(range.commonAncestorContainer)) return false;
      return Array.from(range.getClientRects()).some(
        (r) => x >= r.left - PICK_SLOP && x <= r.right + PICK_SLOP && y >= r.top - PICK_SLOP && y <= r.bottom + PICK_SLOP,
      );
    },
    /** 띠의 [복사] 뒤 — 선택을 풀면 띠도 걷힌다 */
    clear(): void {
      window.getSelection()?.removeAllRanges();
    },
    /** 띠의 [복사] — 띠는 누르면 사라질 뿐이라 됐는지 알린다 */
    copy(): void {
      const picked = bar?.text ?? "";
      if (picked !== "") {
        void writeClipboard(picked).then((ok) =>
          ok ? toast.info(t("pane.term.clipboard.copied")) : toast.error(t("pane.term.clipboard.write_failed")),
        );
      }
      window.getSelection()?.removeAllRanges();
    },
    /**
     * 앱 메뉴가 없는 글 화면(기록 보기 · 프로듀서 대화)의 `contextmenu` — 손가락의 길게 누르기면 브라우저 띠만 막는다(앱 띠가 선다).
     * 글 칸은 여기 오기 전에 `text-input-bar` 의 입력 칸 띠가 받는다.
     */
    blockTouchMenu(ev: MouseEvent): void {
      const at = ev.target instanceof Element ? ev.target : null;
      const body = h.body();
      if (ev.defaultPrevented || !h.on() || !at || !body?.contains(at)) return;
      if (byTouch(ev)) ev.preventDefault();
    },
  };
}

export type TextSelectBar = ReturnType<typeof createTextSelectBar>;
