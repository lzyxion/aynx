// 메인 PC 화면 거울에서 타일 종류마다 원격이 그리는 법 — `viewer` = 같은 세션에 시청자로 붙는다 · `render` = 원격 창이 따로 읽어 그린다 ·
// `take` = 자리 표시 + [가져오기](같은 `tileKey` 로 붙어 메인 PC 의 연결을 가져온다 — 한 번에 한쪽만) · `own` = 자리 표시 + [원격에서 따로 열기].
// 쿼리는 `take` 다 — DB 연결 · 트랜잭션이 `tileKey` 에 묶여 서버에 살아, 두 창이 함께 쥐면 서로의 작업을 건드린다.
// 브라우저 타일(`web`)은 `own` 이되 따로 열지 않고 그 기기의 브라우저로 연다(`MirrorPlaceholder`). 모르는 종류도 `own`(닫히는 쪽).

import type { PaneKind } from "$lib/session/spec";

export type MirrorTileMode = "viewer" | "render" | "take" | "own";

export function mirrorTileMode(kind: PaneKind | string): MirrorTileMode {
  switch (kind) {
    case "local":
    case "ssh":
      return "viewer";
    case "start":
    case "localfs":
    case "sftp":
    case "doc":
    case "image":
    case "branches":
    case "diff":
    case "run":
    case "producer":
    case "chat":
      return "render";
    case "query":
      return "take";
    default:
      return "own";
  }
}
