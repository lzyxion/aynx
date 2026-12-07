import { describe, expect, it } from "vitest";
import { FAVICON_ICON_MAX, faviconSource, headIconStep, originOf, validIcon } from "./favicon";

describe("faviconSource", () => {
  it("base64 만 PNG 데이터 URL 로", () => {
    expect(faviconSource("iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
  });

  it("빈 글자 · base64 가 아닌 것 · 너무 큰 것은 null", () => {
    expect(faviconSource("")).toBeNull();
    expect(faviconSource('x" onerror="alert(1)')).toBeNull();
    expect(faviconSource("ab cd")).toBeNull();
    expect(faviconSource("A".repeat(400_001))).toBeNull();
  });
});

describe("validIcon", () => {
  it("PNG 데이터 URL 만 · 한도 안에서", () => {
    expect(validIcon("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(validIcon("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(validIcon("data:image/png;base64,")).toBe(false);
    expect(validIcon("https://example.com/favicon.ico")).toBe(false);
    expect(validIcon(`data:image/png;base64,${"A".repeat(FAVICON_ICON_MAX)}`)).toBe(false);
    expect(validIcon(null)).toBe(false);
  });
});

describe("headIconStep", () => {
  const A = "https://a.example";
  const shown = { origin: A, icon: "data:image/png;base64,AAAA" };

  it("아이콘이 오면 건다", () => {
    expect(headIconStep(null, A, shown.icon)).toBe("set");
    expect(headIconStep(shown, "https://b.example", shown.icon)).toBe("set");
  });

  it("같은 사이트의 새 문서가 아직 알리지 않았으면 앞의 것을 둔다", () => {
    expect(headIconStep(shown, A, null)).toBe("hold");
  });

  it("다른 사이트 · 페이지 없음 · 보이던 것이 없으면 걷는다", () => {
    expect(headIconStep(shown, "https://b.example", null)).toBe("drop");
    expect(headIconStep(shown, null, null)).toBe("drop");
    expect(headIconStep(null, A, null)).toBe("drop");
  });
});

describe("originOf", () => {
  it("http · https 의 출처", () => {
    expect(originOf("https://example.com/a?b#c")).toBe("https://example.com");
    expect(originOf("http://localhost:5173/")).toBe("http://localhost:5173");
  });

  it("그 밖의 주소는 null", () => {
    expect(originOf("about:blank")).toBeNull();
    expect(originOf("")).toBeNull();
  });
});
