import { describe, expect, it } from "vitest";
import {
  RELAY_RECENT_MAX,
  parseRelayInput,
  parseRelayRecent,
  pushRelayRecent,
  relayLabel,
  serializeRelayRecent,
} from "$lib/web/relay-input";

describe("parseRelayInput — 적은 글 → 중계 주소", () => {
  it("포트만 = 메인 PC 의 localhost", () => {
    expect(parseRelayInput("5173")).toEqual({ ok: true, url: "http://localhost:5173/", label: "localhost:5173" });
    expect(parseRelayInput(" :5173 ")).toEqual({ ok: true, url: "http://localhost:5173/", label: "localhost:5173" });
    expect(parseRelayInput("5173/docs")).toEqual({ ok: true, url: "http://localhost:5173/docs", label: "localhost:5173/docs" });
    expect(parseRelayInput("5173?x=1")).toEqual({ ok: true, url: "http://localhost:5173/?x=1", label: "localhost:5173/?x=1" });
  });

  it("스킴 없는 루프백 주소 = 앞에 http://", () => {
    expect(parseRelayInput("localhost:8000/docs")).toEqual({ ok: true, url: "http://localhost:8000/docs", label: "localhost:8000/docs" });
    expect(parseRelayInput("127.0.0.1:3000")).toEqual({ ok: true, url: "http://127.0.0.1:3000", label: "127.0.0.1:3000" });
    expect(parseRelayInput("[::1]:3000")).toEqual({ ok: true, url: "http://[::1]:3000", label: "[::1]:3000" });
    expect(parseRelayInput("LOCALHOST:5173")).toEqual({ ok: true, url: "http://LOCALHOST:5173", label: "localhost:5173" });
  });

  it("http:// 로 적은 것은 그대로", () => {
    expect(parseRelayInput("http://localhost:5173/x")).toEqual({ ok: true, url: "http://localhost:5173/x", label: "localhost:5173/x" });
  });

  it("거절 까닭을 가른다", () => {
    expect(parseRelayInput("")).toEqual({ ok: false, reason: "empty" });
    expect(parseRelayInput("   ")).toEqual({ ok: false, reason: "empty" });
    expect(parseRelayInput("https://localhost")).toEqual({ ok: false, reason: "https" });
    expect(parseRelayInput("HTTPS://localhost:5173/")).toEqual({ ok: false, reason: "https" });
    for (const s of ["192.168.0.10:3000", "example.com", "http://example.com/", "ws://localhost:5173", "localhost.evil.com:80", "ftp://localhost"]) {
      expect(parseRelayInput(s), s).toEqual({ ok: false, reason: "not-loopback" });
    }
    for (const s of ["0", "99999", "localhost:0", "localhost:abc", "http://localhost:5173/.aynx-relay/x", "http://user@localhost/", "local host", "[::1"]) {
      expect(parseRelayInput(s), s).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("URL 파서가 풀어 주는 꼴(0x7f.1 · 2130706433)은 루프백이 아니다", () => {
    expect(parseRelayInput("0x7f.1:80").ok).toBe(false);
    expect(parseRelayInput("http://2130706433/").ok).toBe(false);
  });
});

describe("relayLabel", () => {
  it("경로가 / 뿐이면 뺀다 · 아니면 null", () => {
    expect(relayLabel("http://localhost:5173/")).toBe("localhost:5173");
    expect(relayLabel("http://localhost")).toBe("localhost:80");
    expect(relayLabel("http://127.0.0.1:3000/admin?a=1")).toBe("127.0.0.1:3000/admin?a=1");
    expect(relayLabel("https://localhost/")).toBeNull();
  });
});

describe("최근 목록", () => {
  it("망가진 저장 값 = 빈 목록", () => {
    for (const raw of [null, "", "{", "{}", "1", '"x"', "null"]) expect(parseRelayRecent(raw)).toEqual([]);
  });

  it("문자열 · 중계 대상만 · 같은 대상은 하나 · 다섯까지", () => {
    const raw = JSON.stringify([
      "http://localhost:5173/",
      3,
      "https://localhost/",
      "http://example.com/",
      "http://localhost:5173",
      "http://localhost:1/",
      "http://localhost:2/",
      "http://localhost:3/",
      "http://localhost:4/",
      "http://localhost:5/",
    ]);
    expect(parseRelayRecent(raw)).toEqual([
      "http://localhost:5173/",
      "http://localhost:1/",
      "http://localhost:2/",
      "http://localhost:3/",
      "http://localhost:4/",
    ]);
  });

  it("넣기 — 맨 앞 · 같은 대상은 앞으로 옮김 · 최대 다섯 · 열 수 없는 값은 넣지 않음", () => {
    let list: string[] = [];
    list = pushRelayRecent(list, "http://localhost:5173/");
    list = pushRelayRecent(list, "http://localhost:8000/docs");
    expect(list).toEqual(["http://localhost:8000/docs", "http://localhost:5173/"]);
    list = pushRelayRecent(list, "http://localhost:5173");
    expect(list).toEqual(["http://localhost:5173", "http://localhost:8000/docs"]);
    for (let p = 1; p <= 6; p += 1) list = pushRelayRecent(list, `http://localhost:${p}/`);
    expect(list).toHaveLength(RELAY_RECENT_MAX);
    expect(list[0]).toBe("http://localhost:6/");
    expect(pushRelayRecent(["http://localhost:1/"], "https://localhost/")).toEqual(["http://localhost:1/"]);
  });

  it("직렬화 ↔ 해석", () => {
    const list = ["http://localhost:5173/", "http://[::1]:3000"];
    expect(parseRelayRecent(serializeRelayRecent(list))).toEqual(list);
  });
});
