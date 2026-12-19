import { describe, expect, it } from "vitest";
import type { TranscriptItem } from "$lib/context";
import { branchOfTurn, itemsThroughBranch } from "$lib/chat-tile/chat-tile-branch";

const item = (role: TranscriptItem["role"], text: string, anchor: string | null = null): TranscriptItem => ({
  role,
  text,
  truncated: false,
  images: 0,
  tool: null,
  at: null,
  ...(anchor ? { anchor } : {}),
});

const A1 = "aaaaaaa1-0000-4000-8000-000000000001";
const A2 = "aaaaaaa2-0000-4000-8000-000000000002";
const ctx = { cli: "claude" as const, remote: false, conv: "11111111-2222-4333-8444-000000000001" };

describe("branchOfTurn ([여기서 분기] 단추)", () => {
  it("가운데 답은 그 턴의 기준점 · 끝 답은 기준점이 없어도 끝까지", () => {
    expect(branchOfTurn({ opener: item("user", "a", A1), next: item("user", "b", A2) }, ctx)).toEqual({ at: A1 });
    expect(branchOfTurn({ opener: item("user", "b", A2), next: null }, ctx)).toEqual({ at: A2 });
    expect(branchOfTurn({ opener: item("user", "b"), next: null }, ctx)).toEqual({ at: null });
    expect(branchOfTurn({ opener: null, next: null }, ctx)).toEqual({ at: null });
  });

  it("자를 자리를 정할 수 없는 가운데 답은 숨긴다", () => {
    expect(branchOfTurn({ opener: item("user", "a"), next: item("user", "b", A2) }, ctx), "그 턴의 기준점 없음").toBeNull();
    expect(branchOfTurn({ opener: item("user", "a", A1), next: item("user", "보내는 중") }, ctx), "다음 줄 기준점 없음").toBeNull();
    expect(branchOfTurn({ opener: null, next: item("user", "b", A2) }, ctx), "앞 대화에서 이어진 답").toBeNull();
  });

  it("agy 는 끝 답에서만 · 기준점 없이(자를 자리가 없다)", () => {
    const agy = { ...ctx, cli: "agy" as const };
    expect(branchOfTurn({ opener: item("user", "a", A1), next: null }, agy)).toEqual({ at: null });
    expect(branchOfTurn({ opener: null, next: null }, agy)).toEqual({ at: null });
    expect(branchOfTurn({ opener: item("user", "a", A1), next: item("user", "b", A2) }, agy), "가운데 답").toBeNull();
    expect(branchOfTurn({ opener: item("user", "a", A1), next: null }, { ...agy, remote: true })).toBeNull();
    expect(branchOfTurn({ opener: item("user", "a", A1), next: null }, { ...agy, conv: null })).toBeNull();
  });

  it("원격 · 대화 id 를 모를 때는 숨긴다", () => {
    const turn = { opener: item("user", "a", A1), next: null };
    expect(branchOfTurn(turn, { ...ctx, remote: true })).toBeNull();
    expect(branchOfTurn(turn, { ...ctx, conv: null })).toBeNull();
    expect(branchOfTurn(turn, { ...ctx, cli: "codex" })).toEqual({ at: A1 });
  });
});

describe("itemsThroughBranch (첫 말 전 분기 타일의 기록)", () => {
  const items = [
    item("user", "a", A1),
    item("assistant", "one"),
    item("user", "끼운 말"),
    item("assistant", "one more"),
    item("user", "b", A2),
    item("assistant", "two"),
  ];

  it("기준점 뒤 첫 기준점 있는 사람 줄 앞까지 · 끝 턴이면 그대로", () => {
    expect(itemsThroughBranch(items, A1)?.map((x) => x.text)).toEqual(["a", "one", "끼운 말", "one more"]);
    expect(itemsThroughBranch(items, A2.toUpperCase())?.length).toBe(6);
  });

  it("이 줄들에 기준점이 없으면 null", () => {
    expect(itemsThroughBranch(items.slice(4), A1)).toBeNull();
  });
});
