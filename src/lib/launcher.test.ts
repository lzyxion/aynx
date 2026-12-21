import { describe, expect, it } from "vitest";
import {
  launcherSeed,
  placeDefaultPalette,
  shellColumn,
} from "$lib/launcher";

/** 시작 화면(launcher)의 규칙 (docs/log/2026-09-25-launcher.md) */

const sh = (...ids: string[]) => ids.map((id) => ({ id }));

describe("shellColumn — 셸 단의 줄", () => {
  it("기본 셸이 맨 위, 나머지는 감지 순서", () => {
    expect(shellColumn(sh("cmd", "pwsh", "wsl:Ubuntu"), "pwsh").shells.map((s) => s.id)).toEqual(["pwsh", "cmd", "wsl:Ubuntu"]);
  });
  it("기본이 목록에 없으면 순서 그대로", () => {
    expect(shellColumn(sh("a", "b"), "zzz").shells.map((s) => s.id)).toEqual(["a", "b"]);
  });
  it("예약 슬롯 없이 셸이 다섯까지", () => {
    expect(shellColumn(sh("a", "b", "c", "d", "e", "f"), "f").shells.map((s) => s.id)).toEqual(["f", "a", "b", "c", "d"]);
    expect(shellColumn(sh("a"), "a").shells).toHaveLength(1);
  });
});

describe("launcherSeed — 타자가 팔레트를 연다", () => {
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; isComposing: boolean }> = {}) =>
    launcherSeed({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods });

  it("글자 하나는 그 글자로", () => {
    expect(k("w")).toBe("w");
    expect(k("W")).toBe("W");
    expect(k(">")).toBe(">");
  });

  it("스페이스·화살표·Enter·수식 조합은 아니다", () => {
    expect(k(" ")).toBeNull();
    expect(k("ArrowDown")).toBeNull();
    expect(k("Enter")).toBeNull();
    expect(k("w", { ctrlKey: true })).toBeNull();
    expect(k("w", { altKey: true })).toBeNull();
  });

  it("IME 조합 시작은 빈 칸으로 연다", () => {
    expect(k("Process")).toBe("");
    expect(k("ㅎ", { isComposing: true })).toBe("");
  });
});

describe("placeDefaultPalette — 칸 없이 여는 팔레트는 타일 캔버스 기준", () => {
  it("캔버스 가로 가운데 · 캔버스 위 + 높이의 12%", () => {
    // 상태바 위: 캔버스가 창 전폭, 위 67
    expect(placeDefaultPalette({ left: 0, top: 67, width: 1100, height: 733 }, 1100, 800)).toEqual({
      left: 270,
      top: 67 + 733 * 0.12,
      width: 560,
      maxHeight: 560,
    });
  });

  it("상태바가 왼쪽 기둥이면 캔버스 가운데로 비켜 선다(창 가운데가 아니라)", () => {
    const r = placeDefaultPalette({ left: 48, top: 40, width: 1052, height: 760 }, 1100, 800);
    expect(r.left + r.width / 2).toBe(48 + 1052 / 2);
    expect(r.top).toBeCloseTo(40 + 760 * 0.12);
  });

  it("창보다 넓으면 좌우 여백 안으로, 가운데가 가장자리에 붙어도 화면 밖으로 안 나간다", () => {
    expect(placeDefaultPalette({ left: 0, top: 40, width: 400, height: 700 }, 400, 800)).toMatchObject({ left: 16, width: 368 });
    expect(placeDefaultPalette({ left: 900, top: 40, width: 100, height: 700 }, 1100, 800)).toMatchObject({ left: 1100 - 16 - 560 });
  });

  it("낮은 창 — 아래 자리가 모자라면 끌어올리고, 높이 상한은 바닥까지", () => {
    const r = placeDefaultPalette({ left: 0, top: 100, width: 1100, height: 250 }, 1100, 350);
    expect(r.top).toBe(350 - 16 - 280);
    expect(r.maxHeight).toBeCloseTo(245); // 70vh (바닥까지 = 280 보다 작다)
  });
});
