import { describe, expect, it } from "vitest";
import { stackFaces } from "./member-stack";

const eight = ["a", "b", "c", "d", "e", "f", "g", "h"];

describe("접힌 머리줄의 얼굴", () => {
  it("한도 안이면 모두 · 맨 뒤 얼굴이 위", () => {
    expect(stackFaces(["a", "b"], () => false, 3)).toEqual({ faces: ["a", "b"], more: 0, top: 1 });
  });
  it("넘치면 앞에서부터 한도만큼 · 나머지는 수로", () => {
    expect(stackFaces(eight, () => false, 3)).toEqual({ faces: ["a", "b", "c"], more: 5, top: 2 });
  });
  it("보이는 사람이 말하면 자리는 그대로 · 그 얼굴이 위", () => {
    expect(stackFaces(eight, (m) => m === "a", 3)).toEqual({ faces: ["a", "b", "c"], more: 5, top: 0 });
  });
  it("가려진 사람이 말하면 마지막 자리로 나온다", () => {
    expect(stackFaces(eight, (m) => m === "g", 2)).toEqual({ faces: ["a", "g"], more: 6, top: 1 });
  });
});
