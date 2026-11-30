/**
 * 채팅 타일 카드의 키 판정 — 고정 키(키바인딩 표 밖 · Esc 와 같은 취급). `Ctrl+숫자` = 단추 · 선택지, `Ctrl+Enter` = 질문의 [다음] · [답하기].
 * 번호는 자리가 아니라 뜻을 따른다 — 1 = 진행(허용 · 승인), 2 = 멈춤(거절 · 계속 계획).
 * 받는 카드는 가장 최근(맨 아래) 대기 카드 하나뿐이다(`ChatTileFace` 가 고른다). 답은 단추와 같은 콜백으로만 간다.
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
  // 조합 중의 키는 IME 가 먼저 받는다(조합을 끝내는 데 쓰인다) — 결정은 조합이 끝난 뒤 다시 누른 키로만(`ai-flip-keys` 의 `isImeKey` 와 같은 판정)
  if (ev.isComposing || ev.key === "Process" || ev.keyCode === 229) return { action: "pass" };
  if (s.blocked) return { action: "pass" };
  const run = cardKeyAction(k, v);
  if (run === null) return { action: "pass" };
  // 누르고 있는 키의 되풀이는 다음 카드까지 이어 답하지 않는다
  if (run === "held" || ev.repeat || s.busy) return { action: "held" };
  return { action: "run", run };
}
