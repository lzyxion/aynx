import { describe, expect, it } from "vitest";
import { docImagePlan } from "$lib/doc-images";
import { ROOM_IMAGE_PLACE, roomImageSrcs } from "$lib/chat/talk/room-images";
import type { DispatchProposal, MessageSender, RoomMessage, TileRef } from "$lib/side-chat-room";

const AI: MessageSender = { kind: "persona", personaId: "p", name: "총괄", icon: "claude", roleTag: "" };
let seq = 0;
const msg = (text: string, sender: MessageSender = AI, extra: Partial<RoomMessage> = {}): RoomMessage => ({
  seq: ++seq, id: `m${seq}`, ts: seq, sender, kind: "text", text, mentions: [], dispatch: null, tileRef: null, ...extra,
});
/** 답 하나 → 읽을 파일들. 불러오지 않는 주소는 까닭으로 남는다 */
const plans = (text: string) =>
  roomImageSrcs([msg(text)]).map((src) => {
    const p = docImagePlan(ROOM_IMAGE_PLACE.docPath, src, ROOM_IMAGE_PLACE.remote, ROOM_IMAGE_PLACE.noNetwork);
    return p.kind === "load" ? p.path : `skip:${p.why}`;
  });

describe("대화방 답 속 그림", () => {
  it.each([
    ["C:/a/b.png", String.raw`C:\a\b.png`],
    [String.raw`C:\a\b.png`, String.raw`C:\a\b.png`],
    [String.raw`C:\_shots\(1)\b.png`, String.raw`C:\_shots\(1)\b.png`],
    ["file:///C:/a/b.png", String.raw`C:\a\b.png`],
    ["<C:/My Pics/a.png>", String.raw`C:\My Pics\a.png`],
    [String.raw`<C:\My Pics\a.png>`, String.raw`C:\My Pics\a.png`],
    ["<file:///C:/My Pics/a.png>", String.raw`C:\My Pics\a.png`],
    ["C:/My%20Pics/a.png", String.raw`C:\My Pics\a.png`],
    ["file:///C:/My%20Pics/a.png", String.raw`C:\My Pics\a.png`],
    ["C:/그림/고양이.png", String.raw`C:\그림\고양이.png`],
    ["file:///C:/%EA%B7%B8%EB%A6%BC/a.png", String.raw`C:\그림\a.png`],
    ['C:/a/b.png "제목"', String.raw`C:\a\b.png`],
  ])("%s — 이미지 문법과 링크 문법이 같은 파일로 풀린다", (target, path) => {
    expect(plans(`다 그렸어요.\n\n![설명](${target})`)).toEqual([path]);
    expect(plans(`- **[설명](${target})** 을 보세요`)).toEqual([path]);
  });

  it.each([
    "https://x.test/a.png",
    "http://x.test/a.png",
    "data:image/png;base64,AAAA",
    String.raw`\\host\share\a.png`,
    "%5C%5Chost%5Cshare%5Ca.png",
    "//host/share/a.png",
    "file://host/share/a.png",
    "file:////host/share/a.png",
  ])("%s — 바깥 주소는 불러오지 않는다", (src) => {
    expect(plans(`![x](${src})`)).toEqual(["skip:scheme"]);
    expect(plans(`[x](${src})`).filter((p) => !p.startsWith("skip:"))).toEqual([]);
  });

  it("멤버의 작업 폴더를 몰라 상대 경로는 풀지 않는다 — 까닭은 화면이 보인다", () => {
    expect(plans("![x](out/a.png)")).toEqual(["skip:path"]);
  });

  it("캐릭터의 답에서만 모은다 — 사람 글 · 알림 · 카드는 빼고 겹치면 하나", () => {
    const tileRef: TileRef = { tileId: "t", tileKind: "chat", tileName: "t", status: "done" };
    const pic = (n: string) => `![${n}](C:/${n}.png)`;
    expect(roomImageSrcs([
      msg(pic("user"), { kind: "user" }),
      msg(pic("system"), { kind: "system" }),
      msg(pic("tile"), AI, { tileRef }),
      msg(pic("card"), AI, { dispatch: {} as DispatchProposal }),
      msg(pic("a")),
      msg(`${pic("a")} [b](C:/b.png) [문서](C:/c.md)`),
    ])).toEqual(["C:/a.png", "C:/b.png"]);
  });
});
