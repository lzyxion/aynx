import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceShareAvailable, doneDeviceShare, parseDeviceShare, peekDeviceShare, readDeviceShareFile } from "./device-share";

const g = globalThis as unknown as { __AYNX_DEVICE__?: unknown };

afterEach(() => {
  delete g.__AYNX_DEVICE__;
});

describe("이음매가 없으면", () => {
  it("peek 은 null · file 은 거절 · done 은 아무 일 없음", async () => {
    expect(deviceShareAvailable()).toBe(false);
    expect(await peekDeviceShare()).toBeNull();
    await expect(readDeviceShareFile(1, 0)).rejects.toThrow();
    expect(() => doneDeviceShare(1)).not.toThrow();
  });

  it("손잡이가 하나라도 함수가 아니면 없는 것으로 본다", async () => {
    g.__AYNX_DEVICE__ = { share: { peek: () => Promise.resolve({ sid: 1 }), file: "x", done: () => {} } };
    expect(deviceShareAvailable()).toBe(false);
    expect(await peekDeviceShare()).toBeNull();
  });
});

describe("이음매가 있으면", () => {
  it("peek 값을 다듬어 돌려준다", async () => {
    g.__AYNX_DEVICE__ = {
      share: {
        peek: () => Promise.resolve({ sid: 7, text: "hi", cut: true, files: [{ name: "a.png", mime: "image/png", size: 3 }], skipped: 2 }),
        file: () => Promise.resolve(new File(["x"], "a.png")),
        done: () => {},
      },
    };
    expect(await peekDeviceShare()).toEqual({
      sid: 7,
      text: "hi",
      cut: true,
      files: [{ name: "a.png", mime: "image/png", size: 3 }],
      skipped: 2,
    });
  });

  it("peek 이 던지면 null", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    g.__AYNX_DEVICE__ = { share: { peek: () => Promise.reject(new Error("x")), file: () => Promise.reject(), done: () => {} } };
    expect(await peekDeviceShare()).toBeNull();
    warn.mockRestore();
  });

  it("file · done 은 이음매에 그대로 넘긴다", async () => {
    const file = vi.fn(() => Promise.resolve(new File(["x"], "a")));
    const done = vi.fn();
    g.__AYNX_DEVICE__ = { share: { peek: () => Promise.resolve(null), file, done } };
    const progress = () => {};
    await readDeviceShareFile(3, 1, progress);
    expect(file).toHaveBeenCalledWith(3, 1, progress);
    doneDeviceShare(3);
    expect(done).toHaveBeenCalledWith(3);
  });
});

describe("parseDeviceShare", () => {
  it("모양이 어긋나면 null", () => {
    expect(parseDeviceShare(null)).toBeNull();
    expect(parseDeviceShare({ text: "x" })).toBeNull();
    expect(parseDeviceShare({ sid: 1, files: [{ name: 3 }] })).toBeNull();
  });

  it("빈 글은 null · 빠진 칸은 기본값", () => {
    expect(parseDeviceShare({ sid: 1, text: "" })).toEqual({ sid: 1, text: null, cut: false, files: [], skipped: 0 });
  });
});
