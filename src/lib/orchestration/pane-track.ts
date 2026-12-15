// 진행 칸 안 작업 보기(`player/PaneTrack`)와 작업 표(`player/TrackRow`)의 순수 층 — 타임라인 줄을 사람 말 한 줄로, 지금 줄(`trackNow`) · 지시 · 아래 단추 줄을 고른다.
// 도구 원어(`Edit` · `command_execution`)는 종류 낱말로 바꾸고 id 는 싣지 않는다. 판정은 전용 탭과 같은 `reviewActions` 다(서버가 다시 판정).
// 툴팁(`PaneLine.full`)은 사람 글뿐이다 — 도구 인자 JSON 은 어디에도 싣지 않는다(12-14 실기 8).

import type { TranscriptItem } from "$lib/context";
import type { Key } from "$lib/i18n/keys";
import type { AttemptView, ReportView, ReviewReportView, ReviewView, RunDetail, TaskView, WorkerActivity, WorkerApprovalView } from "./model/types";
import { lyricLines, type LyricKind } from "./model/lyrics";
import { turnRunning, type TrackNeed, type TrackRow } from "./model/album";
import { reviewActions, reviewReport, validAccepted } from "./model/review";
import { clipText, shortOid, type Tr } from "./model/text";
import { approvalShownText } from "./in-tile";

const COMMAND = new Set(["Bash", "PowerShell", "shell", "local_shell", "command", "exec_command", "run_command", "commandExecution", "command_execution", "agyCommand"]);
const EDIT = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit", "apply_patch", "file_change", "fileChange", "agyEdit", "write_to_file", "replace_file_content", "multi_replace_file_content"]);
const READ = new Set(["Read", "LS", "read_file", "view_file", "view_file_outline", "list_dir"]);
const SEARCH = new Set(["Grep", "Glob", "grep_search", "find_by_name", "codebase_search"]);
const WEB = new Set(["WebFetch", "WebSearch", "web_search", "webSearch", "web__run", "read_url_content", "search_web"]);
const AGENT = new Set(["Task", "Agent", "spawn_agent", "invoke_subagent"]);
const PLAN = new Set(["TodoWrite", "update_plan"]);

/** Aynx 작업자 · 검토자 도구(`orchestration/tools.rs` 의 표) — Codex · agy 는 이름만, Claude 는 `mcp__<aynx…>__<도구>` 로 온다 */
const AYNX: Record<string, Key> = {
  get_task: "orch.inTile.track.tool.getTask",
  commit_changes: "orch.inTile.track.tool.commit",
  report_done: "orch.inTile.track.tool.report",
  get_diff: "orch.inTile.track.tool.getDiff",
  report_review: "orch.inTile.track.tool.review",
};
/** 도구 이름을 모르는 MCP 호출(Codex 옛 판 · agy `call_mcp_tool`) */
const MCP_BARE = new Set(["mcp_tool_call", "mcpToolCall", "call_mcp_tool"]);
/** 서버 보고 줄이 같은 일을 이미 적는다 */
const REPORT_TOOLS = new Set(["report_done", "report_review"]);

function mcpName(name: string): { server: string; tool: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? { server: m[1], tool: m[2] } : null;
}

/** Aynx 도구의 맨 이름 — 아니면 `null`. agy 턴 서버 이름에는 난수 꼬리가 붙는다 */
function aynxTool(name: string): string | null {
  const m = mcpName(name);
  if (m) return /^aynx/i.test(m.server) && m.tool in AYNX ? m.tool : null;
  return name in AYNX ? name : null;
}

/** 모르는 도구는 `null` — 이름 그대로 둔다 */
export function paneToolKey(name: string): Key | null {
  if (COMMAND.has(name)) return "orch.bar.tool.command";
  if (EDIT.has(name)) return "orch.bar.tool.files";
  if (READ.has(name)) return "orch.inTile.track.tool.read";
  if (SEARCH.has(name)) return "orch.inTile.track.tool.search";
  if (WEB.has(name)) return "orch.bar.tool.web";
  if (AGENT.has(name)) return "orch.inTile.track.tool.agent";
  if (PLAN.has(name)) return "orch.inTile.track.tool.plan";
  const aynx = aynxTool(name);
  if (aynx) return AYNX[aynx];
  if (MCP_BARE.has(name)) return "orch.inTile.track.tool.mcp";
  return null;
}

