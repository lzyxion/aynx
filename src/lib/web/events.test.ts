import { describe, expect, it } from "vitest";
import { parseWebEvent } from "./events";

const W = "main";
const ev = (body: Record<string, unknown>) => ({ window: W, id: "w1", ...body });

describe("페이지 사건 읽기", () => {
  it("다른 창의 사건은 버린다", () => {
    expect(parseWebEvent({ window: "aux-1", id: "w1", kind: "title", title: "x" }, W)).toBeNull();
    expect(parseWebEvent({ id: "w1", kind: "title", title: "x" }, W)).toBeNull();
  });

  it("종류마다 제 모양", () => {
    expect(parseWebEvent(ev({ kind: "url", url: "https://a.com/" }), W)).toEqual({ id: "w1", kind: "url", url: "https://a.com/" });
    expect(parseWebEvent(ev({ kind: "loadStart", url: "https://a.com/" }), W)).toEqual({ id: "w1", kind: "loadStart", url: "https://a.com/" });
    expect(parseWebEvent(ev({ kind: "title", title: "A" }), W)).toEqual({ id: "w1", kind: "title", title: "A" });
    expect(parseWebEvent(ev({ kind: "history", back: true, forward: false }), W)).toEqual({ id: "w1", kind: "history", back: true, forward: false });
    expect(parseWebEvent(ev({ kind: "loadEnd", success: false, errorStatus: 7 }), W)).toEqual({
      id: "w1",
      kind: "loadEnd",
      success: false,
      errorStatus: 7,
    });
    expect(parseWebEvent(ev({ kind: "focus", focused: true }), W)).toEqual({ id: "w1", kind: "focus", focused: true });
    expect(parseWebEvent(ev({ kind: "newWindow", url: "https://b.com/" }), W)).toEqual({ id: "w1", kind: "newWindow", url: "https://b.com/" });
    expect(parseWebEvent(ev({ kind: "crashed", reason: "gone" }), W)).toEqual({ id: "w1", kind: "crashed", reason: "gone" });
    expect(parseWebEvent(ev({ kind: "blocked", url: "mailto:x" }), W)).toEqual({ id: "w1", kind: "blocked", url: "mailto:x" });
    expect(parseWebEvent(ev({ kind: "key", combo: "Ctrl+KeyL" }), W)).toEqual({ id: "w1", kind: "key", combo: "Ctrl+KeyL" });
    expect(parseWebEvent(ev({ kind: "favicon", url: "https://a/", png: "" }), W)).toEqual({
      id: "w1",
      kind: "favicon",
      url: "https://a/",
      png: "",
    });
    expect(parseWebEvent(ev({ kind: "audio", playing: true, muted: false }), W)).toEqual({
      id: "w1",
      kind: "audio",
      playing: true,
      muted: false,
    });
    expect(parseWebEvent(ev({ kind: "zoom", factor: 1.25 }), W)).toEqual({
      id: "w1",
      kind: "zoom",
      factor: 1.25,
    });
  });

  it("모양이 틀리면 null", () => {
    expect(parseWebEvent(null, W)).toBeNull();
    expect(parseWebEvent("x", W)).toBeNull();
    expect(parseWebEvent(ev({ id: "", kind: "title", title: "x" }), W)).toBeNull();
    expect(parseWebEvent(ev({ id: 3, kind: "title", title: "x" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "title" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "history", back: true }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "loadEnd", success: true, errorStatus: "0" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "focus", focused: 1 }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "key", combo: "" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "key" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "favicon", url: "https://a/" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "audio", playing: true }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "zoom", factor: 0 }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "zoom", factor: -1 }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "zoom", factor: "1" }), W)).toBeNull();
    expect(parseWebEvent(ev({ kind: "mystery" }), W)).toBeNull();
  });
});
