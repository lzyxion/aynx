// 원격 창의 "타일 안에서 보기" 장부(순수) — 기기 세션은 중계 자리(8443–8446)마다 대상이 하나라, 한 창에서 틀로 보는 대상도 자리마다 하나다.
// 같은 자리 · 같은 대상의 타일은 함께 보고, 그 자리에 다른 대상이 들어오면 그 자리의 타일만 걷힌다. 장부는 `app/local-relay` 가 쥔다.

/** 자리 하나 — `slot` = 그 자리의 tailnet 포트(Rust `RelayTicket.publicPort`). 타일이 하나 이상이다 */
export interface RelaySlotView {
  slot: number;
  target: string;
  tiles: readonly string[];
}

/** 타일이 있는 자리만 */
export type RelayBook = readonly RelaySlotView[];

function withoutTile(book: RelayBook, tile: string): RelayBook {
  if (!book.some((v) => v.tiles.includes(tile))) return book;
  return book.flatMap((v) => {
    if (!v.tiles.includes(tile)) return [v];
    const tiles = v.tiles.filter((t) => t !== tile);
    return tiles.length === 0 ? [] : [{ ...v, tiles }];
  });
}

/** 그 타일이 자리 `slot` 에서 `target` 을 틀로 본다 — 그 자리에서 다른 대상을 보던 타일은 걷히고, 이 타일이 다른 자리에서 보던 것도 걷힌다 */
export function takeView(book: RelayBook, slot: number, tile: string, target: string): RelayBook {
  const rest = withoutTile(book, tile);
  const here = rest.find((v) => v.slot === slot);
  if (here !== undefined && here.target === target) return rest.map((v) => (v === here ? { ...v, tiles: [...v.tiles, tile] } : v));
  return [...rest.filter((v) => v.slot !== slot), { slot, target, tiles: [tile] }];
}

/** 그 타일이 보기를 그만둔다 — 자리의 마지막 타일이면 그 자리가 빈다 */
export function dropView(book: RelayBook, tile: string): RelayBook {
  return withoutTile(book, tile);
}

/** 새 탭 · 링크로 자리 `slot` 에 `target` 을 열었다 — 그 자리의 대상이 바뀌었으면 그 자리의 타일만 걷힌다 */
export function retargetView(book: RelayBook, slot: number, target: string): RelayBook {
  return book.some((v) => v.slot === slot && v.target !== target) ? book.filter((v) => v.slot !== slot) : book;
}

export type RelayTileState =
  /** 중계가 꺼졌거나 상태를 아직 모른다 — 켜는 곳 안내만 */
  | { kind: "off" }
  /** 누르기 전 */
  | { kind: "idle" }
  | { kind: "viewing" };

export function relayTileState(o: { usable: boolean | null; tile: string; target: string; book: RelayBook }): RelayTileState {
  if (o.usable !== true) return { kind: "off" };
  return o.book.some((v) => v.target === o.target && v.tiles.includes(o.tile)) ? { kind: "viewing" } : { kind: "idle" };
}
