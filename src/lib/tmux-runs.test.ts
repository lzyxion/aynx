import { describe, expect, it } from "vitest";
import {
  chatRunChipOf,
  chatRunSpec,
  initialStartCursor,
  isTmuxGone,
  projectBackOf,
  runChipOf,
  runElapsed,
  runKillable,
  runOpenPlan,
  runPane,
  runsAlias,
  runsShown,
  runsWanted,
  type ChatRun,
  type TmuxRun,
} from "$lib/tmux-runs";
import { translate } from "$lib/i18n/dict";
import { SessionOpenError } from "$lib/session/errors";
import type { ChatTileSpec, PaneSpec } from "$lib/session/spec";

const run = (over: Partial<TmuxRun> = {}): TmuxRun => ({
  name: "aynx-3",
  folder: "~/api",
  agent: "claude",
  stream: "s-rec",
  createdAt: 1,
  state: "idle",
  clients: 0,
  attached: 0,
  windows: 1,
  appStreams: [],
  streamFree: true,
  ...over,
});

describe("실행 중인 세션 — 보이는 자리", () => {
  it("원격 · tmux 를 켠 프로젝트에서만 묻는다", () => {
    expect(runsWanted("dev-01", true)).toBe(true);
    expect(runsWanted("dev-01", false)).toBe(false);
    expect(runsWanted(null, true)).toBe(false);
    expect(runsWanted("dev-01", undefined)).toBe(false);
  });
});

describe("경과 시간 타이머", () => {
  it("HH:MM · 분 아래는 버림 · 24 시간을 넘어도 시로 센다 · 시계가 어긋나도 음수 없음", () => {
    const m = 60_000;
    expect(runElapsed(0, 0)).toBe("00:00");
    expect(runElapsed(0, 59_999)).toBe("00:00");
    expect(runElapsed(0, 92 * m)).toBe("01:32");
    expect(runElapsed(0, (26 * 60 + 5) * m)).toBe("26:05");
    expect(runElapsed(5 * m, 0)).toBe("00:00");
  });
});

describe("처음 고른 줄", () => {
  it("세션 줄이 있으면 첫 세션 줄 — 밖에서 열린 대화와 상관없이", () => {
    expect(initialStartCursor(2, [false, false])).toBe(0);
    expect(initialStartCursor(1, [])).toBe(0);
  });
  it("세션 줄이 없으면 지난 대화의 기본 줄(사용 중이 아닌 가장 최근)", () => {
    expect(initialStartCursor(0, [true, false])).toBe(1);
    expect(initialStartCursor(0, [true])).toBe(-1);
    expect(initialStartCursor(0, [])).toBe(-1);
  });
});

describe("상태 칩", () => {
  const ko = (r: TmuxRun) => {
    const c = runChipOf(r);
    return translate("ko", c.key, c.params);
  };
  const en = (r: TmuxRun) => {
    const c = runChipOf(r);
    return translate("en", c.key, c.params);
  };
  it("네 상태가 각자의 글자", () => {
    expect(ko(run({ state: "idle" }))).toBe("비어 있음");
    expect(ko(run({ state: "app" }))).toBe("이 앱에서 열림");
    expect(ko(run({ state: "attached", clients: 2 }))).toBe("붙어 있음 · 클라이언트 2");
    expect(ko(run({ state: "unchecked" }))).toBe("확인 전");
    expect(en(run({ state: "idle" }))).toBe("Idle");
    expect(en(run({ state: "app" }))).toBe("Open in this app");
    expect(en(run({ state: "attached", clients: 1 }))).toBe("Attached · 1 clients");
    expect(en(run({ state: "unchecked" }))).toBe("Not checked");
  });
  it("끄기(⋯)는 서버에서 확인한 목록에서만", () => {
    expect(runKillable({ checked: true })).toBe(true);
    expect(runKillable({ checked: false })).toBe(false);
  });
});

describe("[열기] — 가기 · 열기 · 스트림 이어받기", () => {
  const free = () => false;
  it("이 앱에서 열림이면 새로 열지 않고 그 타일로", () => {
    expect(runOpenPlan(run({ state: "app", appStreams: ["tile-a"], streamFree: false }), free)).toEqual({ kind: "focus", streams: ["tile-a"] });
  });
  it("아무도 쥐지 않은 기록의 스트림만 이어받는다", () => {
    expect(runOpenPlan(run(), free)).toEqual({ kind: "open", stream: "s-rec" });
  });
  it("세션 서버나 이 앱의 배치가 그 스트림을 쥐면 새 스트림으로 함께 본다", () => {
    expect(runOpenPlan(run({ streamFree: false }), free)).toEqual({ kind: "open", stream: null });
    expect(runOpenPlan(run(), (s) => s === "s-rec")).toEqual({ kind: "open", stream: null });
    expect(runOpenPlan(run({ state: "attached", clients: 1 }), free)).toEqual({ kind: "open", stream: "s-rec" });
  });
  it("새 타일은 붙기만 하는 1회용 표시 · 이름 · 폴더를 싣고 시작 명령은 싣지 않는다", () => {
    const base: PaneSpec = { id: "p1", kind: "ssh", alias: "dev-01", historyStreamId: "s-new" };
    const back = { projectId: "P2", folder: "~/api", host: "dev-01" };
    const taken = runPane(base, run(), back, "s-rec");
    expect(taken).toMatchObject({ tmux: "aynx-3", cwd: "~/api", forceTmux: true, tmuxAttach: back, historyStreamId: "s-rec" });
    expect(taken.autorun).toBeUndefined();
    expect(runPane(base, run(), back, null).historyStreamId).toBe("s-new");
  });
});

