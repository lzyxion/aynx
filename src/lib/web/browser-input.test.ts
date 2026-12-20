import { expect, it } from "vitest";
import { pasteParts, remoteEditKey } from "./browser-input";

function key(code: string, ctrlKey = false, shiftKey = false) {
  return { code, ctrlKey, shiftKey, altKey: false, metaKey: false };
}

it("한글 자판에서도 물리 키로 편집과 이동을 전달한다", () => {
  expect(remoteEditKey(key("KeyZ", true))).toBe("Ctrl+z");
  expect(remoteEditKey(key("KeyZ", true, true))).toBe("Ctrl+Shift+z");
  expect(remoteEditKey(key("KeyY", true))).toBe("Ctrl+y");
  expect(remoteEditKey(key("ArrowLeft", true, true))).toBe("Ctrl+Shift+ArrowLeft");
  expect(remoteEditKey(key("Delete", true))).toBe("Ctrl+Delete");
  expect(remoteEditKey(key("End", false, true))).toBe("Shift+End");
  expect(remoteEditKey(key("NumpadEnter", false, true))).toBe("Shift+Enter");
});

it("클립보드와 창 단축키를 메인 PC의 키 입력으로 전달하지 않는다", () => {
  for (const code of ["KeyC", "KeyV", "KeyX", "KeyW", "KeyL", "Tab", "Enter", "F4"]) {
    expect(remoteEditKey(key(code, true))).toBeNull();
  }
  expect(remoteEditKey({ ...key("ArrowLeft"), altKey: true })).toBeNull();
  expect(remoteEditKey({ ...key("KeyA"), metaKey: true })).toBeNull();
  expect(remoteEditKey(key("Insert", false, true))).toBeNull();
});

it("긴 붙여넣기는 순서와 줄바꿈, 보조 평면 글자를 보존하고 요청 크기를 지킨다", () => {
  const text = "한".repeat(1023) + "🚀\r\n" + "가".repeat(10000);
  const chunks = pasteParts(text);
  expect(chunks[0]).toHaveLength(1023);
  expect(chunks[1].startsWith("🚀\r\n")).toBe(true);
  expect(chunks.join("")).toBe(text);
  for (const part of chunks) {
    expect(part.length).toBeLessThanOrEqual(1024);
    expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(4096);
  }
});

it("빈 값과 한도를 넘거나 NUL이 든 붙여넣기는 일부도 보내지 않는다", () => {
  expect(pasteParts("")).toEqual([]);
  expect(pasteParts("가".repeat(16384))).toHaveLength(16);
  expect(pasteParts("a".repeat(16385))).toEqual([]);
  expect(pasteParts("a".repeat(3000) + "\0")).toEqual([]);
});
