import { describe, expect, it } from "vitest";
import {
  SEARCH_ENGINE_URLS,
  WEB_URL_MAX,
  addressOrSearch,
  addressParts,
  localPageName,
  localPageUrl,
  localPageUrlOf,
  webHost,
  webSearchUrl,
  webUrlAllowed,
  type SearchEngine,
} from "./url";

const open = (v: string) => addressOrSearch(v, "google");
const google = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

describe("주소 칸의 글 → 열 주소", () => {
  it("스킴이 없으면 https", () => {
    expect(open("example.com")).toBe("https://example.com/");
    expect(open("  example.com/a?q=1#h ")).toBe("https://example.com/a?q=1#h");
    expect(open("docs.rs/serde")).toBe("https://docs.rs/serde");
    expect(open("sub.example.co.kr")).toBe("https://sub.example.co.kr/");
    expect(open("//cdn.example.com/x")).toBe("https://cdn.example.com/x");
    expect(open("192.168.0.1")).toBe("https://192.168.0.1/");
    expect(open("[fe80::1]")).toBe("https://[fe80::1]/");
    expect(open("한국.kr")).toBe("https://xn--3e0b707e.kr/");
  });

  it("로컬 · 포트를 붙인 주소는 http", () => {
    expect(open("localhost")).toBe("http://localhost/");
    expect(open("localhost:3000")).toBe("http://localhost:3000/");
    expect(open("127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080/x");
    expect(open("10.0.0.5:8080")).toBe("http://10.0.0.5:8080/");
    expect(open("[::1]:5173")).toBe("http://[::1]:5173/");
    expect(open("devbox:8080")).toBe("http://devbox:8080/");
  });

  it("스킴을 쓴 주소는 그대로", () => {
    expect(open("http://example.com")).toBe("http://example.com/");
    expect(open("HTTPS://Example.com/A")).toBe("https://example.com/A");
    expect(open("http://devbox")).toBe("http://devbox/");
    expect(open("https://example.com/a b")).toBe("https://example.com/a%20b");
    expect(open("about:blank")).toBe("about:blank");
  });

  it("주소 모양이 아니면 검색", () => {
    for (const v of [
      "hello",
      "devbox",
      "a b",
      "c++ 튜토리얼",
      "C++",
      "std::vector",
      "re:invent",
      "1.5",
      "v1.2.3",
      "a.b",
      "e.g.",
      "me@example.com",
      "example.com/a b",
      "localhost 설정",
      "javascript: 배우기",
      "http: 뭐야",
      "https://example.com 이 안 열림",
      "// 주석",
    ]) {
      expect(open(v), v).toBe(google(v.trim()));
    }
  });

  it("끝 라벨은 목록 없이 모양만 본다 — 점 뒤 두 글자 이상이면 주소", () => {
    expect(open("node.js")).toBe("https://node.js/");
  });

  it("막는 스킴 · 로컬 경로는 검색으로도 보내지 않는다", () => {
    for (const v of [
      "",
      "   ",
      "javascript:alert(1)",
      "javascript:alert(1) // 띄어쓰기",
      "JavaScript:",
      "file:///C:/x.txt",
      "file://server/share/x.html",
      "data:text/html,<b>hi there</b>",
      "edge://settings",
      "chrome://flags",
      "view-source:https://example.com",
      "mailto:a@example.com",
      "ms-settings:display",
      "vscode://file/x",
      "tauri://localhost",
      "C:\\Users\\me\\a.html",
      "C:/Users/me/My Documents/a.html",
      "\\\\server\\share\\x",
      "about:config",
      "about:blank?x",
    ]) {
      expect(open(v), v).toBeNull();
    }
  });

  it("주소 칸의 로컬 페이지 주소는 그대로(맨 경로는 위에서 null)", () => {
    expect(open("file:///C:/x.html")).toBe("file:///C:/x.html");
    expect(open(" file:///C:/My Documents/x.HTM ")).toBe("file:///C:/My%20Documents/x.HTM");
  });

  it("주소 모양인데 열 수 없으면 null", () => {
    for (const v of [
      "https://tauri.localhost/",
      "http://ipc.localhost",
      "http://asset.localhost/x",
      "tauri.localhost",
      "http://",
      "//a b",
      "999.1.1.1",
    ]) {
      expect(open(v), v).toBeNull();
    }
    expect(open(`example.com/${"a".repeat(WEB_URL_MAX)}`)).toBeNull();
    expect(open("a ".repeat(WEB_URL_MAX / 2))).toBeNull();
  });

  it("검색 엔진마다 주소 · 모두 페이지가 갈 수 있는 https", () => {
    const want: Record<SearchEngine, string> = {
      google: "https://www.google.com/search?q=a%20%26%20b%23c",
      naver: "https://search.naver.com/search.naver?query=a%20%26%20b%23c",
      bing: "https://www.bing.com/search?q=a%20%26%20b%23c",
      duckduckgo: "https://duckduckgo.com/?q=a%20%26%20b%23c",
    };
    for (const engine of Object.keys(SEARCH_ENGINE_URLS) as SearchEngine[]) {
      const url = addressOrSearch("a & b#c", engine);
      expect(url).toBe(want[engine]);
      expect(webUrlAllowed(url ?? "")).toBe(true);
    }
    expect(webSearchUrl("x", "toString" as SearchEngine)).toBe(google("x"));
  });

  it("저장 · 복원의 문도 같은 판정", () => {
    expect(webUrlAllowed("https://example.com/")).toBe(true);
    expect(webUrlAllowed("about:blank")).toBe(true);
    expect(webUrlAllowed("example.com")).toBe(false);
    expect(webUrlAllowed("tauri://localhost")).toBe(false);
  });
});

describe("로컬 페이지 — 사람이 연 이 PC 의 html 파일", () => {
  // Rust `web_tile/url.rs` 의 `local_html_pages_only` 와 같은 표
  it("드라이브의 .html · .htm 만", () => {
    for (const u of [
      "file:///C:/x.html",
      "file:///c:/a/b/index.htm",
      "file:///C:/a%20b/%ED%95%9C%EA%B8%80/x.html",
      "file:///D:/Docs/REPORT.HTML",
      "FILE:///C:/x.Htm",
      "file:///C:/x.html#top",
      "file:///C:/x.html?a=1",
      "file:///C:/a%23b%25c.html",
    ]) {
      expect(localPageUrl(u), u).toBe(true);
      expect(webUrlAllowed(u), u).toBe(false);
    }
    for (const u of [
      "file://server/share/x.html",
      "file:////server/share/x.html",
      "file://///server/share/x.html",
      "file:///\\\\server\\share\\x.html",
      "file://localhost/C:/x.html",
      "file:///C:/x.txt",
      "file:///C:/x.html.txt",
      "file:///C:/dir/",
      "file:///C:/x",
      "file:///C:/xhtml",
      "file:///x.html",
      "file:/C:/x.html",
      "https://example.com/x.html",
      "C:\\x.html",
      "",
    ]) {
      expect(localPageUrl(u), u).toBe(false);
    }
  });

  it("경로 → 주소 · 조각마다 인코딩", () => {
    expect(localPageUrlOf("C:\\a b\\한글\\x.html")).toBe("file:///C:/a%20b/%ED%95%9C%EA%B8%80/x.html");
    expect(localPageUrlOf("d:/docs/Report.HTM")).toBe("file:///d:/docs/Report.HTM");
    expect(localPageUrlOf("C:\\a\\#1 ?x 100%.html")).toBe("file:///C:/a/%231%20%3Fx%20100%25.html");
    for (const p of ["C:\\a\\x.md", "C:\\a\\", "\\\\server\\share\\x.html", "//server/share/x.html", "/home/me/x.html", "x.html", ""]) {
      expect(localPageUrlOf(p), p).toBeNull();
    }
    const url = localPageUrlOf("C:\\a\\#1 ?x 100%.html") ?? "";
    expect(localPageUrl(url)).toBe(true);
    expect(localPageName(url)).toBe("#1 ?x 100%.html");
    expect(localPageName("https://example.com/x.html")).toBe("");
  });
});

describe("호스트 · 주소 조각", () => {
  it("http(s) 만 호스트 · 앞의 www. 는 뗀다", () => {
    expect(webHost("https://www.example.com/x")).toBe("example.com");
    expect(webHost("http://localhost:3000/")).toBe("localhost");
    expect(webHost("about:blank")).toBe("");
    expect(webHost("")).toBe("");
  });

  it("호스트만 따로", () => {
    expect(addressParts("https://example.com/a?b#c")).toEqual({ scheme: "https://", host: "example.com", rest: "/a?b#c" });
    expect(addressParts("http://localhost:3000")).toEqual({ scheme: "http://", host: "localhost:3000", rest: "" });
    expect(addressParts("about:blank")).toEqual({ scheme: "", host: "", rest: "about:blank" });
  });
});
