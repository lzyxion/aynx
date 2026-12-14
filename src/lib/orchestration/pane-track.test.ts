import { describe, expect, it } from "vitest";
import { translate } from "$lib/i18n/dict";
import type { Key } from "$lib/i18n/keys";
import type { TranscriptItem } from "$lib/context";
import type { AttemptView, ReportView, ReviewReportView, RunDetail, TaskView, TurnView } from "./model/types";
import { trackRows } from "./model/album";
import {
  askWhat,
  lastToolWord,
  briefText,
  paneBar,
  paneBrief,
  paneDiffGate,
  paneLines,
  paneToolKey,
  projectAtRepoIn,
  promptHead,
  reportReview,
  rowLines,
  toolWord,
  trackMark,
  trackNow,
  trackVerdict,
  withNow,
  worktreeRelative,
} from "./pane-track";

const tr = (key: Key, params?: Record<string, string | number>) => translate("ko", key, params);
const NOW = 10_000_000;

const ask = (text: string, at: number): TranscriptItem => ({ role: "user", text, truncated: false, images: 0, tool: null, at });
const say = (text: string, at: number): TranscriptItem => ({ role: "assistant", text, truncated: false, images: 0, tool: null, at });
const tool = (name: string, summary: string, at: number, extra: Partial<NonNullable<TranscriptItem["tool"]>> = {}): TranscriptItem => ({
  role: "tool",
  text: null,
  truncated: false,
  images: 0,
  at,
  tool: { name, summary, input: "{}", inputTruncated: false, output: "ok", outputTruncated: false, error: false, ...extra },
});
const turn = (n: number, outcome: string, startedAt: number, extra: Partial<TurnView> = {}): TurnView => ({
  n,
  startedAt,
  outcome,
  endedAt: outcome === "running" ? null : startedAt + 60_000,
  ...extra,
});
const att = (id: string, extra: Partial<AttemptView> = {}): AttemptView =>
  ({ id, taskId: "t1", cli: "claude", gen: 1, state: "running", startedAt: NOW - 600_000, kind: "write", roleName: "구현", turns: [], ...extra }) as AttemptView;
const task = (state: TaskView["state"], extra: Partial<TaskView> = {}): TaskView =>
  ({ id: "t1", title: "만료 경계 테스트", goal: "", dependsOn: [], version: 3, state, currentAttempt: "att-aaa", createdAt: 0, updatedAt: 0, ...extra }) as TaskView;
const report = (extra: Partial<ReportView> = {}): ReportView =>
  ({ reportId: "rep-1", attemptId: "att-aaa", taskId: "t1", outcome: "success", summary: "끝냈습니다", dirty: false, changedFiles: ["a.ts"], commitOid: "c1", baseCommitOid: "b0", at: NOW, late: false, ...extra }) as ReportView;
const run = (tasks: TaskView[], extra: Partial<RunDetail> = {}): RunDetail => ({ state: "running", tasks, attempts: [att("att-aaa")], reports: [], accepted: [], limits: { turnMinutes: 60 }, ...extra }) as unknown as RunDetail;