describe("끝난 세션", () => {
  it("열기 오류의 `[tmux-gone]` 을 알아본다", () => {
    const e = new SessionOpenError({ kind: "other", message: "[tmux-gone] aynx-3 세션이 이미 끝났습니다" });
    expect(isTmuxGone(e)).toBe(true);
    expect(isTmuxGone(new Error("[session-alive] x"))).toBe(false);
    expect(isTmuxGone("[tmux-gone] x")).toBe(true);
  });
});

describe("tmux 세션이 끝난 타일의 시작 화면 자리", () => {
  const P = { id: "P5", host: "dev-01" };
  const ssh = (over: Partial<PaneSpec> = {}): PaneSpec => ({ id: "p1", kind: "ssh", alias: "dev-01", cwd: "~/svc", ...over });
  it("프로젝트 탭 · 같은 호스트(대소문자 무시) · 시작 폴더가 있으면 그 자리", () => {
    expect(projectBackOf(ssh(), P)).toEqual({ projectId: "P5", folder: "~/svc", host: "dev-01" });
    expect(projectBackOf(ssh({ alias: "DEV-01" }), P)).toEqual({ projectId: "P5", folder: "~/svc", host: "DEV-01" });
  });
  it("배치 복원 뒤의 시작 폴더(`restart.cwd`)도 쓴다", () => {
    expect(projectBackOf(ssh({ cwd: undefined, restart: { cwd: "~/svc-wt/a" } }), P)?.folder).toBe("~/svc-wt/a");
  });
  it("프로젝트 아님 · 다른 호스트 · 로컬 프로젝트 · 시작 폴더 없음 · 빠른 접속 · 로컬 타일이면 없다", () => {
    expect(projectBackOf(ssh(), null)).toBeNull();
    expect(projectBackOf(ssh({ alias: "prod" }), P)).toBeNull();
    expect(projectBackOf(ssh(), { id: "P1", host: null })).toBeNull();
    expect(projectBackOf(ssh({ cwd: undefined }), P)).toBeNull();
    expect(projectBackOf(ssh({ cwd: "  " }), P)).toBeNull();
    expect(projectBackOf(ssh({ adhoc: { host: "10.0.0.2", user: "root", port: 22 } as unknown as PaneSpec["adhoc"] }), P)).toBeNull();
    expect(projectBackOf({ kind: "local", cwd: "C:/x" }, P)).toBeNull();
  });
});

describe("남은 원격 채팅 실행 줄", () => {
  const chat: ChatRun = { chat: "ct-1", cli: "claude", folder: "/srv/api", conv: "c0ffee00-0000-4000-8000-000000000001", createdAt: 1, open: false };

  it("원격 프로젝트면 tmux 를 꺼도 장부를 묻는다 · 프로젝트 아닌 시작 화면 · 로컬은 묻지 않는다", () => {
    expect(runsAlias("dev-01", true)).toBe("dev-01");
    expect(runsAlias("dev-01", false)).toBeNull();
    expect(runsAlias(null, true)).toBeNull();
  });

  it("tmux 를 끈 프로젝트는 채팅 실행 줄만 · 켠 프로젝트는 둘 다 · 빠진 칸은 빈 목록", () => {
    const reply = { checked: true, rows: [run()], chats: [chat] };
    expect(runsShown(reply, false)).toEqual({ checked: false, rows: [], chats: [chat] });
    expect(runsShown(reply, true)).toEqual(reply);
    expect(runsShown({ checked: true, rows: [run()] }, true).chats).toEqual([]);
  });

  it("칩 — 이 앱에 열려 있으면 그 표시 · 아니면 확인 전(장부만 봤다)", () => {
    expect(chatRunChipOf({ open: true })).toEqual({ tone: "app", key: "app.projectStart.runs.app" });
    expect(chatRunChipOf({ open: false })).toEqual({ tone: "unchecked", key: "app.projectStart.runs.unchecked" });
  });

  it("여는 명세는 같은 채팅 id · 그 폴더 · 대화가 있으면 이어 가기", () => {
    const base: ChatTileSpec = { chatId: "ct-new", cli: "claude", model: "", effort: "", cwd: "", host: { alias: "dev-01" } };
    expect(chatRunSpec(base, chat)).toEqual({ ...base, chatId: "ct-1", cwd: "/srv/api", conv: chat.conv });
    expect(chatRunSpec(base, { ...chat, conv: null })).toEqual({ ...base, chatId: "ct-1", cwd: "/srv/api" });
  });
});
