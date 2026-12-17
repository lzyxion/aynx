import { afterEach, describe, expect, it, vi } from "vitest";
import { bootMark } from "./boot-timing";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bootMark", () => {
  it("주 창은 부팅을 마칠 때만 반올림한 시각을 한 줄로 찍는다", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(performance, "now").mockReturnValueOnce(12.4).mockReturnValueOnce(45.6);
    bootMark("boot-start");
    expect(info).not.toHaveBeenCalled();
    bootMark("boot-done");
    expect(info).toHaveBeenCalledExactlyOnceWith("[boot] steps", expect.objectContaining({ "boot-start": 12, "boot-done": 46 }));
  });

  it("원격 창은 허용된 이름만 폴리필로 넘긴다", () => {
    const mark = vi.fn();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.stubGlobal("__AYNX_TIMING__", { mark });
    for (const name of ["", "A", "bad.key", "a/b", "a_b", "a b", "x".repeat(41)]) bootMark(name);
    bootMark("boot:term-themes");
    bootMark("9".repeat(40));
    bootMark("boot-done");
    expect(mark.mock.calls).toEqual([["boot:term-themes"], ["9".repeat(40)], ["boot-done"]]);
    expect(info).not.toHaveBeenCalled();
  });
});