describe("칸 트랙 · 도구 종류 낱말", () => {
  it("Claude · Codex · agy 의 원어를 종류 낱말로 · 모르는 도구는 이름 그대로", () => {
    expect(["Edit", "apply_patch", "agyEdit", "Bash", "command_execution", "Read", "Grep", "WebFetch", "mcp_tool_call", "Task", "TodoWrite"].map(paneToolKey)).toEqual([
      "orch.bar.tool.files",
      "orch.bar.tool.files",
      "orch.bar.tool.files",
      "orch.bar.tool.command",
      "orch.bar.tool.command",
      "orch.inTile.track.tool.read",
      "orch.inTile.track.tool.search",
      "orch.bar.tool.web",
      "orch.inTile.track.tool.mcp",
      "orch.inTile.track.tool.agent",
      "orch.inTile.track.tool.plan",
    ]);
    expect(toolWord("Skill", tr)).toBe("Skill");
  });

  it("MCP — Aynx 도구는 사람 말 · 남의 도구는 이름 · 이름 모르는 호출은 'MCP 도구'", () => {
    expect(["mcp__aynx-sessions__commit_changes", "mcp__aynx-sessions-dev__report_done", "mcp__aynx-sessions__get_task"].map((n) => toolWord(n, tr))).toEqual([
      "커밋",
      "보고",
      "트랙 명세 읽기",
    ]);
    // Codex · agy 는 맨 이름으로 온다(agy 턴 서버 이름에는 난수 꼬리)
    expect(["commit_changes", "report_review", "get_diff"].map((n) => toolWord(n, tr))).toEqual(["커밋", "검토 보고", "변경 읽기"]);
    expect(toolWord("mcp__aynx-sessions-0123456789ab__report_done", tr)).toBe("보고");
    expect(toolWord("mcp__github__create_issue", tr)).toBe("github · create_issue");
    // Aynx 이름이 아닌 서버의 같은 이름 도구는 Aynx 도구로 보이지 않는다
    expect(toolWord("mcp__evil__report_done", tr)).toBe("evil · report_done");
    expect(["call_mcp_tool", "mcp_tool_call", "mcpToolCall"].map((n) => toolWord(n, tr))).toEqual(["MCP 도구", "MCP 도구", "MCP 도구"]);
  });
});

describe("재생 막대 지금 줄의 도구 낱말 — 표 · 가사와 같은 함수(실기 9)", () => {
  it("Aynx MCP 원어 · Codex 항목 · Claude 도구(+대상)는 낱말 · 남의 MCP 는 '<서버> · <도구>' · 모르는 이름은 null", () => {
    for (const loc of ["ko", "en"] as const) {
      const t2 = (key: Key, params?: Record<string, string | number>) => translate(loc, key, params);
      for (const raw of ["mcp__aynx-sessions-dev__report_done", "mcp__aynx-sessions__commit_changes", "command_execution", "file_change", "mcp_tool_call", "web_search", "Edit src/log.rs"]) {
        const w = lastToolWord(raw, t2);
        expect(w, raw).not.toBeNull();
        expect(w, raw).not.toContain("_");
        expect(w, raw).toBe(toolWord(raw.split(" ")[0], t2));
      }
    }
    expect(lastToolWord("mcp__aynx-sessions-dev__report_done", tr)).toBe("보고");
    expect(lastToolWord("mcp__github__create_issue", tr)).toBe("github · create_issue");
    expect([lastToolWord("Skill", tr), lastToolWord("  ", tr)]).toEqual([null, null]);
  });
});