/** 종류 낱말 — 남의 MCP 는 `<서버> · <도구>` 원어 · 모르는 도구는 이름 그대로. 진행 칸 목록 줄 · 작업 보기가 같이 쓴다 */
export function toolWord(name: string, tr: Tr): string {
  const k = paneToolKey(name);
  if (k) return tr(k);
  const m = mcpName(name);
  return m ? tr("orch.inTile.track.tool.mcpNamed", { server: m.server, tool: m.tool }) : name;
}

/**
 * 턴 기록의 마지막 도구(`lastTool` — 이름 뒤에 대상이 붙기도 한다)를 표 · 타임라인과 같은 낱말로 바꾼다.
 * 모르는 도구는 `null`(부르는 쪽이 원어 그대로) — MCP 이름(`mcp__<서버>__<도구>`)은 늘 낱말이 된다.
 */
export function lastToolWord(lastTool: string, tr: Tr): string | null {
  const name = lastTool.trim().split(/\s+/)[0] ?? "";
  if (!name) return null;
  return paneToolKey(name) || mcpName(name) ? toolWord(name, tr) : null;
}

const HEAD = /^\s*\[aynx\b[^\]\n]*\]\s*/i;
const TASK_TITLE = /^#\s*Task:\s*(.+)$/m;

/**
 * 지시 원문의 사람 말 첫 줄 — 머리표(`[Aynx · worker att-… · Task task-…]` · `[aynx]`)를 걷는다.
 * 작업자 첫 지시는 앱이 붙인 안내 문단이 앞서므로 `# Task:` 제목 줄을 고른다(`spawn.rs` `task_body`).
 */
export function promptHead(text: string): string {
  const head = HEAD.exec(text);
  const body = head ? text.slice(head[0].length) : text;
  const title = head ? TASK_TITLE.exec(body) : null;
  if (title) return title[1].trim();
  return body.split("\n").find((l) => l.trim() !== "")?.trim() ?? "";
}

export interface PaneLine {
  key: string;
  /** `state` = 대화 기록에 없는 지금 줄(`withNow`) */
  kind: LyricKind | "state";
  at: number | null;
  text: string;
  /** 진행 중인 도구 */
  pending: boolean;
  tool: string | null;
  warn: boolean;
  ok: boolean;
  /** 잘린 사람 글의 전문 — 툴팁. 없으면 툴팁은 `text` */
  full: string | null;
  /** 지시 줄에만 — 원문(지시 카드가 읽는다) */
  body?: string;
}

/** 대시 덧말 없는 칸 문구 — 지시 · 보고는 지시 카드 · 보고 카드가 전문을 보이므로 타임라인에는 표지만 */
const PANE_KEY: Partial<Record<Key, Key>> = {
  "orch.lyric.prompt": "orch.inTile.lyric.prompt",
  "orch.lyric.report": "orch.lyric.reportBare",
  "orch.lyric.blocked": "orch.inTile.lyric.blocked",
};

/** worktree 안 절대 경로는 worktree 기준 상대 경로로 — 칸이 좁아 앞이 같은 긴 경로는 잘려 파일 이름을 못 본다 */
export function worktreeRelative(target: string, worktree: string | null | undefined): string {
  const wt = worktree?.replace(/[\\/]+$/, "") ?? "";
  if (!wt || target.length <= wt.length + 1) return target;
  const head = target.slice(0, wt.length);
  const sep = target[wt.length];
  const same = head.replace(/\\/g, "/").toLowerCase() === wt.replace(/\\/g, "/").toLowerCase();
  return same && (sep === "/" || sep === "\\") ? target.slice(wt.length + 1) : target;
}

/** 도구 한 줄 — 타임라인의 도구 줄과 작업 표의 지금 줄(`rowLines`)이 같은 글을 쓴다 */
export function toolLine(name: string, summary: string | null | undefined, worktree: string | null | undefined, tr: Tr): string {
  const word = toolWord(name, tr);
  const raw = (summary ?? "").trim();
  const target = raw ? worktreeRelative(raw, worktree) : "";
  return target ? `${word} · ${target}` : word;
}

