// 원격 창의 "타일 안에서 보기" 장부(순수) — 기기 세션마다 중계 대상이 하나라, 한 창에서 틀로 보는 대상도 하나다.
// 같은 대상의 타일은 함께 보고, 다른 대상이 들어오면 앞 타일은 모두 걷힌다. 장부는 `app/local-relay` 가 쥔다.

/** `null` = 아무 타일도 틀로 보지 않는다(대상이 있으면 타일이 하나 이상이다) */
export type RelayBook = { target: string; tiles: readonly string[] } | null;

/** 그 타일이 `target`(`relayAuthority`)을 틀로 본다 — 다른 대상을 보던 타일은 걷힌다 */
export function takeView(book: RelayBook, tile: string, target: string): RelayBook {
  if (book === null || book.target !== target) return { target, tiles: [tile] };
  return book.tiles.includes(tile) ? book : { target, tiles: [...book.tiles, tile] };
}

/** 그 타일이 보기를 그만둔다 — 마지막 타일이면 장부가 빈다 */
export function dropView(book: RelayBook, tile: string): RelayBook {
  if (book === null || !book.tiles.includes(tile)) return book;
  const tiles = book.tiles.filter((t) => t !== tile);
  return tiles.length === 0 ? null : { target: book.target, tiles };
}

/** 새 탭 · 링크로 `target` 을 열었다 — 대상이 바뀌었으면 틀로 보던 타일은 모두 걷힌다 */
export function retargetView(book: RelayBook, target: string): RelayBook {
  return book !== null && book.target !== target ? null : book;
}

export type RelayTileState =
  /** 중계가 꺼졌거나 상태를 아직 모른다 — 켜는 곳 안내만 */
  | { kind: "off" }
  /** 누르기 전 */
  | { kind: "idle" }
  /** 이 창의 다른 타일이 다른 대상을 보는 중 — 단추는 그대로(누르면 가져온다) */
  | { kind: "other"; viewing: string }
  | { kind: "viewing" };

export function relayTileState(o: { usable: boolean | null; tile: string; target: string; book: RelayBook }): RelayTileState {
  if (o.usable !== true) return { kind: "off" };
  const b = o.book;
  if (b === null) return { kind: "idle" };
  if (b.target !== o.target) return { kind: "other", viewing: b.target };
  return b.tiles.includes(o.tile) ? { kind: "viewing" } : { kind: "idle" };
}
