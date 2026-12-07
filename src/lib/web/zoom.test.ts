import { describe, expect, it } from "vitest";
import {
  MAX_WEB_ZOOMS,
  WEB_ZOOM_DEFAULT,
  WEB_ZOOM_MAX,
  WEB_ZOOM_MIN,
  clampZoom,
  isDefaultZoom,
  parseZoomMap,
  serializeZoomMap,
  stepZoom,
  withOriginZoom,
  zoomPercent,
} from "./zoom";

describe("zoom — 범위 · 단계 · 출처별 저장", () => {
  it("clampZoom · isDefaultZoom · zoomPercent", () => {
    expect(clampZoom(1)).toBe(WEB_ZOOM_DEFAULT);
    expect(clampZoom(0.1)).toBe(WEB_ZOOM_MIN);
    expect(clampZoom(10)).toBe(WEB_ZOOM_MAX);
    expect(clampZoom(NaN)).toBe(WEB_ZOOM_DEFAULT);
    expect(clampZoom(-2)).toBe(WEB_ZOOM_DEFAULT);
    expect(isDefaultZoom(1)).toBe(true);
    expect(isDefaultZoom(1.003)).toBe(true);
    expect(isDefaultZoom(1.1)).toBe(false);
    expect(zoomPercent(0.8999)).toBe(90);
    expect(zoomPercent(1.25)).toBe(125);
  });

  it("stepZoom — 단계 이동과 끝 경계", () => {
    expect(stepZoom(1.0, "in")).toBe(1.1);
    expect(stepZoom(1.0, "out")).toBe(0.9);
    expect(stepZoom(0.9, "in")).toBe(1.0);
    expect(stepZoom(1.1, "out")).toBe(1.0);
    expect(stepZoom(WEB_ZOOM_MAX, "in")).toBe(WEB_ZOOM_MAX);
    expect(stepZoom(WEB_ZOOM_MIN, "out")).toBe(WEB_ZOOM_MIN);
  });

  it("withOriginZoom · parseZoomMap · 상한", () => {
    let m: Readonly<Record<string, number>> = {};
    m = withOriginZoom(m, "https://example.com/path", 1.25);
    expect(m).toEqual({ "https://example.com": 1.25 });
    expect(withOriginZoom(m, "https://example.com", 1.25)).toBe(m);
    expect(withOriginZoom(m, "about:blank", 1.5)).toBe(m);
    m = withOriginZoom(m, "https://example.com", 1.0);
    expect(m).toEqual({});

    let full: Readonly<Record<string, number>> = {};
    for (let i = 0; i < MAX_WEB_ZOOMS + 10; i++) {
      full = withOriginZoom(full, `https://s${i}.example.com`, 1.1);
    }
    expect(Object.keys(full)).toHaveLength(MAX_WEB_ZOOMS);
    expect(full["https://s0.example.com"]).toBeUndefined();
    expect(full[`https://s${MAX_WEB_ZOOMS + 9}.example.com`]).toBe(1.1);

    const parsed = parseZoomMap(
      JSON.stringify({
        "https://a.com/x": 1.25,
        "file:///C:/a": 1.5,
        "https://b.com": 1.0,
        "https://c.com": "bad",
      }),
    );
    expect(parsed).toEqual({ "https://a.com": 1.25 });
    expect(parseZoomMap(serializeZoomMap(parsed))).toEqual(parsed);
    expect(parseZoomMap("not-json")).toEqual({});
  });
});
