import { describe, expect, it } from "vitest";
import { shareAttachProblem, shareEmpty, shareFileIsImage, sharePreview, shareRows, shareStep, type ShareTile } from "./share-inbox";

const chat: ShareTile = { paneId: "c", tabId: "t1", form: "chat" };
const agent: ShareTile = { paneId: "a", tabId: "t1", form: "agent" };
const shell: ShareTile = { paneId: "s", tabId: "t2", form: "shell" };
const tiles = [chat, agent, shell];

describe("shareRows", () => {
  it("지금 보는 타일이 맨 위 · 사이드 채팅 · 나머지는 받은 차례", () => {
    expect(shareRows({ tiles, focusedId: "a", hasText: true, hasFiles: false })).toEqual([
      { kind: "tile", tile: agent, current: true },
      { kind: "sideChat" },
      { kind: "tile", tile: chat, current: false },
      { kind: "tile", tile: shell, current: false },
    ]);
  });

  it("지금 보는 타일이 후보가 아니면 사이드 채팅이 맨 위", () => {
    expect(shareRows({ tiles, focusedId: "x", hasText: true, hasFiles: false })[0]).toEqual({ kind: "sideChat" });
  });

  it("글과 파일이 함께 있으면 셸은 빠지고 방은 남는다", () => {
    const rows = shareRows({ tiles, focusedId: "s", hasText: true, hasFiles: true });
    expect(rows.some((r) => r.kind === "tile" && r.tile.form === "shell")).toBe(false);
    expect(rows).toEqual([{ kind: "sideChat" }, { kind: "tile", tile: chat, current: false }, { kind: "tile", tile: agent, current: false }]);
  });

  it("파일만 있어도 방에 넣을 수 있다", () => {
    const rows = shareRows({ tiles: [shell], focusedId: "s", hasText: false, hasFiles: true });
    expect(rows).toEqual([{ kind: "sideChat" }]);
  });

  it("후보가 없으면 사이드 채팅만", () => {
    expect(shareRows({ tiles: [], focusedId: null, hasText: true, hasFiles: false })).toEqual([{ kind: "sideChat" }]);
  });
});

describe("shareStep", () => {
  const got = { sid: 3, text: "hi", files: [] };
  it("새 sid 면 띄운다", () => {
    expect(shareStep({ got, shownSid: null, handled: new Set(), busy: false })).toBe("show");
  });
  it("같은 sid · 끝낸 sid · 넣는 중 · 없음은 그대로", () => {
    expect(shareStep({ got, shownSid: 3, handled: new Set(), busy: false })).toBe("ignore");
    expect(shareStep({ got, shownSid: null, handled: new Set([3]), busy: false })).toBe("ignore");
    expect(shareStep({ got, shownSid: 2, handled: new Set(), busy: true })).toBe("ignore");
    expect(shareStep({ got: null, shownSid: null, handled: new Set(), busy: false })).toBe("ignore");
  });
  it("띄운 것과 다른 새 sid 는 바꿔 띄운다", () => {
    expect(shareStep({ got, shownSid: 2, handled: new Set(), busy: false })).toBe("show");
  });
  it("글도 파일도 없으면 버린다", () => {
    expect(shareStep({ got: { sid: 4, text: "  ", files: [] }, shownSid: null, handled: new Set(), busy: false })).toBe("discard");
    expect(shareEmpty({ text: null, files: [] })).toBe(true);
  });
});

describe("sharePreview", () => {
  it("짧은 글은 그대로", () => {
    expect(sharePreview("한 줄")).toEqual({ text: "한 줄", chars: 3, long: false });
  });
  it("넉 줄을 넘거나 길면 long · 글자 수는 전체", () => {
    expect(sharePreview("1\n2\n3\n4\n5").long).toBe(true);
    const big = "가".repeat(1000);
    const p = sharePreview(big);
    expect([p.chars, p.long, p.text.length]).toEqual([1000, true, 600]);
  });
});

describe("shareAttachProblem", () => {
  const MB = 1024 * 1024;
  it("개수 상한 · 크기 상한 · 문제 없음", () => {
    expect(shareAttachProblem([{ name: "a", size: 1 }], 8, 8, 10 * MB)).toEqual({ kind: "tooMany", max: 8 });
    expect(shareAttachProblem([{ name: "a", size: 1 }, { name: "b", size: 11 * MB }], 0, 8, 10 * MB)).toEqual({ kind: "tooBig", name: "b" });
    expect(shareAttachProblem([{ name: "a", size: 10 * MB }], 7, 8, 10 * MB)).toBeNull();
    expect(shareAttachProblem([], 9, 8, 1)).toBeNull();
  });
});

describe("shareFileIsImage", () => {
  it("mime 또는 확장자", () => {
    expect(shareFileIsImage({ mime: "image/png", name: "x" })).toBe(true);
    expect(shareFileIsImage({ mime: "", name: "a.JPG" })).toBe(true);
    expect(shareFileIsImage({ mime: "application/pdf", name: "a.pdf" })).toBe(false);
  });
});
