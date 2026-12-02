import { describe, expect, it } from "vitest";
import { lineDiff, patchFiles, patchRows } from "./tile-permission";

describe("patch", () => {
  it("patch — 파일 목록 · 줄 갈래", () => {
    const raw = "*** Begin Patch\n*** Update File: b.txt\n@@\n-old\n+new\n ctx\n*** Add File: a.txt\n+hi\n*** End Patch";
    expect(patchFiles(raw)).toEqual(["a.txt", "b.txt"]);
    expect(patchRows(raw).map((r) => r.op)).toEqual(["hunk", "hunk", "-", "+", " ", "hunk", "+"]);
  });
});

describe("lineDiff", () => {
  it("같으면 문맥만 · 비면 넣기만 · 크면 통째로", () => {
    expect(lineDiff("a\nb", "a\nb").every((r) => r.op === " ")).toBe(true);
    expect(lineDiff("", "x\ny")).toEqual([
      { op: "+", text: "x" },
      { op: "+", text: "y" },
    ]);
    expect(lineDiff("a\r\nb\r\n", "a\nc\n")).toEqual([
      { op: " ", text: "a" },
      { op: "-", text: "b" },
      { op: "+", text: "c" },
    ]);
    const big = Array.from({ length: 500 }, (_, i) => `l${i}`).join("\n");
    const rows = lineDiff(big, "z");
    expect(rows.filter((r) => r.op === "-").length).toBe(500);
    expect(rows[rows.length - 1]).toEqual({ op: "+", text: "z" });
  });

  it("가운데 넣기 · 지우기를 최소로", () => {
    expect(lineDiff("1\n2\n3\n4", "1\n3\nX\n4").map((r) => `${r.op}${r.text}`)).toEqual([" 1", "-2", " 3", "+X", " 4"]);
  });
});