export function paneLines(
  items: readonly TranscriptItem[],
  a: Pick<AttemptView, "id" | "turns" | "blocked" | "worktree">,
  reports: readonly Pick<ReportView, "reportId" | "attemptId" | "outcome" | "summary" | "at">[],
  tr: Tr,
): PaneLine[] {
  const out: (PaneLine & { times: number; bare: string })[] = [];
  for (const l of lyricLines(items, a, reports, (k, v) => tr(PANE_KEY[k] ?? k, v))) {
    let text = l.text;
    let full = l.full;
    if (l.tool !== undefined && (l.kind === "tool" || l.kind === "denied")) {
      const aynx = aynxTool(l.tool);
      if (l.kind === "tool" && aynx && REPORT_TOOLS.has(aynx) && !l.pending && !l.error) continue;
      const what = toolLine(l.tool, l.target, a.worktree, tr);
      text = l.kind === "denied" ? tr("orch.inTile.lyric.denied", { what }) : what;
      full = null;
    } else if (l.kind === "prompt" && l.body !== undefined) {
      if (!promptHead(l.body)) continue;
      full = null;
    } else if (l.kind === "report" && l.key.startsWith("r")) {
      full = null;
    }
    const line = {
      key: l.key,
      kind: l.kind,
      at: l.at,
      text,
      pending: l.pending,
      tool: l.tool ?? null,
      warn: l.kind === "denied" || l.error,
      ok: l.kind === "report" && !l.error,
      full,
      ...(l.kind === "prompt" && l.body !== undefined ? { body: l.body } : {}),
      times: 1,
      bare: text,
    };
    // 대상 없는 같은 도구 줄이 잇따르면 한 줄로 묶는다(정보 없는 줄 여럿)
    const prev = out[out.length - 1];
    const plain = (x: PaneLine) => x.kind === "tool" && !x.pending && !x.warn;
    if (prev && plain(prev) && plain(line) && !l.target && prev.bare === text) {
      prev.times += 1;
      prev.text = tr("orch.inTile.track.times", { text, n: prev.times });
      prev.at = line.at ?? prev.at;
      continue;
    }
    out.push(line);
  }
  return out.map(({ times: _t, bare: _b, ...l }) => l);
}

export interface PaneBar {
  accept: boolean;
  acceptFlip: boolean;
  reject: boolean;
  rejectFlip: boolean;
  /** 단추 옆 안내 글 */
  cap: Key | null;
  /** 단추 줄 밖의 관문 — [스웜 권한], 또는 작업 보기 안 관문 블록(검증 확인 · 충돌 · 멈춤) */
  go: "permissions" | "gate" | null;
}

export function paneBar(detail: RunDetail, task: TaskView, need: TrackNeed | null): PaneBar {
  const acc = validAccepted(detail, task.id);
  const ra = reviewActions(task, reviewReport(detail, task), detail.state, !!acc?.integrationCommit);
  const base = { accept: ra.accept && ra.blocked === null, acceptFlip: ra.acceptFlip, reject: ra.reject, rejectFlip: ra.rejectFlip };
  if (need === "blocked") return { ...base, cap: "orch.inTile.track.cap.blocked", go: "permissions" };
  if (need) return { ...base, cap: "orch.inTile.track.cap.gate", go: "gate" };
  if (ra.accept && ra.blocked) return { ...base, cap: ra.blocked, go: null };
  if (ra.accept || ra.reject) return { ...base, cap: task.state === "reported" ? "orch.inTile.track.cap.reported" : null, go: null };
  if (acc) return { ...base, cap: "orch.inTile.track.cap.accepted", go: null };
  const live = detail.state === "running" || detail.state === "paused" || detail.state === "stopping";
  return { ...base, cap: live && (task.state === "todo" || task.state === "active") ? "orch.inTile.track.cap.wait" : null, go: null };
}

