/** 대화방 그림 — 어디서 읽고(`ROOM_IMAGE_PLACE`) 어느 글에서 주소를 모으는지(`roomImageSrcs`). 순수 모듈 · 읽기와 캐시는 `doc-images.svelte.ts`. */
import { imageSrcsOfTexts } from "$lib/doc-images";
import type { RoomMessage } from "$lib/side-chat-room";

/**
 * 답은 AI 가 쓰므로 `noNetwork` 를 끄지 않는다 — 방을 여는 것만으로 SMB 요청이 나간다.
 * `docPath` 가 비어 절대 경로만 풀린다 — 멤버마다 CLI 의 작업 폴더가 다르고 방 응답은 그 자리를 싣지 않는다.
 */
export const ROOM_IMAGE_PLACE = { docPath: "", remote: false, gen: "", noNetwork: true } as const;

/** `TalkBubbleList` 가 마크다운으로 그리는 글(캐릭터의 답)만 — 사람 글 · 카드 · 알림의 주소는 읽지 않는다 */
export function roomImageSrcs(messages: readonly RoomMessage[]): string[] {
  return imageSrcsOfTexts(messages.filter((m) => m.sender.kind === "persona" && !m.dispatch && !m.tileRef).map((m) => m.text));
}
