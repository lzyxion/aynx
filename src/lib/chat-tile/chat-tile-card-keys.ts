/**
 * 채팅 타일 카드의 키 판정 — 고정 키(키바인딩 표 밖 · Esc 와 같은 취급). `Ctrl+숫자` = 단추 · 선택지, `Ctrl+Enter` = 질문의 [다음] · [답하기].
 * 번호는 자리가 아니라 뜻을 따른다 — 1 = 진행(허용 · 승인), 2 = 멈춤(거절 · 계속 계획). 사이드 채팅 카드(`row`)만 단추 순서를 따른다.
 * 받는 카드는 가장 최근(맨 아래) 대기 카드 하나뿐이다(`ChatTileFace` · `SideChatFace` 가 고른다). 답은 단추와 같은 콜백으로만 간다.
 * 작업안 승인 카드(`PlanReviewCard`)도 `plan` 표를 쓴다(1 = 승인 · 2 = 거절) — 대기 카드가 없고 펼쳐 있을 때만(`plan-tiles` `planCardTakesKeys`).
 * 단추의 번호는 `Ctrl` 을 누르고 있는 동안만 보인다(`cardHintController` — 키 판정과는 따로, 번호가 안 보여도 키는 먹는다).
 * 값 import 없음.
 */

export interface CardKeyEvent {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  key?: string;
  keyCode?: number;
}

export type CardKey = { kind: "num"; n: number } | { kind: "enter" };

/** 정확히 Ctrl 하나 — AltGr(= Ctrl+Alt) · Shift · Meta 가 함께면 아니다. 숫자패드도 같은 뜻 */
export function cardKeyOf(ev: CardKeyEvent): CardKey | null {
  if (!ev.ctrlKey || ev.altKey || ev.shiftKey || ev.metaKey) return null;
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(ev.code);
  if (m) return { kind: "num", n: Number(m[1]) };
  if (ev.code === "Enter" || ev.code === "NumpadEnter") return { kind: "enter" };
  return null;
}

export type CardKeyView =
  | { kind: "perm"; session: boolean }
  | { kind: "plan" }
  /** 단추 줄 순서 그대로(`Ctrl+1` = 첫 단추) — 사이드 채팅 권한 카드. 답은 `pick` 의 `index` */
  | { kind: "row"; count: number }
  | {
      kind: "question";
      /** 지금 보이는 질문의 선택지 수 */
      options: number;
      /** 질문이 하나도 없다(터미널 안내) — 단추가 [답하지 않기] 뿐 */
      empty: boolean;
      /** [다음]이 설 자리(여러 질문 · 마지막이 아님) */
      next: boolean;
      /** 답이 다 찼다 — [답하기]가 눌리는 때 */
      ready: boolean;
    };

export type CardAction = { act: "allow" | "deny" | "allowSession" | "approve" | "keep" | "next" | "answer" } | { act: "pick"; index: number };

/** `held` = 이 카드의 키지만 지금은 할 일이 없다(답이 덜 찬 Ctrl+Enter) · `null` = 이 카드의 키가 아니다 */
export function cardKeyAction(k: CardKey, v: CardKeyView): CardAction | "held" | null {
  if (v.kind === "perm") {
    if (k.kind !== "num") return null;
    if (k.n === 1) return { act: "allow" };
    if (k.n === 2) return { act: "deny" };
    return k.n === 3 && v.session ? { act: "allowSession" } : null;
  }
  if (v.kind === "plan") {
    if (k.kind !== "num") return null;
    return k.n === 1 ? { act: "approve" } : k.n === 2 ? { act: "keep" } : null;
  }
  if (v.kind === "row") return k.kind === "num" && k.n <= v.count ? { act: "pick", index: k.n - 1 } : null;
  if (v.empty) return null;
  if (k.kind === "num") return k.n <= v.options ? { act: "pick", index: k.n - 1 } : null;
  if (v.next) return { act: "next" };
  return v.ready ? { act: "answer" } : "held";
}

