import { afterEach, expect, it, vi } from "vitest";
import { fitResolution, loadPlayback, loadView, rememberPage, savedPage, savePlayback, saveView } from "./browser-preferences";

afterEach(() => { vi.unstubAllGlobals(); });

it("해상도는 가로세로 중 먼저 닿는 쪽을 따르고 고정값과 원본은 유지한다", () => {
  expect(fitResolution("auto", 1920, 720)).toBe("1280x720");
  expect(fitResolution("auto", 1536, 960)).toBe("1600x900");
  expect(fitResolution("auto", 1920, 1080)).toBe("1920x1080");
  expect(fitResolution("1280x720", 1920, 1080)).toBe("1280x720");
  expect(fitResolution("0x0", 390, 850)).toBe("0x0");
});

it("보기 설정은 이 탭의 기기와 타일에만 남기고 잘못된 값은 버린다", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {getItem: data.get.bind(data), setItem: data.set.bind(data)});
  const view = { direct:false, zoom:2, resolution:"1600x900" } as const;
  const defaults = { direct:true, zoom:1, resolution:"auto" };
  saveView("d", "a", view);
  expect(loadView("d", "a")).toEqual(view);
  expect(loadView("d", "b")).toEqual(defaults);
  expect(loadView("other", "a")).toEqual(defaults);
  vi.stubGlobal("sessionStorage", {getItem: () => '{"zoom":30,"direct":"0","resolution":"999x999"}'});
  expect(loadView("d", "a")).toEqual(defaults);
});

it("페이지 선택은 탭의 페어링과 원본 타일별로 분리하고 자동 추적으로 돌아가면 지운다", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: data.get.bind(data), setItem: data.set.bind(data), removeItem: data.delete.bind(data),
  });
  rememberPage("d", "tile", "page/2");
  expect(savedPage("d", "tile")).toBe("page/2");
  expect(savedPage("d", "next")).toBe("");
  expect(savedPage("next", "tile")).toBe("");
  rememberPage("d", "tile", "");
  expect(data.size).toBe(0);
  vi.stubGlobal("sessionStorage", undefined);
  rememberPage("d", "tile", "page/3");
  expect(savedPage("d", "tile")).toBe("");
});

it("같은 페어링에서만 WebRTC, 프레임 속도, 화질 설정을 복원한다", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: data.get.bind(data), setItem: data.set.bind(data) });
  savePlayback("first", { video: true, fps: 60, priority: "detail" });
  expect(loadPlayback("first")).toEqual({ video: true, fps: 60, priority: "detail" });
  expect(loadPlayback("second")).toEqual({ video: false, fps: 30, priority: "auto" });
  savePlayback("first", { video: false, fps: 60, priority: "detail" });
  expect(loadPlayback("first")).toEqual({ video: false, fps: 60, priority: "detail" });
  savePlayback("", { video: true, fps: 60, priority: "detail" });
  expect(data.size).toBe(1);
  expect(loadPlayback("")).toEqual({ video: false, fps: 30, priority: "auto" });
});

it("이전 형식의 영상 설정도 유지하고 우선순위는 자동으로 시작한다", () => {
  vi.stubGlobal("localStorage", { getItem: () => '{"video":true,"fps":60}' });
  expect(loadPlayback("test")).toEqual({video:true,fps:60,priority:"auto"});
});

it("저장소가 막히거나 형식이 다르면 영상을 자동으로 켜지 않는다", () => {
  const denied = () => { throw new Error("denied"); };
  vi.stubGlobal("localStorage", { getItem: denied, setItem: denied });
  savePlayback("test", { video: true, fps: 60, priority: "detail" });
  expect(loadPlayback("test")).toEqual({ video: false, fps: 30, priority: "auto" });
  for (const raw of ["{", '{"video":1,"fps":60}', '{"video":true,"fps":120}']) {
    vi.stubGlobal("localStorage", { getItem: () => raw });
    expect(loadPlayback("test")).toEqual({ video: false, fps: 30, priority: "auto" });
  }
});

it("화면 위 측정값은 기본 숨김이고 켠 값만 남긴다", async () => {
  const { statsShown, showStats } = await import("./browser-preferences");
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {getItem: (k: string) => data.get(k) ?? null, setItem: data.set.bind(data), removeItem: data.delete.bind(data)});
  expect(statsShown()).toBe(false);
  showStats(true);
  expect(statsShown()).toBe(true);
  showStats(false);
  expect(data.size).toBe(0);
  vi.stubGlobal("localStorage", {getItem: () => { throw new Error("blocked"); }});
  expect(statsShown()).toBe(false);
});
