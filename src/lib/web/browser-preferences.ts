import { videoPriority, type VideoPriority, type VideoRate } from "./browser-quality";

type PlaybackPreferences = { video: boolean; fps: VideoRate; priority: VideoPriority };

// 페어링이 바뀌면 이전 기기의 영상 선택을 이어받지 않는다. 조작권은 저장하지 않는다.
const key = (device: string) => "aynx.remote.browser.playback." + device;

export function loadPlayback(device: string): PlaybackPreferences {
  const defaults = { video: false, fps: 30, priority: "auto" } as const;
  if (!device) return defaults;
  try {
    const saved = JSON.parse(localStorage.getItem(key(device)) ?? "null");
    if (typeof saved?.video === "boolean" && (saved.fps === 30 || saved.fps === 60)) {
      return { video: saved.video, fps: saved.fps, priority: videoPriority(saved.priority) };
    }
  } catch {
    // 저장소를 쓸 수 없거나 값이 깨졌으면 기본값으로 시작한다.
  }
  return defaults;
}

export function savePlayback(device: string, { video, fps, priority }: PlaybackPreferences) {
  if (!device) return;
  try {
    localStorage.setItem(key(device), JSON.stringify({ video, fps, priority }));
  } catch {
    // 저장이 막힌 환경에서도 이번 타일에는 선택을 적용한다.
  }
}

// 같은 탭의 재접속에서만 사용한다. 페이지 주소나 입력 내용은 남기지 않는다.
function pageKey(device: string, tile: string) {
  return "aynx.remote.browser.page." + JSON.stringify([device, tile]);
}

export const resolutions = ["auto", "0x0", "1280x720", "1600x900", "1920x1080"] as const;
export type Resolution = typeof resolutions[number];
type View = { direct: boolean; zoom: number; resolution: Resolution };

export function fitResolution(choice: Resolution, width: number, height: number) {
  if (choice !== "auto") return choice;
  const span = Math.min(width, height * 16 / 9);
  return span < 1440 ? "1280x720" : span < 1760 ? "1600x900" : "1920x1080";
}

export function loadView(device: string, tile: string): View {
  const defaults: View = { direct: true, zoom: 1, resolution: "auto" };
  if (!device) return defaults;
  try {
    const saved = JSON.parse(sessionStorage.getItem(pageKey(device, tile) + ".view") ?? "null");
    return {
      direct: saved?.direct !== false,
      zoom: Number.isFinite(saved?.zoom) && saved.zoom >= 1 && saved.zoom <= 4 ? saved.zoom : 1,
      resolution: resolutions.includes(saved?.resolution) ? saved.resolution : "auto",
    };
  } catch {
    return defaults;
  }
}

export function saveView(device: string, tile: string, { direct, zoom, resolution }: View) {
  if (!device) return;
  try {
    sessionStorage.setItem(pageKey(device, tile) + ".view", JSON.stringify({ direct, zoom, resolution }));
  } catch {
    // 세션 저장을 막은 브라우저에서도 현재 화면에는 적용한다.
  }
}

export function savedPage(device: string, tile: string): string {
  if (!device) return "";
  try {
    return sessionStorage.getItem(pageKey(device, tile)) ?? "";
  } catch {
    return "";
  }
}

export function rememberPage(device: string, tile: string, page: string) {
  if (!device) return;
  try {
    if (page) sessionStorage.setItem(pageKey(device, tile), page);
    else sessionStorage.removeItem(pageKey(device, tile));
  } catch {
    // 저장소가 없어도 현재 선택은 유지한다.
  }
}

// 화면 위 측정값은 이 브라우저 전체에 한 값만 둔다. 기본은 숨김.
const statsKey = "aynx.remote.browser.stats";

export function statsShown(): boolean {
  try {
    return localStorage.getItem(statsKey) === "1";
  } catch {
    return false;
  }
}

export function showStats(on: boolean) {
  try {
    if (on) localStorage.setItem(statsKey, "1");
    else localStorage.removeItem(statsKey);
  } catch {
    // 저장이 막혀도 이번 화면에는 적용한다.
  }
}
