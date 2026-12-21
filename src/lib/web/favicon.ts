// 페이지 아이콘(파비콘) — Rust 가 보낸 PNG(사건 `favicon` 의 base64)를 작게 다시 그려 북마크에 담을 데이터 URL 로 만든다.
// 그림은 늘 `data:image/png` 로만 읽는다 — 다른 형식(SVG …)으로 풀리지 않는다. 아이콘은 AI · MCP · 메신저로 나가지 않는다. 원격 창에는
// 화면 공유 중 빈 탭의 북마크 목록으로만 간다(docs/invariants.md 전문 15).

/** 저장하는 그림의 한 변 상한(px) — WebView2 는 16px 그림을 준다. 더 큰 것이 오면 여기까지 줄인다 */
export const FAVICON_PX = 32;
/** 저장하는 데이터 URL 의 글자 수 한도 — 32×32 PNG 는 어떤 그림이어도 이 안에 든다. 북마크 200개가 localStorage 를 채우지 않게 한다 */
export const FAVICON_ICON_MAX = 8192;
/** 사건으로 받는 base64 의 글자 수 한도 — Rust 의 한도(256 KB)보다 조금 넉넉하다 */
const FAVICON_SOURCE_MAX = 400_000;

const PREFIX = "data:image/png;base64,";
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** 사건의 `png` → `<img>` 에 넣을 주소. 비었거나 base64 가 아니면 `null` */
export function faviconSource(png: string): string | null {
  if (png === "" || png.length > FAVICON_SOURCE_MAX || !BASE64.test(png)) return null;
  return PREFIX + png;
}

/** 북마크에 담을 수 있는 아이콘인가 — 저장된 값 · 다른 창이 쓴 값을 다시 읽을 때도 이것으로 거른다 */
export function validIcon(v: unknown): v is string {
  return typeof v === "string" && v.length <= FAVICON_ICON_MAX && v.startsWith(PREFIX) && BASE64.test(v.slice(PREFIX.length));
}

/** 주소의 출처(`https://host:port`) — 아이콘이 어느 사이트 것인지 견줄 때 쓴다. http · https 가 아니면 `null` */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

export interface ShownIcon {
  origin: string;
  icon: string;
}

/**
 * 타일 아이콘(머리줄 · 탭)을 어떻게 할지 — 새 문서마다 아이콘이 잠깐 비었다가 다시 온다. 같은 사이트 안이면 그동안 앞의 것을 두고(`hold` —
 * 부르는 쪽이 한도를 건다), 다른 사이트로 갔으면 바로 걷는다(앞 사이트의 아이콘이 새 사이트 것처럼 보이지 않게).
 */
export function headIconStep(shown: ShownIcon | null, origin: string | null, icon: string | null): "set" | "hold" | "drop" {
  if (origin !== null && icon !== null) return "set";
  return shown !== null && origin !== null && shown.origin === origin ? "hold" : "drop";
}

/** 한 변 [`FAVICON_PX`] 안으로 다시 그린 데이터 URL. 그리지 못하면 `null`(화면이 없는 곳 · 깨진 그림) */
export async function shrinkFavicon(png: string): Promise<string | null> {
  const src = faviconSource(png);
  if (src === null || typeof document === "undefined") return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const side = Math.max(img.naturalWidth, img.naturalHeight);
    if (side === 0) return null;
    const k = Math.min(1, FAVICON_PX / side);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL("image/png");
    return validIcon(out) ? out : null;
  } catch {
    return null;
  }
}
