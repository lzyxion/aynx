import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  boxKeyOf, inBoxOrder, noteTileSwap, onTileSwap, onTileSwapReady, SWAP_FADE_MS, SWAP_LIMIT_MS, SWAP_SETTLE_MS, SwapCovers, tileSwapReady,
  type SwapCover,
} from "$lib/pane/tile-swap";

const seq = (id: string) => Number(id.slice(id.lastIndexOf("-") + 1));
const box = (id: string) => ({ pane: { id } });
const ids = (xs: { pane: { id: string } }[]) => xs.map((x) => x.pane.id);

describe("상자 열쇠", () => {
  it("채팅 → 조정자 → 채팅으로 이어져도 처음 상자의 열쇠다", () => {
    noteTileSwap("a-1", "a-7");
    noteTileSwap("a-7", "a-9");
    expect(boxKeyOf("a-9")).toBe("a-1");
    // 지나간 id 는 남기지 않는다
    expect(boxKeyOf("a-7")).toBe("a-7");
  });

  it("물려받은 상자는 옛 순번 자리에 선다 — 산 상자가 DOM 에서 옮겨지지 않게", () => {
    noteTileSwap("b-2", "b-8");
    expect(ids(inBoxOrder([box("b-1"), box("b-5"), box("b-8")], seq))).toEqual(["b-1", "b-8", "b-5"]);
  });

  it("물려받은 상자가 없으면 목록을 그대로 돌려준다", () => {
    const xs = [box("c-1"), box("c-2")];
    expect(inBoxOrder(xs, seq)).toBe(xs);
  });

  it("바꾸기 · 준비 알림은 듣는 동안만 간다", () => {
    const swap = vi.fn();
    const ready = vi.fn();
    const off = [onTileSwap(swap), onTileSwapReady(ready)];
    noteTileSwap("d-1", "d-2");
    tileSwapReady("d-2");
    for (const f of off) f();
    noteTileSwap("d-2", "d-3");
    tileSwapReady("d-3");
    expect(swap.mock.calls).toEqual([["d-1", "d-2"]]);
    expect(ready.mock.calls).toEqual([["d-2"]]);
  });
});

describe("덮는 사본", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const cover = () => ({ reveal: vi.fn(), remove: vi.fn() }) satisfies SwapCover;

  it("준비 신호가 오면 한 번 그려질 틈 뒤에 겹쳐 사라지고 치운다", () => {
    const cs = new SwapCovers(() => SWAP_FADE_MS);
    const c = cover();
    cs.hold("p", c);
    vi.advanceTimersByTime(300);
    expect(c.reveal).not.toHaveBeenCalled();
    cs.ready("p");
    vi.advanceTimersByTime(SWAP_SETTLE_MS);
    expect(c.reveal).toHaveBeenCalledExactlyOnceWith(SWAP_FADE_MS);
    expect(c.remove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SWAP_FADE_MS);
    expect(c.remove).toHaveBeenCalledTimes(1);
    expect(cs.has("p")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("준비 신호가 없어도 시한 뒤 반드시 걷힌다", () => {
    const cs = new SwapCovers(() => SWAP_FADE_MS);
    const c = cover();
    cs.hold("p", c);
    vi.advanceTimersByTime(SWAP_LIMIT_MS - 1);
    expect(c.reveal).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1 + SWAP_FADE_MS);
    expect(c.reveal).toHaveBeenCalledTimes(1);
    expect(c.remove).toHaveBeenCalledTimes(1);
  });

  it("되풀이된 · 늦은 준비 신호는 사라지는 것을 다시 시작하지 않는다", () => {
    const cs = new SwapCovers(() => SWAP_FADE_MS);
    const c = cover();
    cs.hold("p", c);
    cs.ready("p");
    vi.advanceTimersByTime(SWAP_SETTLE_MS - 1);
    cs.ready("p");
    vi.advanceTimersByTime(1);
    expect(c.reveal).toHaveBeenCalledTimes(1);
    cs.ready("p");
    vi.advanceTimersByTime(SWAP_FADE_MS);
    cs.ready("p");
    vi.advanceTimersByTime(SWAP_LIMIT_MS * 2);
    expect(c.reveal).toHaveBeenCalledTimes(1);
    expect(c.remove).toHaveBeenCalledTimes(1);
  });

  it("모션 줄임이면 겹침 없이 바로 바꾼다", () => {
    const cs = new SwapCovers(() => 0);
    const c = cover();
    cs.hold("p", c);
    cs.ready("p");
    vi.advanceTimersByTime(SWAP_SETTLE_MS);
    expect(c.reveal).not.toHaveBeenCalled();
    expect(c.remove).toHaveBeenCalledTimes(1);
  });

  it("닫힌 타일 · 떠난 탭의 사본은 어느 단계든 곧바로 걷고 시계도 남기지 않는다", () => {
    const cs = new SwapCovers(() => SWAP_FADE_MS);
    const [held, fading, stay] = [cover(), cover(), cover()];
    cs.hold("held", held);
    cs.hold("fading", fading);
    cs.hold("stay", stay);
    cs.ready("fading");
    vi.advanceTimersByTime(SWAP_SETTLE_MS);
    cs.keep(new Set(["stay", "other"]));
    expect(held.remove).toHaveBeenCalledTimes(1);
    expect(fading.remove).toHaveBeenCalledTimes(1);
    expect(stay.remove).not.toHaveBeenCalled();
    cs.clear();
    expect(stay.remove).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("같은 타일을 다시 덮으면 앞 사본을 먼저 걷는다", () => {
    const cs = new SwapCovers(() => SWAP_FADE_MS);
    const [first, second] = [cover(), cover()];
    cs.hold("p", first);
    vi.advanceTimersByTime(SWAP_LIMIT_MS - 10);
    cs.hold("p", second);
    expect(first.remove).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20);
    // 앞 사본의 시한이 새 사본을 걷지 않는다
    expect(second.reveal).not.toHaveBeenCalled();
  });
});
