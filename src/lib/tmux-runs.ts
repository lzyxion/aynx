/**
 * 프로젝트 시작 화면의 "실행 중인 세션" — 앱이 이 폴더에서 띄운 원격 tmux 세션(Rust `tmux_runs`). 화면 · 판정만, 부르기는 `app/tmux-runs.svelte.ts`.
 * 장부 · 이름 검사 · 명령 조립은 Rust 다. 여기서는 받은 줄을 칩 · 고르기 · 열기 계획으로 바꾼다.
 */
import { defaultStartIndex } from "$lib/project-start";
import type { PaneSpec } from "$lib/session/spec";
import type { Key } from "$lib/i18n/keys";

/** Rust `tmux_runs::RunState` */
export type TmuxRunState = "idle" | "app" | "attached" | "unchecked";

/** Rust `tmux_runs::RunRow` */
export interface TmuxRun {
  name: string;
  folder: string;
  /** `null` = 셸 */
  agent: string | null;
  stream: string;
  createdAt: number;
  state: TmuxRunState;
  /** 칩의 수 — 앱 밖 클라이언트 */
  clients: number;
  attached: number;
  windows: number;
  /** 이 세션에 붙은 이 앱 타일들의 스트림 */
  appStreams: string[];
  /** 기록된 스트림을 쥔 세션이 세션 서버에 없다 */
  streamFree: boolean;
}

export interface TmuxRunsReply {
  /** `false` = 접속이 없어 장부만 보고 낸 줄(서버에서 확인 전) */
  checked: boolean;
  rows: TmuxRun[];
}

export const NO_RUNS: TmuxRunsReply = { checked: false, rows: [] };

/** 원격 · tmux 를 켠 프로젝트에서만 읽는다 — 로컬 · tmux 끈 프로젝트 · 프로젝트 아닌 시작 화면은 장부를 묻지도 않는다 */
export function runsWanted(remoteAlias: string | null, projectTmux: boolean | null | undefined): boolean {
  return remoteAlias !== null && projectTmux === true;
}

/** 위 칸(실행 중인 세션)이 있으면 그 첫 줄, 없으면 지난 대화의 기본 줄 — 고르기 자리는 둘을 이어 센다(세션이 먼저) */
export function initialStartCursor(runCount: number, convoElsewhere: readonly boolean[]): number {
  return runCount > 0 ? 0 : defaultStartIndex(convoElsewhere);
}

export type RunChip = { tone: TmuxRunState; key: Key; params?: Record<string, number> };

/** 붙어 있음은 타일 머리줄 tmux 메뉴와 같은 글자(`pane.tmux.state.attached`) */
export function runChipOf(run: Pick<TmuxRun, "state" | "clients">): RunChip {
  switch (run.state) {
    case "idle":
      return { tone: "idle", key: "app.projectStart.runs.idle" };
    case "app":
      return { tone: "app", key: "app.projectStart.runs.app" };
    case "attached":
      return { tone: "attached", key: "pane.tmux.state.attached", params: { n: run.clients } };
    default:
      return { tone: "unchecked", key: "app.projectStart.runs.unchecked" };
  }
}

/** 시작부터 지난 시간 `HH:MM` 타이머 — 시는 24 를 넘어도 그대로 센다 */
export function runElapsed(createdAt: number, now: number): string {
  const min = Math.max(0, Math.floor((now - createdAt) / 60_000));
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** 끄기는 서버에서 확인한 줄만 — 확인 전 줄은 그 이름이 아직 있는지도 모른다 */
export function runKillable(reply: Pick<TmuxRunsReply, "checked">): boolean {
  return reply.checked;
}

export type RunOpenPlan =
  /** 이 앱의 타일이 이미 붙어 있다 — 새로 열지 않고 그 타일로 */
  | { kind: "focus"; streams: string[] }
  /** `stream` 이 있으면 기록의 스트림을 이어받는다(신호가 이 타일로 온다) · `null` 이면 새 스트림으로 함께 본다 */
  | { kind: "open"; stream: string | null };

/**
 * 스트림 이어받기는 **어느 타일도 그 스트림을 쥐지 않을 때만** — 세션 서버(`streamFree`)와 이 앱의 배치(`heldByTile` — 이 창 · 다른 창 · 저장된
 * 워크스페이스) 둘 다 비어야 한다. 한 스트림을 산 타일 둘이 나눠 들면 신호 · 거울 · 체크포인트가 섞인다(세션 서버도 `reserve_unheld` 로 다시 막는다).
 */
export function runOpenPlan(run: Pick<TmuxRun, "state" | "appStreams" | "stream" | "streamFree">, heldByTile: (stream: string) => boolean): RunOpenPlan {
  if (run.state === "app" && run.appStreams.length > 0) return { kind: "focus", streams: run.appStreams };
  return { kind: "open", stream: run.streamFree && !heldByTile(run.stream) ? run.stream : null };
}

/** 시작 화면으로 되돌아갈 자리 — `PaneSpec.startProject` 와 같은 모양(원격만) */
export type RunBack = { projectId: string; folder: string; host: string };

/**
 * 프로젝트 탭의 원격 타일이면 그 시작 화면 자리 — 탭의 프로젝트(`TabSpec.projectId`) · 그 프로젝트의 호스트와 같은 별칭 · 타일의 시작 폴더
 * (`cwd`, 배치 복원 뒤에는 `restart.cwd`)가 다 있어야 한다. 새로 시작 · [열기] · 새 원격 워크트리가 모두 이 셋을 남긴다.
 */
export function projectBackOf(
  pane: Pick<PaneSpec, "kind" | "alias" | "adhoc" | "cwd" | "restart">,
  project: { id: string; host: string | null } | null,
): RunBack | null {
  if (pane.kind !== "ssh" || pane.adhoc || !project?.host?.trim()) return null;
  const alias = pane.alias?.trim() ?? "";
  if (alias === "" || alias.toLowerCase() !== project.host.trim().toLowerCase()) return null;
  const folder = (pane.cwd ?? pane.restart?.cwd ?? "").trim();
  return folder === "" ? null : { projectId: project.id, folder, host: alias };
}

/**
 * [열기] 의 새 타일 — 붙기만 하는 1회용 표시(`tmuxAttach`)와 이름 힌트(`tmux`) · 그 폴더(`cwd`). tmux 를 끈 호스트여도 tmux 로 붙는다(`forceTmux`).
 * 시작 명령(`autorun`)은 싣지 않는다 — 세션 안은 이미 돌고 있다.
 */
export function runPane(base: PaneSpec, run: Pick<TmuxRun, "name">, back: RunBack, stream: string | null): PaneSpec {
  return {
    ...base,
    tmux: run.name,
    cwd: back.folder,
    forceTmux: true,
    tmuxAttach: { ...back },
    ...(stream !== null ? { historyStreamId: stream } : {}),
  };
}

/** 세션 서버의 `[tmux-gone]` — 붙으려던 세션이 서버에 이미 없다(장부에서도 지웠다) */
export function isTmuxGone(e: unknown): boolean {
  return errorText(e).includes("[tmux-gone]");
}

/** `isLiveSessionConflict` 와 같은 순서 — 열기 오류는 `detail.message` 에 서버 글을 싣는다 */
function errorText(e: unknown): string {
  if (e && typeof e === "object" && "detail" in e) {
    const d = (e as { detail: unknown }).detail;
    if (d && typeof d === "object" && "message" in d) return String((d as { message: unknown }).message);
  }
  return e instanceof Error ? e.message : String(e);
}
