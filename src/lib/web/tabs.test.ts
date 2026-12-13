import { describe, expect, it } from "vitest";
import {
  MAX_WEB_TABS,
  addWebTab,
  closeOtherWebTabs,
  closeWebTab,
  moveWebTab,
  noteWebTab,
  selectWebTab,
  stepWebTab,
  webSpecFromTabs,
  webTabsFromSpec,
  type WebTab,
  type WebTabs,
} from "./tabs";
import { saveWebSpec } from "./spec";

const keys = (): (() => string) => {
  let n = 0;
  return () => `k${++n}`;
};
const tab = (key: string, url = `https://${key}.com/`, title = key): WebTab => ({ key, url, title });
const of = (n: number, at = 0): WebTabs => ({ tabs: Array.from({ length: n }, (_, i) => tab(`t${i}`)), at });
const order = (s: WebTabs): string[] => s.tabs.map((t) => t.key);

describe("명세 ⇄ 페이지 탭", () => {
  it("탭 없는 명세는 탭 하나 · 없는 명세는 빈 탭 하나", () => {
    expect(webTabsFromSpec({ url: "https://a.com/", title: "A" }, keys())).toEqual({
      tabs: [{ key: "k1", url: "https://a.com/", title: "A" }],
      at: 0,
    });
    expect(webTabsFromSpec(undefined, keys())).toEqual({ tabs: [{ key: "k1", url: "", title: "" }], at: 0 });
  });

  it("탭 목록과 고른 자리를 읽는다", () => {
    const s = webTabsFromSpec(
      { url: "https://b.com/", tabs: [{ url: "https://a.com/" }, { url: "https://b.com/", title: "B" }], at: 1 },
      keys(),
    );
    expect(s.at).toBe(1);
    expect(s.tabs.map((t) => [t.key, t.url, t.title])).toEqual([
      ["k1", "https://a.com/", ""],
      ["k2", "https://b.com/", "B"],
    ]);
  });

  it("탭 하나면 tabs · at 없이 · 둘 이상이면 고른 탭이 맨 위", () => {
    expect(webSpecFromTabs({ tabs: [tab("a")], at: 0 })).toEqual({ url: "https://a.com/", title: "a" });
    const two = webSpecFromTabs({ tabs: [tab("a"), tab("b", "https://b.com/", "")], at: 1 });
    expect(JSON.stringify(two)).toBe(
      '{"url":"https://b.com/","tabs":[{"url":"https://a.com/","title":"a"},{"url":"https://b.com/"}],"at":1}',
    );
    expect(saveWebSpec(two)).toEqual(two);
  });

  it("오가도 같은 명세", () => {
    const spec = saveWebSpec({ url: "", tabs: [{ url: "https://a.com/", title: "A" }, { url: "" }], at: 0 });
    expect(webSpecFromTabs(webTabsFromSpec(spec, keys()))).toEqual(spec);
  });
});

describe("페이지 탭 더하기", () => {
  it("기본은 고른 탭 바로 뒤에 · 고른다", () => {
    const s = addWebTab(of(3, 1), tab("n"))!;
    expect(order(s)).toEqual(["t0", "t1", "n", "t2"]);
    expect(s.at).toBe(2);
  });

  it("고르지 않으면 고른 탭을 따라간다", () => {
    const s = addWebTab(of(3, 1), tab("n"), 0, false)!;
    expect(order(s)).toEqual(["n", "t0", "t1", "t2"]);
    expect(s.at).toBe(2);
    expect(addWebTab(of(3, 1), tab("n"), 3, false)!.at).toBe(1);
  });

  it("범위 밖 자리는 끝으로 맞춘다", () => {
    expect(order(addWebTab(of(2), tab("n"), 99)!)).toEqual(["t0", "t1", "n"]);
    expect(order(addWebTab(of(2), tab("n"), -5)!)).toEqual(["n", "t0", "t1"]);
  });

  it("꽉 찼으면 null", () => {
    expect(addWebTab(of(MAX_WEB_TABS), tab("n"))).toBeNull();
    expect(addWebTab(of(MAX_WEB_TABS - 1), tab("n"))?.tabs).toHaveLength(MAX_WEB_TABS);
  });
});

