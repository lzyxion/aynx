// 브라우저 타일 출처별(origin) 확대/축소 배율(순수) — 범위 · 단계 · 직렬화 · 상한.

export const WEB_ZOOM_MIN = 0.25;
export const WEB_ZOOM_MAX = 5.0;
export const WEB_ZOOM_DEFAULT = 1.0;
export const MAX_WEB_ZOOMS = 200;

export const WEB_ZOOM_STEPS: readonly number[] = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0,
];

export function clampZoom(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) return WEB_ZOOM_DEFAULT;
  const clamped = Math.min(WEB_ZOOM_MAX, Math.max(WEB_ZOOM_MIN, factor));
  return Math.round(clamped * 1000) / 1000;
}

export function isDefaultZoom(factor: number): boolean {
  return !Number.isFinite(factor) || Math.abs(factor - WEB_ZOOM_DEFAULT) < 0.005;
}

export function zoomPercent(factor: number): number {
  return Math.round(clampZoom(factor) * 100);
}

export function stepZoom(current: number, dir: "in" | "out"): number {
  const cur = clampZoom(current);
  if (dir === "in") {
    return WEB_ZOOM_STEPS.find((s) => s > cur + 0.005) ?? WEB_ZOOM_MAX;
  }
  for (let i = WEB_ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (WEB_ZOOM_STEPS[i]! < cur - 0.005) return WEB_ZOOM_STEPS[i]!;
  }
  return WEB_ZOOM_MIN;
}

export function zoomOriginKey(origin: string | null | undefined): string | null {
  if (typeof origin !== "string" || origin.trim() === "") return null;
  try {
    const u = new URL(origin.trim());
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.hostname === "") return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function parseZoomMap(raw: string | null | undefined): Record<string, number> {
  if (typeof raw !== "string" || raw.trim() === "") return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(data)) {
    const origin = zoomOriginKey(k);
    if (origin === null || typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
    const factor = clampZoom(v);
    if (isDefaultZoom(factor)) continue;
    out[origin] = factor;
    if (Object.keys(out).length >= MAX_WEB_ZOOMS) break;
  }
  return out;
}

export function serializeZoomMap(map: Readonly<Record<string, number>>): string {
  return JSON.stringify(map);
}

/** 출처별 배율을 갱신한다 — 기본 크기(100%)면 항목을 비우고, 상한을 넘기면 가장 오래된 항목을 걷어낸다. 바뀐 게 없으면 같은 객체를 돌려준다 */
export function withOriginZoom(
  map: Readonly<Record<string, number>>,
  origin: string | null | undefined,
  factor: number,
): Readonly<Record<string, number>> {
  const key = zoomOriginKey(origin);
  if (key === null) return map;
  const clamped = clampZoom(factor);
  if (isDefaultZoom(clamped)) {
    if (!(key in map)) return map;
    const next = { ...map };
    delete next[key];
    return next;
  }
  if (map[key] === clamped) return map;
  const next: Record<string, number> = { ...map };
  delete next[key];
  next[key] = clamped;
  const keys = Object.keys(next);
  for (let i = 0; i < keys.length - MAX_WEB_ZOOMS; i++) {
    delete next[keys[i]!];
  }
  return next;
}
