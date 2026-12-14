import { describe, expect, it, vi } from "vitest";
import type { TranscriptItem, TranscriptPage } from "$lib/context";
import { carriesSource, chainConvs, chainHistories, chainHistory, parseAlbumSegments, saveAlbumSegments, type PageFetch } from "./producer-history";

const say = (role: "user" | "assistant", text: string): TranscriptItem => ({ role, text, truncated: false, images: 0, tool: null, at: null });
const tool = (): TranscriptItem => ({ role: "tool", text: null, truncated: false, images: 0, tool: { name: "Read", input: "a.ts", output: null, ok: true } as never, at: null });

/** 쪽마다 `size` 개 — 커서는 남은 앞쪽 항목 수 */
function pages(items: TranscriptItem[], size: number): PageFetch & { calls: (number | null)[] } {
  const calls: (number | null)[] = [];
  const f = async (before: number | null): Promise<TranscriptPage> => {
    calls.push(before);
    const end = before ?? items.length;
    const start = Math.max(0, end - size);
    return { items: items.slice(start, end), cursor: start === 0 ? null : start };
  };
  return Object.assign(f, { calls });
}

const SRC = [say("user", "로그인이 가끔 만료돼"), say("assistant", "session.ts 와 refresh.ts 가 따로 판정합니다."), tool(), say("assistant", "판정을 한 곳으로 모으는 게 맞아 보입니다.")];

describe("chainHistory — 타일 안 프로듀서의 앞 대화", () => {
  it("원본이 없으면 프로듀서 기록 그대로", async () => {
    const p = pages([say("user", "목표")], 40);
    expect(chainHistory(p, null)).toBe(p);
  });

  it("갈라 온 대화가 원본을 담지 않았으면 원본을 위에 잇는다(한 쪽)", async () => {
    const f = chainHistory(pages([say("user", "목표"), say("assistant", "트랙 넷으로 나눴습니다.")], 40), pages(SRC, 40));
    const p = await f(null);
    expect(p.items.map((x) => x.text)).toEqual([...SRC.map((x) => x.text), "목표", "트랙 넷으로 나눴습니다."]);
    expect(p.cursor).toBeNull();
  });

  it("원본이 길면 원본 커서를 음수로 이어 받는다", async () => {
    const src = Array.from({ length: 5 }, (_, i) => say("assistant", `원본 ${i}`));
    const sf = pages(src, 2);
    const f = chainHistory(pages([say("user", "목표")], 40), sf);
    const first = await f(null);
    expect(first.items.map((x) => x.text)).toEqual(["원본 3", "원본 4", "목표"]);
    expect(first.cursor).toBeLessThan(0);
    const second = await f(first.cursor);
    expect(second.items.map((x) => x.text)).toEqual(["원본 1", "원본 2"]);
    const third = await f(second.cursor);
    expect(third.items.map((x) => x.text)).toEqual(["원본 0"]);
    expect(third.cursor).toBeNull();
    expect(sf.calls).toEqual([null, 3, 1]);
  });

  it("갈라 온 대화가 원본을 이미 담았으면 잇지 않는다(두 벌 없음)", async () => {
    const own = [...SRC, say("user", "목표"), say("assistant", "트랙 넷으로 나눴습니다.")];
    const f = chainHistory(pages(own, 40), pages(SRC, 40));
    const p = await f(null);
    expect(p.items.map((x) => x.text)).toEqual(own.map((x) => x.text));
    expect(p.cursor).toBeNull();
  });

  it("프로듀서 기록이 여러 쪽이면 맨 앞 쪽에 닿을 때만 원본을 본다", async () => {
    const own = [...SRC, ...Array.from({ length: 4 }, (_, i) => say("assistant", `프로듀서 ${i}`))];
    const sf = pages(SRC, 40);
    const f = chainHistory(pages(own, 3), sf);
    const a = await f(null);
    expect(a.cursor).not.toBeNull();
    expect(sf.calls).toEqual([]);
    let p = a;
    while (p.cursor !== null) p = await f(p.cursor);
    // 원본 끝 글이 앞 쪽들에 있었다 — 잇지 않는다
    expect(sf.calls).toEqual([null]);
    expect(p.items.some((x) => x.text === "로그인이 가끔 만료돼")).toBe(true);
  });

  it("원본 끝 쪽은 한 번만 읽는다(턴마다 다시 읽기)", async () => {
    const sf = pages(SRC, 40);
    const f = chainHistory(pages([say("user", "목표")], 40), sf);
    await f(null);
    await f(null);
    expect(sf.calls).toEqual([null]);
  });

  it("원본 읽기가 실패하면 프로듀서 기록만", async () => {
    const bad = vi.fn(async () => {
      throw new Error("not found");
    });
    const f = chainHistory(pages([say("user", "목표")], 40), bad);
    const p = await f(null);
    expect(p.items.map((x) => x.text)).toEqual(["목표"]);
    expect(p.cursor).toBeNull();
  });
});