/**
 * [변경 보기] — diff 타일은 프로젝트 독에 있는 저장소에서만 열린다(`projectAtRepo`). 독 판정을 기다리는 동안(`null`)도 꺼 둔다.
 * 독에 없으면 처음부터 꺼 두고 까닭을 툴팁으로.
 */
export function paneDiffGate(changes: boolean, inDock: boolean | null): { on: boolean; title: Key } {
  if (inDock === false) return { on: false, title: "orch.inTile.track.diff.noProject" };
  return { on: changes && inDock === true, title: "orch.inTile.track.diff.title" };
}

/** 프로젝트 독에서 저장소를 찾는다 — 경로 동일성은 부르는 쪽이 넘긴 OS 판정(`same`, Rust)이 정한다. diff 를 여는 길과 같은 판정이다 */
export async function projectAtRepoIn<P extends { path: string }>(
  repo: string,
  list: readonly P[],
  same: (path: string, candidates: string[]) => Promise<number | null>,
): Promise<P | null> {
  let found: number | null = null;
  try {
    found = await same(repo, list.map((x) => x.path));
  } catch {
    found = null;
  }
  return found === null ? null : (list[found] ?? null);
}

// ── 지금 줄 — 작업 표 둘째 줄의 "지금 하는 일" = 작업 보기 타임라인의 마지막 줄. 둘 다 `trackNow` 하나에서 뽑는다 ──

/** `run` 도는 중 · `warn` 사람만 풀 일 · `ok` 수락 · `mute` 그 밖 */
export type NowTone = "run" | "warn" | "ok" | "mute";

/** `key` 가 타임라인 줄의 열쇠면 그 줄이 곧 지금 줄이다(덧붙이지 않는다) */
export interface TrackNow {
  key: string;
  text: string;
  tone: NowTone;
}

export interface TrackNowIn {
  detail: Pick<RunDetail, "state" | "tasks" | "accepted" | "verify">;
  task: TaskView;
  /** `trackRows`(+ 승인 표지) 의 그 줄 */
  row: Pick<TrackRow, "need" | "glyph" | "blockedNeed" | "writer">;
  /** 그 작업의 가장 오래된 대기 승인 */
  ask: Pick<WorkerApprovalView, "tool" | "shown" | "mcpServer"> | null;
  /** 지금 시도의 타임라인 줄 — 작업 보기는 대화 기록(`paneLines`), 작업 표는 서버 칸(`rowLines`) */
  lines: readonly PaneLine[];
  judgeName?: string;
}

const NOW_KEY = "now";

/** 승인 카드가 묻는 것 한 줄 — `명령 실행 git status` */
export function askWhat(a: Pick<WorkerApprovalView, "tool" | "shown" | "mcpServer">, tr: Tr): string {
  const word = a.mcpServer && !paneToolKey(a.tool) && !mcpName(a.tool)
    ? (a.tool ? tr("orch.inTile.track.tool.mcpNamed", { server: a.mcpServer, tool: a.tool }) : tr("orch.inTile.track.tool.mcp"))
    : toolWord(a.tool, tr);
  // 승인 카드와 같은 글 — Codex 가 겹쳐 쓴 이스케이프를 푼다
  const shown = clipText(approvalShownText(a.tool, a.shown).replace(/\s+/g, " ").trim(), 80).short;
  return shown ? `${word} ${shown}` : word;
}

