// 페이지 사건(`web-tile`)의 몸 읽기(순수) — Rust `web_tile.rs` 의 `Notice` 와 같은 모양.
// `emit_to` 는 다른 창의 `Any` 리스너에도 닿는다 — 몸의 `window` 가 이 창이 아니면 버린다.

export const WEB_TILE_EVENT = "web-tile";

export type WebControl = "idle" | "ai" | "pending" | "local";

export type WebEvent =
  | { id: string; kind: "control"; state: WebControl }
  | { id: string; kind: "aiHit" }
  | { id: string; kind: "url"; url: string }
  | { id: string; kind: "title"; title: string }
  | { id: string; kind: "history"; back: boolean; forward: boolean }
  | { id: string; kind: "loadStart"; url: string }
  | { id: string; kind: "loadEnd"; success: boolean; errorStatus: number }
  | { id: string; kind: "focus"; focused: boolean }
  | { id: string; kind: "newWindow"; url: string }
  | { id: string; kind: "crashed"; reason: string }
  | { id: string; kind: "blocked"; url: string }
  /** 페이지가 키보드를 쥔 동안 눌린 앱 단축키 — 페이지에는 가지 않았다(`web_tile/keys.rs`) */
  | { id: string; kind: "key"; combo: string }
  /** 페이지 아이콘이 바뀌었다 — `url` = 그때의 페이지 주소 · `png` = base64(없으면 빈 글자) */
  | { id: string; kind: "favicon"; url: string; png: string }
  /** 페이지의 소리 재생 · 음소거 상태 */
  | { id: string; kind: "audio"; playing: boolean; muted: boolean }
  /** 페이지 확대/축소 배율 */
  | { id: string; kind: "zoom"; factor: number };

const str = (v: unknown): v is string => typeof v === "string";
const bool = (v: unknown): v is boolean => typeof v === "boolean";

export function parseWebEvent(payload: unknown, windowLabel: string): WebEvent | null {
  if (typeof payload !== "object" || payload === null) return null;
  const o = payload as Record<string, unknown>;
  if (o.window !== windowLabel || !str(o.id) || o.id === "") return null;
  const id = o.id;
  switch (o.kind) {
    case "aiHit":
      return { id, kind: "aiHit" };
    case "control":
      return o.state === "idle" || o.state === "ai" || o.state === "pending" || o.state === "local"
        ? { id, kind: "control", state: o.state }
        : null;
    case "url":
    case "loadStart":
    case "newWindow":
    case "blocked":
      return str(o.url) ? { id, kind: o.kind, url: o.url } : null;
    case "title":
      return str(o.title) ? { id, kind: "title", title: o.title } : null;
    case "history":
      return bool(o.back) && bool(o.forward) ? { id, kind: "history", back: o.back, forward: o.forward } : null;
    case "loadEnd":
      return bool(o.success) && typeof o.errorStatus === "number"
        ? { id, kind: "loadEnd", success: o.success, errorStatus: o.errorStatus }
        : null;
    case "focus":
      return bool(o.focused) ? { id, kind: "focus", focused: o.focused } : null;
    case "crashed":
      return str(o.reason) ? { id, kind: "crashed", reason: o.reason } : null;
    case "key":
      return str(o.combo) && o.combo !== "" ? { id, kind: "key", combo: o.combo } : null;
    case "favicon":
      return str(o.url) && str(o.png) ? { id, kind: "favicon", url: o.url, png: o.png } : null;
    case "audio":
      return bool(o.playing) && bool(o.muted) ? { id, kind: "audio", playing: o.playing, muted: o.muted } : null;
    case "zoom":
      return typeof o.factor === "number" && Number.isFinite(o.factor) && o.factor > 0
        ? { id, kind: "zoom", factor: o.factor }
        : null;
    default:
      return null;
  }
}
