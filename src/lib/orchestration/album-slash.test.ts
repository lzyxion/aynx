import { describe, expect, it } from "vitest";
import { orch as ko } from "$lib/i18n/ko/orch";
import { orch as en } from "$lib/i18n/en/orch";
import { albumMentionMode, albumTyping, mentionedNames, parseAlbumSlash, seedNames, TILE_ALBUM_FAILURES, tileAlbumFailure, toggleMention } from "./album-slash";
import type { Key } from "$lib/i18n/keys";

const NAMES = ["구현", "리뷰", "Test Writer", "Fix"];

describe("/swarm 글 쪼개기", () => {
  it("목표와 멘션을 가른다 — 멘션은 글 어디에 있어도 떼고 빈칸은 한 칸", () => {
    expect(parseAlbumSlash("/swarm @구현 @리뷰 로그인 세션 만료 처리", NAMES)).toEqual({ goal: "로그인 세션 만료 처리", mentions: ["구현", "리뷰"] });
    expect(parseAlbumSlash("/swarm 로그인 @구현   고치기 @리뷰", NAMES)).toEqual({ goal: "로그인 고치기", mentions: ["구현", "리뷰"] });
  });
  it("아는 이름은 대소문자 무시 · 긴 것부터 · 빈칸 든 이름도 잡고 목록의 글자로 돌려준다", () => {
    expect(parseAlbumSlash("/SWARM @test writer @fix 경계 테스트", NAMES)).toEqual({ goal: "경계 테스트", mentions: ["Test Writer", "Fix"] });
  });
  it("모르는 @낱말도 멘션으로 넘긴다(판정은 서버) · 겹친 멘션은 하나", () => {
    expect(parseAlbumSlash("/swarm @nobody @구현 @구현 일", NAMES)).toEqual({ goal: "일", mentions: ["nobody", "구현"] });
  });
  it("줄 머리 · 빈칸 뒤의 @ 만 — 메일 주소 · 낱말 속 @ 는 글", () => {
    expect(parseAlbumSlash("/swarm a@b.com 으로 보내는 메일 고치기", NAMES)).toEqual({ goal: "a@b.com 으로 보내는 메일 고치기", mentions: [] });
  });
  it("@ 없는 글 · 목표 없는 글", () => {
    expect(parseAlbumSlash("/swarm 그냥 목표", NAMES)).toEqual({ goal: "그냥 목표", mentions: [] });
    expect(parseAlbumSlash("/swarm @구현", NAMES)).toEqual({ goal: "", mentions: ["구현"] });
    expect(parseAlbumSlash("/swarm", NAMES).goal).toBe("");
  });
  it("명령 판정 — `/swarm` 뒤가 빈칸이거나 끝 · `/swarms` 는 아니다 · `/swarm` 만 쳐도 멘션 칩 바가 연다", () => {
    expect([albumTyping("/swarm"), albumTyping("  /Swarm x"), albumTyping("/swarms x"), albumTyping("x /swarm")]).toEqual([true, true, false, false]);
    expect([albumMentionMode("/sw"), albumMentionMode("/swarm"), albumMentionMode("/swarm "), albumMentionMode("/swarm @")]).toEqual([false, true, true, true]);
  });
});

describe("멘션 후보 칩", () => {
  it("이미 멘션한 아는 이름만 고른 색", () => {
    expect(mentionedNames("/swarm @구현 @nobody 일", NAMES)).toEqual(["구현"]);
    expect(mentionedNames("그냥 글 @구현", NAMES)).toEqual([]);
  });
  it("누르면 `/swarm` 과 앞선 멘션 뒤에 `@이름 ` 을 넣는다", () => {
    expect(toggleMention("/swarm ", "구현", NAMES)).toBe("/swarm @구현 ");
    expect(toggleMention("/swarm", "구현", NAMES)).toBe("/swarm @구현 ");
    expect(toggleMention("/swarm 일 하기", "구현", NAMES)).toBe("/swarm @구현 일 하기");
    expect(toggleMention("/swarm @구현 일", "리뷰", NAMES)).toBe("/swarm @구현 @리뷰 일");
  });
  it("이미 멘션한 칩을 다시 누르면 뗀다", () => {
    expect(toggleMention("/swarm @구현 @리뷰 일", "구현", NAMES)).toBe("/swarm @리뷰 일");
    expect(mentionedNames(toggleMention("/swarm @구현 @리뷰 일", "리뷰", NAMES), NAMES)).toEqual(["구현"]);
  });
});

describe("이유 코드 → 문구", () => {
  it("서버 코드마다 ko · en 문구가 있다", () => {
    for (const code of TILE_ALBUM_FAILURES) {
      const f = tileAlbumFailure(new Error(`[${code}] detail`));
      expect(f.key).toBe(`orch.inTile.fail.${code}`);
      const short = f.key.replace(/^orch\./, "") as keyof typeof ko;
      expect(ko[short], code).toBeTruthy();
      expect(en[short as keyof typeof en], code).toBeTruthy();
    }
  });
  it("멘션 이름은 메시지에서 · 모르는 코드는 원문을 단다", () => {
    expect(tileAlbumFailure("[unknown-artist] nobody")).toEqual({ key: "orch.inTile.fail.unknown-artist", code: "unknown-artist", detail: "nobody" });
    expect(tileAlbumFailure("boom")).toMatchObject({ key: "orch.inTile.fail.unknown", detail: "boom" });
    expect(tileAlbumFailure("[spawn-failed] no exe")).toMatchObject({ key: "orch.inTile.fail.unknown", code: "spawn-failed", detail: "no exe" });
  });
  it("문구에 대시 덧말 · '패널' 이 없다", () => {
    for (const [k, v] of Object.entries(ko).filter(([k]) => k.startsWith("inTile."))) {
      expect(v, k).not.toMatch(/ — /);
      expect(v, k).not.toContain("패널");
    }
  });
  it("기본 워커 이름은 화면 언어로", () => {
    const tr = (k: Key) => ko[k.replace(/^orch\./, "") as keyof typeof ko] as string;
    expect(seedNames(tr)).toEqual({ implClaude: "구현", implCodex: "구현", reviewClaude: "리뷰", reviewCodex: "리뷰" });
  });
});