describe("chainHistories — 앞 대화 여럿(agy: 출발 → 프로듀서 → 돌아온 대화)", () => {
  const S = [say("user", "이 저장소에 어떤 파일이 있어?"), say("assistant", "agy.txt · codex.txt 가 있습니다.")];
  const P = [say("user", "g3.txt 를 맡겨라"), say("assistant", "앨범을 완료했습니다.")];

  it("담지 않은 앞 대화 둘을 가까운 것부터 위에 잇는다", async () => {
    const f = chainHistories(pages([say("user", "처음 질문 기억해?")], 40), [pages(P, 40), pages(S, 40)]);
    const p = await f(null);
    expect(p.items.map((x) => x.text)).toEqual([...S, ...P].map((x) => x.text).concat("처음 질문 기억해?"));
    expect(p.cursor).toBeNull();
  });

  it("앞 대화가 길면 단마다 커서를 이어 받는다", async () => {
    const pl = Array.from({ length: 3 }, (_, i) => say("assistant", `프로듀서 ${i}`));
    const sf = pages(S, 1);
    const pf = pages(pl, 2);
    const f = chainHistories(pages([say("user", "새 말")], 40), [pf, sf]);
    const out: string[][] = [];
    let p = await f(null);
    out.push(p.items.map((x) => x.text ?? ""));
    while (p.cursor !== null) {
      p = await f(p.cursor);
      out.push(p.items.map((x) => x.text ?? ""));
    }
    expect(out.reverse().flat()).toEqual([...S, ...pl].map((x) => x.text).concat("새 말"));
    expect(pf.calls).toEqual([null, 1]);
    expect(sf.calls).toEqual([null, 1]);
  });

  it("가까운 단이 먼 단을 담았으면 먼 단은 잇지 않는다(Claude 의 resume)", async () => {
    const own = [...S, ...P, say("user", "이어서")];
    const sf = pages(S, 40);
    const f = chainHistories(pages(own, 40), [sf]);
    const p = await f(null);
    expect(p.items.map((x) => x.text)).toEqual(own.map((x) => x.text));
  });

  it("chainConvs — 자기 대화 · 빈 값 · 겹침을 뺀다", () => {
    expect(chainConvs(["P-1", null, "s-1", "p-1", undefined], "own")).toEqual(["P-1", "s-1"]);
    expect(chainConvs(["p-1", "s-1"], "P-1")).toEqual(["s-1"]);
  });
});

describe("carriesSource", () => {
  it("원본 끝 글 셋 가운데 하나만 있어도 담은 것", () => {
    const seen = new Set([`assistant\n${SRC[3].text}`]);
    expect(carriesSource(SRC, seen)).toBe(true);
    expect(carriesSource(SRC, new Set(["user\n다른 글"]))).toBe(false);
    expect(carriesSource([tool()], new Set())).toBe(false);
  });
});

describe("parseAlbumSegments — 돌아온 채팅 타일의 프로듀서 구간", () => {
  const P = "0199aabb-0000-4000-8000-0000000000aa";
  it("틀린 칸은 버린다 · 같은 앨범은 앞의 것만 · 시각은 0 이상 수만 · 비면 null", () => {
    expect(
      parseAlbumSegments([
        { runId: "run-a", chat: "pc-1", conv: P, from: 10, until: 20 },
        { runId: "run-a", chat: "pc-2", conv: P },
        { runId: "run b", chat: "pc-1", conv: P },
        { runId: "run-c", chat: "pc-1", conv: "short" },
        { runId: "run-d", chat: "pc-1", conv: P, from: -1, until: "x" },
        "x",
        null,
      ]),
    ).toEqual([{ runId: "run-a", chat: "pc-1", conv: P, from: 10, until: 20 }, { runId: "run-d", chat: "pc-1", conv: P }]);
    for (const v of [[], "x", null, [{ runId: "r" }]]) expect(parseAlbumSegments(v)).toBeNull();
  });

  it("저장 꼴 — 칸만 · 없는 시각은 싣지 않는다", () => {
    const x = { runId: "run-a", chat: "pc-1", conv: P, extra: 1 } as never;
    expect(saveAlbumSegments([x, { runId: "run-b", chat: "pc-2", conv: P, from: 1, until: 2 }])).toEqual([{ runId: "run-a", chat: "pc-1", conv: P }, { runId: "run-b", chat: "pc-2", conv: P, from: 1, until: 2 }]);
  });
});