export function trackNow(c: TrackNowIn, tr: Tr): TrackNow {
  const S = (text: string, tone: NowTone): TrackNow => ({ key: NOW_KEY, text, tone });
  const { detail, task, row } = c;
  if (c.ask) return S(tr("orch.inTile.track.doing.ask", { what: askWhat(c.ask, tr) }), "warn");
  switch (row.need) {
    case "blocked":
      return S(tr("orch.inTile.now.blocked", { need: clipText(row.blockedNeed ?? "", 80).short }), "warn");
    case "conflict":
      return S(tr("orch.inTile.now.conflict"), "warn");
    case "verify":
      return S(tr("orch.inTile.now.verify", { command: clipText(detail.verify?.command ?? "", 40).short }), "warn");
    case "verify-failed":
      return S(tr("orch.inTile.now.verifyFailed"), "warn");
    case "stuck":
      return S(tr("orch.inTile.now.stuck"), "warn");
  }
  if (row.glyph === "playing") {
    const last = c.lines[c.lines.length - 1];
    return last ? { key: last.key, text: last.text, tone: "run" } : S(tr("orch.inTile.now.working"), "run");
  }
  if (row.glyph === "reviewing") return S(tr("orch.inTile.now.reviewing", { who: c.judgeName || tr("orch.actor.reviewer") }), "run");
  const acc = validAccepted(detail, task.id);
  if (acc) return S(acc.integrationCommit ? tr("orch.inTile.now.integrated", { oid: shortOid(acc.integrationCommit) }) : tr("orch.inTile.now.accepted"), "ok");
  const halted = detail.state === "stopped" || detail.state === "stopping";
  switch (task.state) {
    case "reported":
      // 멈춘 · 끝난 스웜에서는 조정자가 판정하지 못한다(조율 권한이 풀렸다)
      if (detail.state === "orphaned") return S(tr("orch.inTile.now.reportedOrphaned"), "mute");
      if (halted) return S(tr("orch.inTile.now.reportedStopped"), "mute");
      if (detail.state === "done") return S(tr("orch.inTile.now.reportedEnded"), "mute");
      return S(tr("orch.inTile.now.reported"), "run");
    case "integrating":
      return S(tr("orch.inTile.now.integrating"), "run");
    case "conflict":
      return S(tr("orch.inTile.now.resolving"), "run");
    case "rejected":
      return S(tr("orch.inTile.now.rejected"), "mute");
    case "cancelled":
      return S(tr("orch.inTile.now.cancelled"), "mute");
    case "active":
      if (detail.state === "orphaned") return S(tr("orch.inTile.now.orphaned"), "mute");
      if (halted) return S(tr("orch.inTile.now.stopped"), "mute");
      return S(tr(detail.state === "paused" ? "orch.inTile.now.paused" : "orch.inTile.now.idle"), "mute");
    default: {
      const parts = [tr(row.writer ? "orch.inTile.now.reassign" : "orch.inTile.now.noArtist")];
      const nos = task.dependsOn.map((id) => detail.tasks.findIndex((x) => x.id === id) + 1).filter((n) => n > 0);
      if (nos.length > 0) parts.push(tr("orch.inTile.pane.sub.after", { list: nos.join(", ") }));
      if (halted) parts.push(tr("orch.inTile.now.stopped"));
      return S(parts.join(" · "), "mute");
    }
  }
}

/**
 * 작업 보기 타임라인의 끝 = 지금 줄. 마지막 타임라인 줄이 곧 지금 줄(같은 열쇠 · 같은 글)이면 그대로, 아니면 붙인다.
 * 작업 보기도 지금 줄은 표와 같은 `rowLines` 로 짓는다 — 대화 기록이 늦거나 앞서도 두 곳의 낱말이 갈리지 않는다.
 */
export function withNow(lines: readonly PaneLine[], now: TrackNow): PaneLine[] {
  const last = lines[lines.length - 1];
  if (last && (last.key === now.key || last.text === now.text)) return [...lines];
  return [...lines, { key: NOW_KEY, kind: "state", at: null, text: now.text, pending: false, tool: null, warn: now.tone === "warn", ok: now.tone === "ok", full: null }];
}

/**
 * 작업 표의 타임라인 줄 — 대화 기록을 읽지 않는 자리라 서버 칸(턴 · 보고 · 막힘 + 활동 읽기의 마지막 도구)으로 짓는다.
 * 도구 줄 글은 타임라인과 같은 `toolLine` 이다.
 */
