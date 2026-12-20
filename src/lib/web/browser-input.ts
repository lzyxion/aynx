// 원격 편집 키는 remote/browser_view.rs의 허용 목록과 짝을 이룬다.
// Ctrl+C/X는 선택 문자열을 주고받고 Ctrl+V는 사용자의 붙여넣기 이벤트에서만 읽는다.
type EditKey = Pick<KeyboardEvent, "code" | "ctrlKey" | "shiftKey" | "metaKey" | "altKey">;
const movement = new Set(["ArrowLeft","ArrowRight","Home","End"]);
const plain = new Set(["ArrowUp","ArrowDown","Tab","Enter","Backspace","Delete","PageUp","PageDown","Escape"]);

export function remoteEditKey({code, ctrlKey, shiftKey, metaKey, altKey}: EditKey) {
  if (altKey || metaKey) return null;
  const key = code === "NumpadEnter" ? "Enter" : code;
  if (ctrlKey) {
    if (movement.has(key)) return (shiftKey ? "Ctrl+Shift+" : "Ctrl+") + key;
    if (shiftKey) return key === "KeyZ" ? "Ctrl+Shift+z" : null;
    if (key === "Backspace" || key === "Delete") return "Ctrl+" + key;
    return ["KeyA","KeyZ","KeyY"].includes(key) ? "Ctrl+" + key.slice(-1).toLowerCase() : null;
  }
  if (shiftKey) return movement.has(key) || ["Tab","Enter","ArrowUp","ArrowDown"].includes(key) ? "Shift+" + key : null;
  return movement.has(key) || plain.has(key) ? key : null;
}

// UTF-16 쌍을 자르지 않고 Rust의 요청당 4096바이트 한도 안에서 나눈다.
export function pasteParts(text: string): string[] {
  if (!text || text.length > 16384 || text.includes("\0")) return [];
  const parts: string[] = [];
  let part = "";
  for (const ch of text) {
    if (part.length + ch.length > 1024) {
      parts.push(part);
      part = "";
    }
    part += ch;
  }
  parts.push(part);
  return parts;
}