describe("페이지 탭 닫기", () => {
  it("고른 탭을 닫으면 오른쪽 이웃 · 끝이면 왼쪽", () => {
    const mid = closeWebTab(of(3, 1), 1);
    expect(order(mid)).toEqual(["t0", "t2"]);
    expect(mid.tabs[mid.at]!.key).toBe("t2");
    const last = closeWebTab(of(3, 2), 2);
    expect(last.tabs[last.at]!.key).toBe("t1");
  });

  it("고르지 않은 탭을 닫으면 고른 탭은 그대로", () => {
    const s = closeWebTab(of(3, 2), 0);
    expect(s.tabs[s.at]!.key).toBe("t2");
    expect(closeWebTab(of(3, 0), 2).at).toBe(0);
  });

  it("마지막 하나는 닫지 않는다", () => {
    const s = of(1);
    expect(closeWebTab(s, 0)).toBe(s);
  });

  it("범위 밖이면 그대로", () => {
    const s = of(2);
    expect(closeWebTab(s, 2)).toBe(s);
    expect(closeWebTab(s, -1)).toBe(s);
  });

  it("다른 탭 모두 닫기", () => {
    expect(closeOtherWebTabs(of(3, 0), 2)).toEqual({ tabs: [tab("t2")], at: 0 });
    const one = of(1);
    expect(closeOtherWebTabs(one, 0)).toBe(one);
    const s = of(2);
    expect(closeOtherWebTabs(s, 5)).toBe(s);
  });
});

describe("페이지 탭 옮기기 · 고르기", () => {
  it("옮겨도 고른 탭은 그대로", () => {
    const s = moveWebTab(of(4, 1), 1, 3);
    expect(order(s)).toEqual(["t0", "t2", "t3", "t1"]);
    expect(s.at).toBe(3);
    const t = moveWebTab(of(4, 2), 0, 3);
    expect(order(t)).toEqual(["t1", "t2", "t3", "t0"]);
    expect(t.tabs[t.at]!.key).toBe("t2");
  });

  it("같은 자리 · 범위 밖이면 그대로", () => {
    const s = of(3);
    expect(moveWebTab(s, 1, 1)).toBe(s);
    expect(moveWebTab(s, 0, 3)).toBe(s);
    expect(moveWebTab(s, -1, 0)).toBe(s);
  });

  it("고르기 — 같은 자리 · 범위 밖이면 그대로", () => {
    const s = of(3);
    expect(selectWebTab(s, 2).at).toBe(2);
    expect(selectWebTab(s, 0)).toBe(s);
    expect(selectWebTab(s, 3)).toBe(s);
  });

  it("다음 · 이전은 끝에서 돈다 · 하나면 그대로", () => {
    expect(stepWebTab(of(3, 2), 1).at).toBe(0);
    expect(stepWebTab(of(3, 0), -1).at).toBe(2);
    expect(stepWebTab(of(3, 1), 1).at).toBe(2);
    const one = of(1);
    expect(stepWebTab(one, 1)).toBe(one);
  });
});

describe("페이지가 알린 주소 · 제목 적기", () => {
  it("그 탭에만 적고 제목은 다듬는다", () => {
    const s = noteWebTab(of(2, 0), "t1", "https://x.com/", "  X ");
    expect(s.tabs[1]).toEqual({ key: "t1", url: "https://x.com/", title: "X" });
    expect(s.tabs[0]).toEqual(tab("t0"));
    expect(s.at).toBe(0);
  });

  it("로컬 html 페이지도 적는다", () => {
    expect(noteWebTab(of(1), "t0", "file:///C:/a/x.html", "X").tabs[0]!.url).toBe("file:///C:/a/x.html");
  });

  it("적을 수 없는 주소 · 없는 열쇠 · 같은 값이면 그대로", () => {
    const s = of(2);
    expect(noteWebTab(s, "t0", "chrome-error://chromewebdata/", "x")).toBe(s);
    expect(noteWebTab(s, "t0", "https://tauri.localhost/", "x")).toBe(s);
    expect(noteWebTab(s, "nope", "https://x.com/", "x")).toBe(s);
    expect(noteWebTab(s, "t0", "https://t0.com/", " t0 ")).toBe(s);
  });
});
