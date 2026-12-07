import {
  WEB_ZOOM_DEFAULT,
  parseZoomMap,
  serializeZoomMap,
  withOriginZoom,
  zoomOriginKey,
} from "$lib/web/zoom";

/**
 * 브라우저 타일 출처별 확대/축소 배율 상태와 localStorage 저장 — 이 컴퓨터의 화면 편의값이며 AI · MCP · 원격 창으로
 * 나가지 않는다(docs/invariants.md 전문 15). 설정의 '사이트 데이터 지우기' 시 함께 비운다.
 */

const STORAGE_KEY = "aynx:web-zoom";

function load(): Record<string, number> {
  try {
    if (typeof localStorage === "undefined") return {};
    return parseZoomMap(localStorage.getItem(STORAGE_KEY));
  } catch {
    return {};
  }
}

function persist(next: Readonly<Record<string, number>>): void {
  try {
    if (typeof localStorage === "undefined") return;
    const raw = serializeZoomMap(next);
    if (raw === "{}") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    /* 쓰기 실패는 무시한다 — 이번 실행 동안의 메모리 값은 그대로 쓴다 */
  }
}

let map = $state<Record<string, number>>(load());

if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => {
    if (ev.key !== STORAGE_KEY) return;
    const next = parseZoomMap(ev.newValue);
    if (serializeZoomMap(next) !== serializeZoomMap(map)) map = next;
  });
}

export function webZoomForOrigin(origin: string | null): number {
  const key = zoomOriginKey(origin);
  return key === null ? WEB_ZOOM_DEFAULT : (map[key] ?? WEB_ZOOM_DEFAULT);
}

export function setWebZoomForOrigin(origin: string | null, factor: number): void {
  const next = withOriginZoom(map, origin, factor);
  if (next === map) return;
  map = { ...next };
  persist(map);
}

export function clearWebZooms(): void {
  if (Object.keys(map).length === 0) return;
  map = {};
  persist(map);
}
