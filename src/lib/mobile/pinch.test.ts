import { describe, expect, it } from "vitest";
import { PINCH_SLOP, PinchRatio } from "./pinch";

const at = (x: number, y = 0) => ({ clientX: x, clientY: y });

describe("두 손가락 배율", () => {
  it("문턱 전에는 재지 않고 · 넘은 자리에서 1 로 시작한다", () => {
    const p = new PinchRatio(at(0), at(100));
    expect(p.at(at(0), at(100 + PINCH_SLOP - 1))).toBeNull();
    expect(p.at(at(0), at(120))).toBe(1);
    expect(p.at(at(0), at(240))).toBe(2);
    expect(p.at(at(0), at(60))).toBe(0.5);
  });

  it("함께 움직이면(훑기) 재지 않는다 · 한 점에 겹쳐 닿아도 나누기가 깨지지 않는다", () => {
    const p = new PinchRatio(at(0), at(100));
    expect(p.at(at(300, 200), at(400, 200))).toBeNull();
    expect(new PinchRatio(at(5), at(5)).at(at(0), at(50))).toBe(1);
  });
});