export function rowLines(
  a: AttemptView | null,
  reports: readonly Pick<ReportView, "reportId" | "attemptId" | "outcome" | "summary" | "at">[],
  act: Pick<WorkerActivity, "recent"> | null | undefined,
  tr: Tr,
): PaneLine[] {
  if (!a) return [];
  const out = paneLines([], a, reports, tr);
  if (!turnRunning(a)) return out;
  const tools = act?.recent?.tools ?? [];
  const turns = a.turns ?? [];
  const lastTool = turns.length > 0 ? turns[turns.length - 1].lastTool?.trim() : "";
  const named = tools[tools.length - 1] ?? (lastTool ? { name: lastTool.split(/\s+/)[0], summary: "", pending: false } : null);
  if (!named) return out;
  const aynx = aynxTool(named.name);
  if (aynx && REPORT_TOOLS.has(aynx) && !named.pending) return out;
  out.push({
    key: `act|${named.name}|${named.summary}`,
    kind: "tool",
    at: act?.recent?.lastAt ?? null,
    text: toolLine(named.name, named.summary, a.worktree, tr),
    pending: named.pending,
    tool: named.name,
    warn: false,
    ok: false,
    full: null,
  });
  return out;
}

/** # 칸 그림 하나 — 리듬바 · `!`(사람만 풀 일) · ✓ · ❚❚(워커가 붙은 채 쉼) · ✕(취소) · 번호 */
export type TrackMark = "play" | "review" | "need" | "done" | "halt" | "cancel" | "number";

export function trackMark(row: Pick<TrackRow, "need" | "glyph" | "tone" | "writer">, task: Pick<TaskView, "state">): TrackMark {
  if (row.need || row.glyph === "attention") return "need";
  if (row.glyph === "playing") return "play";
  if (row.glyph === "reviewing") return "review";
  if (row.tone === "done") return "done";
  if (task.state === "cancelled") return "cancel";
  if (task.state === "active" && row.writer) return "halt";
  return "number";
}

// ── 지시 카드 · 검토 한 줄 · 판정 줄 ──

/** 앱이 붙인 안내 문단 · 머리표를 걷은 브리프 원문. 첫 지시는 `# Task:` 아래(목표 · 범위 · 끝 조건), 이어지는 지시는 머리표 뒤 전부 */
export function briefText(text: string): string {
  const head = HEAD.exec(text);
  const body = head ? text.slice(head[0].length) : text;
  const title = head ? TASK_TITLE.exec(body) : null;
  const rest = title ? body.slice(title.index + title[0].length) : body;
  return rest
    .replace(/^\s*##\s*Goal\s*$/m, "")
    .replace(/^##\s+/gm, "")
    .trim();
}

/** 가장 최근 지시 — 기록(끝 한 쪽)에 없으면 작업 목표(조정자가 쓴 글) */
export function paneBrief(lines: readonly PaneLine[], task: Pick<TaskView, "goal">, fallbackAt: number | null): { text: string; at: number | null } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l.kind !== "prompt" || l.body === undefined) continue;
    const text = briefText(l.body);
    if (text) return { text, at: l.at };
  }
  const goal = task.goal.trim();
  return goal ? { text: goal, at: fallbackAt } : null;
}

/** 그 보고에 대한 지금 판정 — 낡은 · 늦은 판정은 빼고 가장 최근 */
export function reportReview(d: Pick<RunDetail, "reviewReports">, reportId: string | null | undefined): ReviewReportView | null {
  if (!reportId) return null;
  const list = (d.reviewReports ?? []).filter((r) => r.reportId === reportId && r.state === "current");
  return list.length > 0 ? list.reduce((x, y) => (y.at >= x.at ? y : x)) : null;
}

/** 이미 판정된 작업 — 유효한 수락이면 그 수락, 반려 상태면 마지막 반려 기록. 판정자는 조정자(`coordinator`) · 사람 */
export function trackVerdict(
  d: Pick<RunDetail, "accepted" | "reviews">,
  task: Pick<TaskView, "id" | "state">,
): { decision: "accepted" | "rejected"; by: "coordinator" | "human"; at: number } | null {
  const acc = validAccepted(d, task.id);
  if (acc) return { decision: "accepted", by: acc.reviewer, at: acc.acceptedAt };
  if (task.state !== "rejected") return null;
  const rej = (d.reviews ?? []).filter((r: ReviewView) => r.taskId === task.id && r.decision === "rejected");
  const last = rej.length > 0 ? rej.reduce((x, y) => (y.at >= x.at ? y : x)) : null;
  return last ? { decision: "rejected", by: last.reviewer, at: last.at } : null;
}
