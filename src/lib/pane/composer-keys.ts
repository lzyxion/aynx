import { unwrapPasted } from "$lib/transcript";

export interface ComposerKeyEvent {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export function isImeKey(ev: ComposerKeyEvent): boolean {
  return !!ev.isComposing || ev.key === "Process" || ev.keyCode === 229;
}

/** IME 조합을 끝내는 Enter 는 보내지 않는다 */
export function composerEnter(ev: ComposerKeyEvent): "send" | "newline" | "none" {
  if (ev.key !== "Enter" || isImeKey(ev)) return "none";
  if (ev.ctrlKey || ev.altKey || ev.metaKey) return "none";
  return ev.shiftKey ? "newline" : "send";
}

export function normalizeSent(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** CLI 가 앞뒤를 다듬거나 긴 붙여넣기를 줄여 적을 수 있어 앞 200자로, 어느 쪽이 앞부분이어도 같다고 본다 */
export function sentMatches(sent: string, recorded: string | null): boolean {
  const a = normalizeSent(sent).slice(0, 200);
  // Claude 기록의 붙여넣기 꼬리표 · 그림 자리표(`[Image #1] `)는 걷고 맞댄다
  const b = recorded === null ? "" : normalizeSent(unwrapPasted(recorded).replace(/^\s*(\[Image #\d+\]\s*)+/, "")).slice(0, 200);
  if (a === "" || b === "") return a === "" && b === "";
  return a.startsWith(b) || b.startsWith(a);
}