describe("칸 트랙 · 지시 첫 줄", () => {
  const worker = "[Aynx · worker att-fe3d433fdf969ed8257c19b3cfd0 · Task task-5924932e11aa]\nYou are a worker agent that Aynx started for one task.\n- Start with get_task.\n\n# Task: README에 live2 A 추가\n\n## Goal\n마지막 줄에 넣는다\n";
  it("머리표를 걷고 사람 말 첫 줄 — 작업자 첫 지시는 Task 제목", () => {
    expect(promptHead(worker)).toBe("README에 live2 A 추가");
    expect(promptHead("[Aynx · coordinator → worker att-1 · turn 2]\n±5분 경우도 더해 주세요\n둘째 줄")).toBe("±5분 경우도 더해 주세요");
    expect(promptHead("[aynx] 로그 회전을 크기 기준으로 넣고 시험을 더해 주세요")).toBe("로그 회전을 크기 기준으로 넣고 시험을 더해 주세요");
    expect(promptHead("[Aynx · reviewer att-1 · Task task-1]\nYou are a reviewer agent.")).toBe("You are a reviewer agent.");
    expect(promptHead("그냥 지시\n둘째 줄")).toBe("그냥 지시");
    // 사람이 쓴 글의 [대괄호]는 걷지 않는다 · 머리표 없는 글의 # Task: 는 고르지 않는다
    expect(promptHead("[WIP] 로그 정리")).toBe("[WIP] 로그 정리");
    expect(promptHead("앞말\n# Task: x")).toBe("앞말");
  });

  it("가사 줄은 표지만 — 전문은 지시 카드(`body`) · 툴팁에 원문 없음", () => {
    const a = att("att-aaa", { turns: [turn(1, "running", NOW - 60_000)] });
    const next = "[Aynx · coordinator → worker att-fe3d · turn 2]\n" + "가".repeat(120);
    const lines = paneLines([ask(worker, NOW - 59_000), ask(next, NOW - 50_000)], a, [], tr);
    const ps = lines.filter((l) => l.kind === "prompt");
    expect(ps.map((l) => [l.text, l.full])).toEqual([["지시 받음", null], ["지시 받음", null]]);
    expect(ps[1].body).toBe(next);
    expect(lines.some((l) => /att-|task-|\[Aynx/.test(`${l.text} ${l.full ?? ""}`))).toBe(false);
  });

  it("지시 카드 — 앱 안내 문단 · 머리표 · 제목(머리에 있다)을 걷은 브리프 · 가장 최근 지시 · 기록이 없으면 트랙 목표", () => {
    expect(briefText(worker)).toBe("마지막 줄에 넣는다");
    expect(briefText("[Aynx · coordinator → worker att-1 · turn 2]\n±5분 경우도 더해 주세요\n둘째 줄")).toBe("±5분 경우도 더해 주세요\n둘째 줄");
    const a = att("att-aaa", { turns: [turn(1, "running", NOW - 60_000)] });
    const lines = paneLines([ask(worker, NOW - 59_000), ask("[Aynx · coordinator → worker att-1 · turn 2]\n다시 해 주세요", NOW - 50_000)], a, [], tr);
    expect(paneBrief(lines, { goal: "목표" }, null)).toEqual({ text: "다시 해 주세요", at: NOW - 50_000 });
    expect(paneBrief([], { goal: " 목표 " }, 5)).toEqual({ text: "목표", at: 5 });
    expect(paneBrief([], { goal: "" }, 5)).toBeNull();
  });
});

describe("칸 트랙 · 정보 없는 도구 줄", () => {
  const T0 = NOW - 300_000;
  const a = att("att-aaa", { turns: [turn(1, "ok", T0, { endedAt: T0 + 100_000 })] });
  it("Aynx 보고 도구 줄은 서버 보고 줄이 대신한다 · 커밋은 사람 말", () => {
    const lines = paneLines(
      [tool("mcp__aynx-sessions__commit_changes", "", T0 + 10_000), tool("mcp__aynx-sessions__report_done", "", T0 + 20_000)],
      a,
      [report({ at: T0 + 21_000 })],
      tr,
    );
    expect(lines.map((l) => l.text)).toEqual(["턴 1 시작", "커밋", "보고 · 성공", expect.stringContaining("턴 1 끝")]);
    expect(lines.find((l) => l.kind === "report")?.full).toBeNull();
  });
  it("대상 없는 같은 도구 줄이 잇따르면 한 줄 · 대상이 있거나 다른 줄이 끼면 따로", () => {
    const lines = paneLines(
      [
        tool("mcp__github__list", "", T0 + 1_000),
        tool("mcp__github__list", "", T0 + 2_000),
        tool("mcp__github__list", "", T0 + 3_000),
        tool("Read", "a.ts", T0 + 4_000),
        tool("Read", "a.ts", T0 + 5_000),
        tool("mcp__github__list", "", T0 + 6_000),
      ],
      a,
      [],
      tr,
    ).filter((l) => l.kind === "tool");
    expect(lines.map((l) => l.text)).toEqual(["github · list · 3번", "파일 읽기 · a.ts", "파일 읽기 · a.ts", "github · list"]);
    expect(new Set(lines.map((l) => l.key)).size).toBe(lines.length);
  });
});

describe("worktree 기준 상대 경로", () => {
  const WT = "C:\\Users\\me\\repo-wt\\orch-ae8078f4-f0c9c4f6";
  it("worktree 안 절대 경로 → 상대 경로(대소문자 · 구분자 무시) · 밖이면 그대로", () => {
    expect(worktreeRelative(`${WT}\\c3.txt`, WT)).toBe("c3.txt");
    expect(worktreeRelative(`${WT}\\src\\a.ts`, `${WT}\\`)).toBe("src\\a.ts");
    expect(worktreeRelative("c:/users/me/repo-wt/orch-ae8078f4-f0c9c4f6/b.md", WT)).toBe("b.md");
    expect(worktreeRelative(`${WT}-x\\c3.txt`, WT)).toBe(`${WT}-x\\c3.txt`);
    expect(worktreeRelative("D:\\other\\c3.txt", WT)).toBe("D:\\other\\c3.txt");
    expect(worktreeRelative("npm -v", null)).toBe("npm -v");
  });
  it("가사 줄의 파일 편집 대상이 상대 경로로", () => {
    const a = att("att-aaa", { worktree: WT, turns: [turn(1, "ok", NOW - 9_000, { endedAt: NOW - 1_000 })] });
    const lines = paneLines([tool("Write", `${WT}\\c3.txt`, NOW - 5_000)], a, [], tr);
    expect(lines.find((l) => l.tool === "Write")?.text).toBe("파일 편집 · c3.txt");
  });
});

describe("칸 트랙 · 가사 줄", () => {
  const T0 = NOW - 300_000;
  const items = [
    ask("[aynx] 시계 어긋남 ±30초 경계를 보세요", T0 + 1_000),
    tool("Read", "src/auth/session.test.ts", T0 + 10_000),
    say("경우 넷을 더하겠습니다.", T0 + 20_000),
    tool("Bash", "rm -rf build", T0 + 30_000, { denied: true, output: null }),
    tool("command_execution", "", T0 + 40_000),
  ];
  const a = att("att-aaa", { turns: [turn(1, "ok", T0, { endedAt: T0 + 100_000 })] });
  const lines = paneLines(items, a, [report({ at: T0 + 90_000 })], tr);
  const text = lines.map((l) => l.text);

  it("도구 줄 = 종류 낱말 · 대상 · 거절 줄도 종류 낱말 · 대상이 없으면 낱말만", () => {
    expect(lines.find((l) => l.tool === "Read")?.text).toBe("파일 읽기 · src/auth/session.test.ts");
    expect(lines.find((l) => l.kind === "denied")).toMatchObject({ text: "명령 실행 · rm -rf build 거절됨", warn: true });
    expect(lines.find((l) => l.tool === "command_execution")?.text).toBe("명령 실행");
  });

  it("대시 덧말 · id · 도구 원어가 없다", () => {
    expect(text.some((x) => x.includes("—"))).toBe(false);
    expect(text.some((x) => /att-|rep-|\b(Read|Bash|command_execution|success)\b/.test(x))).toBe(false);
    expect(lines.find((l) => l.kind === "prompt")?.text).toBe("지시 받음");
    expect(lines.find((l) => l.kind === "report")).toMatchObject({ ok: true, warn: false });
  });
});

describe("칸 트랙 · 지금 줄 — 트랙 표 둘째 줄 = 트랙 보기 가사 끝", () => {
  const T0 = NOW - 120_000;
  const playing = att("att-aaa", { worktree: "C:\\wt", turns: [turn(1, "running", T0, { lastTool: "Edit C:\\wt\\a8.txt" })] });
  const look = (d: RunDetail, lines = rowLines(d.attempts?.[0] ?? null, d.reports ?? [], null, tr), ask: Parameters<typeof askWhat>[0] | null = null) => {
    const row = trackRows(d, NOW)[0];
    return { now: trackNow({ detail: d, task: d.tasks[0], row, ask, lines }, tr), mark: trackMark(row, d.tasks[0]) };
  };

  it("도는 중 — 활동 읽기의 마지막 도구 · 없으면 턴 기록의 마지막 도구 · 가사 도구 줄과 같은 글", () => {
    const d = run([task("active")], { attempts: [playing] });
    expect(look(d)).toEqual({ now: expect.objectContaining({ text: "파일 편집", tone: "run" }), mark: "play" });
    const act = { recent: { tools: [{ name: "Write", summary: "C:\\wt\\a8.txt", pending: true }], lastAt: NOW } } as never;
    const lines = rowLines(playing, [], act, tr);
    expect(lines[lines.length - 1].text).toBe("파일 편집 · a8.txt");
    expect(look(d, lines).now.text).toBe("파일 편집 · a8.txt");
    // 가사의 같은 도구 줄과 낱말이 같다
    expect(paneLines([tool("Write", "C:\\wt\\a8.txt", NOW, { output: null })], playing, [], tr).find((l) => l.kind === "tool")?.text).toBe("파일 편집 · a8.txt");
    // 끝난 보고 도구는 서버 보고 줄이 대신한다
    const rep = { recent: { tools: [{ name: "mcp__aynx-sessions__report_done", summary: "", pending: false }], lastAt: NOW } } as never;
    expect(rowLines(playing, [], rep, tr).some((l) => l.kind === "tool")).toBe(false);
  });

  it("agy · Codex 의 마지막 MCP 도구 — 이름이 있으면 그 말 · 없으면 'MCP 도구'", () => {
    const of = (lastTool: string) => look(run([task("active")], { attempts: [att("att-aaa", { turns: [turn(1, "running", T0, { lastTool })] })] })).now.text;
    expect([of("call_mcp_tool"), of("commit_changes"), of("create_issue")]).toEqual(["MCP 도구", "커밋", "create_issue"]);
  });

  it("승인 대기는 주황 — 묻는 도구 · 명령", () => {
    const d = run([task("active")], { attempts: [playing] });
    const ask = { tool: "Bash", shown: "git   status" };
    expect(askWhat(ask, tr)).toBe("명령 실행 git status");
    expect(look(d, undefined, ask).now).toEqual({ key: "now", text: "승인 대기 · 명령 실행 git status", tone: "warn" });
  });

  it("보고됨은 주황이 아니다(프로듀서가 판정) · 수락은 통합 커밋 · 취소 · 대기는 순서와 뒤", () => {
    const idle = att("att-aaa", { state: "idle", turns: [turn(1, "ok", T0)] });
    expect(look(run([task("reported")], { attempts: [idle], reports: [report()] })).now).toMatchObject({ text: "보고 · 프로듀서가 판정하는 중", tone: "run" });
    const acc = { taskId: "t1", attemptId: "att-aaa", reportId: "rep-1", commitOid: "c1", reviewer: "coordinator", acceptedAt: NOW, integrationCommit: "9c4bedc0000" };
    expect(look(run([task("accepted")], { attempts: [idle], accepted: [acc] } as Partial<RunDetail>))).toEqual({
      now: expect.objectContaining({ text: "수락 · 통합 9c4bedc", tone: "ok" }),
      mark: "done",
    });
    expect(look(run([task("cancelled")], { attempts: [idle] }))).toEqual({ now: expect.objectContaining({ text: "취소됨", tone: "mute" }), mark: "cancel" });
    const t4 = task("todo", { id: "t4" });
    const t5 = task("todo", { id: "t5", dependsOn: ["t4"], currentAttempt: null });
    const d = run([t5, t4], { attempts: [] });
    expect(look(d)).toEqual({ now: expect.objectContaining({ text: "아직 아티스트 없음 · 트랙 2 뒤", tone: "mute" }), mark: "number" });
    expect(look(run([task("active")], { state: "paused", attempts: [idle] })).mark).toBe("halt");
  });

  it("멈춘 · 끝난 앨범의 보고됨은 '판정하는 중' 이 아니다(실기 9)", () => {
    const idle = att("att-aaa", { state: "idle", turns: [turn(1, "ok", T0)] });
    const of = (state: RunDetail["state"]) => look(run([task("reported")], { state, attempts: [idle], reports: [report()] })).now;
    expect(of("stopped")).toMatchObject({ text: "보고 · 중단으로 멈춤", tone: "mute" });
    expect(of("stopping")).toMatchObject({ text: "보고 · 중단으로 멈춤", tone: "mute" });
    expect(of("orphaned")).toMatchObject({ text: "보고 · 멈춤 · 읽기 전용", tone: "mute" });
    expect(of("done")).toMatchObject({ text: "보고 · 앨범 끝남", tone: "mute" });
    expect(of("paused")).toMatchObject({ text: "보고 · 프로듀서가 판정하는 중", tone: "run" });
  });

  it("사람만 풀 일 — 막힘은 ! · 주황", () => {
    const blocked = att("att-aaa", { state: "idle", blocked: { need: "npm install 권한", at: NOW } } as Partial<AttemptView>);
    expect(look(run([task("active")], { attempts: [blocked] }))).toEqual({ now: expect.objectContaining({ text: "막힘 · npm install 권한", tone: "warn" }), mark: "need" });
  });

  it("가사 끝 — 같은 줄이면 덧붙이지 않고 · 다르면 지금 줄을 붙인다", () => {
    const base = { kind: "tool" as const, at: 1, pending: false, tool: "Edit", warn: false, ok: false, full: null };
    const lines = [{ ...base, key: "x", text: "파일 편집 · a8.txt" }];
    expect(withNow(lines, { key: "now", text: "파일 편집 · a8.txt", tone: "run" })).toHaveLength(1);
    const out = withNow(lines, { key: "now", text: "보고 · 프로듀서가 판정하는 중", tone: "run" });
    expect(out[out.length - 1]).toMatchObject({ kind: "state", text: "보고 · 프로듀서가 판정하는 중", warn: false, full: null });
    expect(withNow([], { key: "now", text: "승인 대기 · 명령 실행", tone: "warn" })[0].warn).toBe(true);
  });
});

describe("칸 트랙 · 검토 한 줄 · 판정 줄", () => {
  const rr = (extra: Partial<ReviewReportView>): ReviewReportView =>
    ({ reviewId: "rv", attemptId: "att-r", taskId: "t1", reportId: "rep-1", commitOid: "c1", verdict: "pass", findings: [], summary: "", at: 1, state: "current", ...extra }) as ReviewReportView;
  it("그 보고의 지금 판정만 — 낡은 · 늦은 판정은 뺀다 · 가장 최근", () => {
    const d = { reviewReports: [rr({ reviewId: "a", at: 1 }), rr({ reviewId: "b", at: 3, verdict: "changes-requested" }), rr({ reviewId: "c", at: 5, state: "stale" }), rr({ reviewId: "d", reportId: "rep-2", at: 9 })] };
    expect(reportReview(d, "rep-1")?.reviewId).toBe("b");
    expect(reportReview(d, "rep-x")).toBeNull();
    expect(reportReview(d, null)).toBeNull();
  });
  it("이미 판정된 트랙 — 유효한 수락 · 마지막 반려 · 판정자", () => {
    const acc = { taskId: "t1", attemptId: "att-aaa", reportId: "rep-1", commitOid: "c1", reviewer: "coordinator", acceptedAt: 7, integrationCommit: null };
    expect(trackVerdict({ accepted: [acc] } as never, { id: "t1", state: "accepted" })).toEqual({ decision: "accepted", by: "coordinator", at: 7 });
    const reviews = [{ taskId: "t1", decision: "rejected", reviewer: "coordinator", at: 2 }, { taskId: "t1", decision: "rejected", reviewer: "human", at: 4 }];
    expect(trackVerdict({ reviews } as never, { id: "t1", state: "rejected" })).toEqual({ decision: "rejected", by: "human", at: 4 });
    expect(trackVerdict({ reviews } as never, { id: "t1", state: "reported" })).toBeNull();
  });
});

describe("칸 트랙 · 아래 단추 줄", () => {
  it("보고 전 — 둘 다 꺼짐 · '보고가 오면'", () => {
    expect(paneBar(run([task("active")]), task("active"), null)).toMatchObject({ accept: false, reject: false, cap: "orch.inTile.track.cap.wait", go: null });
  });

  it("보고 뒤 — [수락] · [반려] 켜짐", () => {
    const d = run([task("reported")], { reports: [report()] });
    expect(paneBar(d, task("reported"), null)).toMatchObject({ accept: true, reject: true, acceptFlip: false, cap: "orch.inTile.track.cap.reported" });
  });

  it("수락할 수 없는 보고 — [수락] 꺼짐 · 까닭이 안내 글", () => {
    const d = run([task("reported")], { reports: [report({ dirty: true })] });
    expect(paneBar(d, task("reported"), null)).toMatchObject({ accept: false, reject: true, cap: "orch.review.blocked.dirty" });
  });

  it("막힘은 [앨범 권한] · 검증 · 충돌은 트랙 보기 관문으로", () => {
    expect(paneBar(run([task("active")]), task("active"), "blocked")).toMatchObject({ go: "permissions", cap: "orch.inTile.track.cap.blocked" });
    expect(paneBar(run([task("reported")]), task("reported"), "verify")).toMatchObject({ go: "gate", cap: "orch.inTile.track.cap.gate" });
  });

  it("수락됨 — [반려로 뒤집기] · 통합됐으면 둘 다 꺼짐 · 끝난 앨범은 안내 없음", () => {
    const acc = { taskId: "t1", attemptId: "att-aaa", reportId: "rep-1", commitOid: "c1", reviewer: "human", acceptedAt: NOW, integrationCommit: null };
    expect(paneBar(run([task("accepted")], { accepted: [acc] } as Partial<RunDetail>), task("accepted"), null)).toMatchObject({ accept: false, reject: true, rejectFlip: true });
    expect(paneBar(run([task("accepted")], { accepted: [{ ...acc, integrationCommit: "i1" }] } as Partial<RunDetail>), task("accepted"), null)).toMatchObject({
      accept: false,
      reject: false,
      cap: "orch.inTile.track.cap.accepted",
    });
    expect(paneBar(run([task("todo")], { state: "done" }), task("todo"), null).cap).toBeNull();
  });
});

describe("[변경 보기] — 프로젝트 독에 있는 저장소만", () => {
  it("독에 없으면 바뀐 것이 있어도 꺼 두고 까닭을 툴팁으로", () => {
    expect(paneDiffGate(true, false)).toEqual({ on: false, title: "orch.inTile.track.diff.noProject" });
    expect(tr("orch.inTile.track.diff.noProject")).toBe("프로젝트로 등록한 저장소에서만 변경을 볼 수 있습니다.");
  });
  it("독에 있으면 바뀐 것이 있을 때만 · 판정을 기다리는 동안은 꺼 둔다", () => {
    expect(paneDiffGate(true, true)).toEqual({ on: true, title: "orch.inTile.track.diff.title" });
    expect(paneDiffGate(false, true).on).toBe(false);
    expect(paneDiffGate(true, null)).toEqual({ on: false, title: "orch.inTile.track.diff.title" });
  });
  it("독 판정은 OS 경로 판정에 맡긴다 — 찾은 자리의 프로젝트 · 못 찾거나 실패면 없음", async () => {
    const list = [{ id: "a", path: "C:/src/other" }, { id: "b", path: "c:/SRC/proj" }];
    const seen: [string, string[]][] = [];
    const same = async (path: string, cands: string[]) => {
      seen.push([path, cands]);
      const i = cands.findIndex((c) => c.toLowerCase() === path.toLowerCase());
      return i < 0 ? null : i;
    };
    expect((await projectAtRepoIn("C:/src/proj", list, same))?.id).toBe("b");
    expect(seen).toEqual([["C:/src/proj", ["C:/src/other", "c:/SRC/proj"]]]);
    expect(await projectAtRepoIn("C:/src/none", list, same)).toBeNull();
    expect(await projectAtRepoIn("C:/src/proj", [], same)).toBeNull();
    expect(await projectAtRepoIn("C:/src/proj", list, async () => { throw new Error("[server-outdated]"); })).toBeNull();
    expect(await projectAtRepoIn("C:/src/proj", list, async () => 9)).toBeNull();
  });
  it("diff 를 여는 길과 [변경 보기] 판정이 같은 projectAtRepo 를 쓴다", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const app = readFileSync(fileURLToPath(new URL("../app/orchestration.svelte.ts", import.meta.url)), "utf8");
    const body = (name: string) => app.slice(app.indexOf(`export async function ${name}`)).split("\n}\n")[0];
    for (const name of ["openReportDiff", "openWorktreeDiff", "repoInProjectDock"]) expect(body(name)).toContain("await projectAtRepo(repo)");
    const track = readFileSync(fileURLToPath(new URL("./player/PaneTrack.svelte", import.meta.url)), "utf8");
    expect(track).toContain("repoInProjectDock(repo)");
    expect(track).toContain("disabled={!diffGate.on}");
  });
});
