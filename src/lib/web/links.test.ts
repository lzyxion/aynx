import { describe, expect, it } from "vitest";
import { isHttpLink, linkIcon, linkMenuTarget, other, pickReuseTile, sameWebPage, webLinkRoute, type WebLinkTarget } from "./links";

const env = (setting: WebLinkTarget, remote = false) => ({ setting, remote });

describe("webLinkRoute — 웹 링크를 열 곳", () => {
  it("설정을 따르고 reverse 는 반대쪽이다", () => {
    const url = "https://example.com/a";
    expect(webLinkRoute(url, {}, env("tile"))).toBe("tile");
    expect(webLinkRoute(url, { reverse: true }, env("tile"))).toBe("external");
    expect(webLinkRoute(url, {}, env("external"))).toBe("external");
    expect(webLinkRoute(url, { reverse: true }, env("external"))).toBe("tile");
  });

  it("`to` 는 설정 · reverse 를 보지 않는다(포워딩 단추 · 페이지의 새 창)", () => {
    const url = "http://127.0.0.1:3000/";
    expect(webLinkRoute(url, { to: "tile", reverse: true }, env("external"))).toBe("tile");
    expect(webLinkRoute(url, { to: "external" }, env("tile"))).toBe("external");
  });

  it("원격 창은 늘 그 기기의 브라우저다 — 메인 PC 타일로 여는 길이 없다", () => {
    const url = "https://example.com/";
    expect(webLinkRoute(url, {}, env("tile", true))).toBe("external");
    expect(webLinkRoute(url, { reverse: true }, env("external", true))).toBe("external");
    expect(webLinkRoute(url, { to: "tile" }, env("tile", true))).toBe("external");
  });

  it("http · https 밖의 스킴은 맡지 않는다 — 부르는 쪽이 하던 대로", () => {
    for (const url of ["mailto:a@b.c", "file:///C:/x.md", "javascript:alert(1)", "tauri://localhost/", "about:blank", "", "example.com", "https://"]) {
      expect(webLinkRoute(url, {}, env("tile")), url).toBeNull();
    }
  });

  it("타일이 열 수 없는 주소(앱 호스트 · 너무 긴 주소)는 외부 브라우저로", () => {
    expect(webLinkRoute("http://tauri.localhost/x", {}, env("tile"))).toBe("external");
    expect(webLinkRoute(`https://a.com/${"x".repeat(17 * 1024)}`, {}, env("tile"))).toBe("external");
  });
});

describe("pickReuseTile — 링크를 열 열린 브라우저 타일", () => {
  const tiles = [
    { id: "a", used: 3 },
    { id: "b", used: 7 },
    { id: "c", used: 7 },
  ];

  it("가장 최근에 쓴 것 · 같으면 앞의 것 · 하나면 그것", () => {
    expect(pickReuseTile({}, true, tiles)).toBe("b");
    expect(pickReuseTile({}, true, [{ id: "x", used: 0 }])).toBe("x");
    expect(pickReuseTile({ reverse: true }, true, tiles)).toBe("b");
  });

  it("없거나 · 스위치가 꺼졌거나 · 새 타일을 고른 곳이면 새 타일", () => {
    expect(pickReuseTile({}, true, [])).toBeNull();
    expect(pickReuseTile({}, false, tiles)).toBeNull();
    expect(pickReuseTile({ fresh: true, to: "tile" }, true, tiles)).toBeNull();
  });
});

describe("sameWebPage — 같은 주소의 페이지 탭", () => {
  it("URL 정규화 뒤 정확히 같을 때만(해시 포함)", () => {
    expect(sameWebPage("https://A.com", "https://a.com/")).toBe(true);
    expect(sameWebPage("https://a.com/x#h", "https://a.com/x#h")).toBe(true);
    expect(sameWebPage("https://a.com/x#h", "https://a.com/x")).toBe(false);
    expect(sameWebPage("https://a.com/x?q=1", "https://a.com/x")).toBe(false);
    expect(sameWebPage("http://a.com/", "https://a.com/")).toBe(false);
  });

  it("빈 주소(빈 새 탭) · 깨진 주소는 어느 것과도 같지 않다", () => {
    expect(sameWebPage("", "")).toBe(false);
    expect(sameWebPage("", "https://a.com/")).toBe(false);
    expect(sameWebPage("not a url", "not a url")).toBe(false);
  });
});

describe("링크 메뉴", () => {
  it("웹 주소 · 메인 PC 창일 때만 설정 쪽을 알려 반대쪽 줄이 선다", () => {
    expect(linkMenuTarget("https://a.com/", env("tile"))).toBe("tile");
    expect(linkMenuTarget("https://a.com/", env("external"))).toBe("external");
    expect(linkMenuTarget("https://a.com/", env("tile", true))).toBeNull();
    expect(linkMenuTarget("mailto:a@b.c", env("tile"))).toBeNull();
    expect(linkMenuTarget(null, env("tile"))).toBeNull();
  });

  it("아이콘이 갈 곳을 말한다(지구본 = 브라우저 타일)", () => {
    expect(linkIcon("tile")).toBe("globe");
    expect(linkIcon("external")).toBe("external");
    expect(linkIcon(null)).toBe("external");
    expect(other("tile")).toBe("external");
    expect(other("external")).toBe("tile");
  });

  it("isHttpLink", () => {
    expect(isHttpLink("HTTPS://A.COM")).toBe(true);
    expect(isHttpLink("http://[::1]:8080/")).toBe(true);
    expect(isHttpLink("ftp://a.com/")).toBe(false);
  });
});
