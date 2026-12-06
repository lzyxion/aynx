// 페이지 포커스를 언제 돌려줄지(순수) — 앞뒤 사슬(`app/web-tiles.svelte.ts`)이 쓴다.
//
// 되돌릴 곳은 페이지가 뒤로 갈 때 정한다. 그때 이미 키보드를 놓쳤을 수 있다 — 독 단추를 눌렀으면 포커스가 먼저 앱으로 간다. 그래서 방금
// 놓친 페이지 · 방금 앱 단축키를 넘긴 페이지도 되돌릴 곳으로 친다(`RECENT_MS` 안).

export const RECENT_MS = 1500;

export interface RecentPage {
  id: string;
  at: number;
}

/** 뒤로 갈 때 되돌릴 곳 — Rust 가 "포커스를 쥐고 있었다" 고 한 페이지 → 방금 놓친 페이지 → 이미 기다리던 곳 */
export function backTarget(s: {
  had: boolean;
  focused: string | null;
  recent: RecentPage | null;
  now: number;
  pending: string | null;
}): string | null {
  if (s.had && s.focused !== null) return s.focused;
  if (s.recent !== null && s.now - s.recent.at <= RECENT_MS) return s.recent.id;
  return s.pending;
}

export interface FocusCheck {
  /** 서 있고 죽지 않았다 */
  live: boolean;
  /** 가라앉음 — 숨었거나 다시 보이기 전이다 */
  sunk: boolean;
  /** 앱의 포커스 타일이 이 페이지의 타일이다 */
  tileActive: boolean;
  /** 앱 문서의 포커스가 글 칸에 있다 */
  editing: boolean;
}

export type FocusVerdict = "focus" | "wait" | "drop";

/** 되돌리기 — 그사이 사람이 다른 타일을 골랐거나 글 칸에 있으면 하지 않는다. 아직 가라앉았으면 다시 보일 때까지 미룬다 */
export function restoreVerdict(c: FocusCheck): FocusVerdict {
  if (!c.live || !c.tileActive || c.editing) return "drop";
  return c.sunk ? "wait" : "focus";
}

/**
 * 부탁(페이지 자리를 눌렀다 · 주소로 갔다 · 앱이 이 타일로 키보드를 옮겼다) — 글 칸은 보지 않는다(주소 칸에서 Enter 가 부탁이다).
 * 가라앉은 동안은 그 타일이 아직 포커스 타일일 때만 미룬다 — 다른 타일로 옮긴 뒤 다시 보일 때 빼앗지 않게.
 */
export function wantVerdict(c: FocusCheck): FocusVerdict {
  if (!c.live) return "drop";
  if (c.sunk) return c.tileActive ? "wait" : "drop";
  return "focus";
}