export interface CardKeyState {
  /** 앱 전역 층(덮개 판 · 팔레트 · 모달)이나 이 타일의 메뉴 · 풍선이 떠 있다 — 그쪽 키에 끼어들지 않는다 */
  blocked: boolean;
  /** 결정을 보내는 중 — 단추도 흐리다 */
  busy: boolean;
}

/** `pass` = 흘린다 · `held` = 삼키기만 · `run` = 그 단추와 같은 일 */
export type CardKeyResult = { action: "pass" } | { action: "held" } | { action: "run"; run: CardAction };

export function chatTileCardKey(ev: CardKeyEvent, v: CardKeyView, s: CardKeyState): CardKeyResult {
  const k = cardKeyOf(ev);
  if (!k) return { action: "pass" };
  // 조합 중의 키는 IME 가 먼저 받는다(조합을 끝내는 데 쓰인다) — 결정은 조합이 끝난 뒤 다시 누른 키로만(`composer-keys` 의 `isImeKey` 와 같은 판정)
  if (ev.isComposing || ev.key === "Process" || ev.keyCode === 229) return { action: "pass" };
  if (s.blocked) return { action: "pass" };
  const run = cardKeyAction(k, v);
  if (run === null) return { action: "pass" };
  // 누르고 있는 키의 되풀이는 다음 카드까지 이어 답하지 않는다
  if (run === "held" || ev.repeat || s.busy) return { action: "held" };
  return { action: "run", run };
}

/** `Ctrl` 을 이만큼 누르고 있어야 단추에 번호가 뜬다 — 빨리 치는 `Ctrl+C` · `Ctrl+V` 에서 깜빡이지 않게 */
export const CARD_HINT_DELAY_MS = 150;

export type CardHintPhase = "idle" | "pending" | "skip" | "shown";

export interface CardHintController {
  readonly phase: CardHintPhase;
  /** `ready` = 받을 대기 카드가 있고 막는 층이 없다 — `Ctrl` 을 누른 그때만 본다 */
  keydown(ev: Pick<CardKeyEvent, "code" | "repeat" | "isComposing" | "key" | "keyCode">, ready: boolean): void;
  keyup(ev: Pick<CardKeyEvent, "code">): void;
  /** 창 blur · 문서 숨김 · 타일 밖으로 포커스 — keyup 을 못 받는 길이라 여기서 끈다 */
  reset(): void;
}

const isCtrlCode = (code: string) => code === "ControlLeft" || code === "ControlRight";

/**
 * 카드 번호 표시의 상태 — `Ctrl` 을 `CARD_HINT_DELAY_MS` 동안 다른 키 없이 누르고 있으면 켜고, 떼거나 `reset` 이면 끈다.
 * 물리 키(`code`)로 본다 · 조합 중의 누름은 띄우지 않는다(카드 키도 조합 중에는 먹지 않는다). 뜬 뒤의 숫자 키는 상태를 바꾸지 않는다.
 */
export function cardHintController(onchange: (shown: boolean) => void): CardHintController {
  let phase: CardHintPhase = "idle";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    get phase() {
      return phase;
    },
    keydown(ev, ready) {
      if (isCtrlCode(ev.code)) {
        // 되풀이 = 포커스가 오기 전부터 누르던 Ctrl 이거나 이미 판정한 누름
        if (phase !== "idle" || ev.repeat || ev.isComposing || ev.key === "Process" || ev.keyCode === 229 || !ready) return;
        phase = "pending";
        timer = setTimeout(() => {
          timer = null;
          if (phase !== "pending") return;
          phase = "shown";
          onchange(true);
        }, CARD_HINT_DELAY_MS);
        return;
      }
      if (phase === "pending") {
        stop();
        phase = "skip";
      }
    },
    keyup(ev) {
      if (isCtrlCode(ev.code)) this.reset();
    },
    reset() {
      stop();
      const was = phase === "shown";
      phase = "idle";
      if (was) onchange(false);
    },
  };
}
