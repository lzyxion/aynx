import { describe, expect, it, vi } from "vitest";
import { createSaveQueue, parseCount } from "./notify-form";

describe("parseCount", () => {
  it("숫자만 읽는다", () => {
    expect(parseCount("30")).toBe(30);
    expect(parseCount(" 0 ")).toBe(0);
    expect(parseCount("")).toBeNull();
    expect(parseCount("-1")).toBeNull();
    expect(parseCount("1.5")).toBeNull();
    expect(parseCount("1e3")).toBeNull();
    expect(parseCount("abc")).toBeNull();
  });
});

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createSaveQueue", () => {
  it("보내는 사이의 요청은 끝난 뒤 한 번으로 모인다", async () => {
    const waits: ReturnType<typeof deferred>[] = [];
    const save = vi.fn(() => {
      const d = deferred();
      waits.push(d);
      return d.promise;
    });
    const q = createSaveQueue(save, vi.fn());
    q.request();
    q.request();
    q.request();
    expect(save).toHaveBeenCalledTimes(1);
    expect(q.busy()).toBe(true);
    waits[0].resolve();
    await tick();
    expect(save).toHaveBeenCalledTimes(2);
    waits[1].resolve();
    await tick();
    expect(save).toHaveBeenCalledTimes(2);
    expect(q.busy()).toBe(false);
  });

  it("실패하면 알리고 남은 요청을 버린다", async () => {
    const d = deferred();
    const save = vi.fn(() => d.promise);
    const onFail = vi.fn();
    const q = createSaveQueue(save, onFail);
    q.request();
    q.request();
    d.reject(new Error("no"));
    await tick();
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(q.busy()).toBe(false);
  });
});
