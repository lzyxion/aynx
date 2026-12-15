// 채팅 타일 입력 칸 글 바꾸기 — `ChatComposer` 를 고치지 않고 받은 `<textarea>` 에 글을 넣는 유일한 곳.
// 값을 바꾼 뒤 `input` 사건을 내야 안의 `bind:value` 가 받는다(빼면 보내기 단추 · 보낼 글이 옛 값에 머문다).

export interface ComposerField {
  value: string;
  setSelectionRange(start: number, end: number): void;
  dispatchEvent(ev: Event): boolean;
  focus(opts?: FocusOptions): void;
}

/** `focus: false` = 커서 · 포커스를 옮기지 않는다(사람이 다른 곳을 보는 동안 넣는 글) */
export function setComposerText(el: ComposerField, text: string, opts: { focus?: boolean } = {}): void {
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  if (opts.focus === false) return;
  el.setSelectionRange(text.length, text.length);
  el.focus({ preventScroll: true });
}

/** 쓰던 글을 지우지 않고 뒤에 잇는다 — 줄이 끝나지 않았으면 줄을 바꿔서 */
export function appendDraft(current: string, add: string): string {
  if (current.trim() === "") return add;
  return /\s$/.test(current) ? current + add : `${current}\n${add}`;
}

// ── 바깥(AI 에게 묻기)이 입력 칸을 채우는 문 — 얼굴이 서 있는 동안만 적혀 있다(숨은 탭의 잎도 얼굴을 세운다) ──

export interface ComposerFill {
  /** 보내지 않는다 · 포커스를 옮기지 않는다 */
  fill(text: string): void;
  /** 앞머리에 접두어를 붙인다(이미 같은 접두어로 시작하면 건드리지 않는다) */
  prepend?(prefix: string): void;
  focus(): void;
}

const fills = new Map<string, ComposerFill>();

/** 같은 문이 아직 적혀 있을 때만 푼다 — 같은 자리 새 채팅이 새 얼굴을 먼저 세울 수 있다 */
export function registerComposerFill(paneId: string, f: ComposerFill): () => void {
  fills.set(paneId, f);
  return () => {
    if (fills.get(paneId) === f) fills.delete(paneId);
  };
}

export function composerFillOf(paneId: string): ComposerFill | null {
  return fills.get(paneId) ?? null;
}

/** 칸 하나에 묶은 문 — 커서는 글 끝으로 */
export function composerFillFor(el: ComposerField): ComposerFill {
  return {
    fill: (text) => setComposerText(el, appendDraft(el.value, text), { focus: false }),
    prepend: (prefix) => {
      const trimmed = el.value.trimStart();
      if (trimmed.toLowerCase().startsWith(prefix.trim().toLowerCase())) {
        // 이미 `/swarm` 으로 시작하면 칩 바 동기화만 깨운다
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      setComposerText(el, trimmed === "" ? prefix : `${prefix}${trimmed}`, { focus: false });
    },
    focus: () => {
      el.setSelectionRange(el.value.length, el.value.length);
      el.focus({ preventScroll: true });
    },
  };
}
