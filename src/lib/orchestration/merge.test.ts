import { describe, expect, it } from "vitest";
import { mergeControl } from "./player/swarm-controls";
import type { RunDetail } from "./model/types";
import { orch as ko } from "$lib/i18n/ko/orch";
import { orch as en } from "$lib/i18n/en/orch";
import {
  MERGE_WHY_KEY, acceptedForMerge, mergeCheckRows, mergeCleanupCounts, mergeRow, mergedEnd, mergeTimelineWhat, mergeTracks, mergeWhyText, partialMergeText, shortCommit, type MergePreview,
} from "./model/merge";
import { albumChangeBody, albumPermissionRisk, albumPermissions, albumWidens, type AlbumConfigView } from "./album-permissions";

// 시험은 키와 변수를 그대로 돌려받아 문구가 아니라 판정을 본다.
const tr = (k: string, v?: Record<string, string | number>) => (v ? `${k}|${Object.values(v).join("|")}` : k);

const H1 = "1".repeat(40);
const H2 = "2".repeat(40);
const integration = (over = {}) => ({ workRef: "refs/x", exportBranch: "orch-1-int", baseCommit: "0".repeat(40), baseBranch: "main", expectedHead: H1, exportedHead: H1, ...over });

describe("진행 칸 머리의 병합 단추", () => {
  const run = (state: RunDetail["state"], over = {}) => ({
    state, tasks: [{ id: "a", state: "accepted" }, { id: "b", state: "running" }], integration: integration(), ...over,
  }) as RunDetail;

  it("진행 중에는 수락 수만 표시하고 읽기 전용이면 조작을 숨긴다", () => {
    for (const state of ["running", "paused", "stopping"] as const) {
      expect(mergeControl(run(state), tr)).toMatchObject({ label: "orch.bar.progress|1|2", enabled: false });
    }
    expect(mergeControl(run("orphaned"), tr)).toBeNull();
  });
  it("공유 폴더로 자동 병합이 멈춰도 사람이 직접 병합할 수 있다", () => {
    const merge = { stopped: { reason: "shared-worktree", at: 1 } };
    expect(mergeControl(run("done", { merge }), tr)).toMatchObject({
      enabled: true, state: "waiting", hint: expect.stringContaining("orch.merge.why.shared-worktree"),
    });
    expect(mergeControl(run("done", { integration: integration({ exportedHead: H2 }) }), tr)?.enabled).toBe(false);
  });
  it("중단 후에는 수락해 통합한 작업이 있어야 하며 이미 병합한 결과는 다시 병합하지 않는다", () => {
    const accepted = [{ taskId: "a", integrationCommit: H1 }];
    expect(mergeControl(run("stopped"), tr)?.enabled).toBe(false);
    expect(mergeControl(run("stopped", { accepted, integration: integration({ exportedHead: null }) }), tr)?.enabled).toBe(true);
    expect(mergeControl(run("stopped", { accepted, mergedOutside: true }), tr)).toMatchObject({ enabled: false, state: "merged" });
  });
});

describe("스웜 줄", () => {
  it("내보내기 전이거나 통합이 없으면 줄이 없다", () => {
    expect(mergeRow({}).kind).toBe("hidden");
    expect(mergeRow({ integration: integration({ exportedHead: null }) }).kind).toBe("hidden");
  });
  it("내보낸 머리면 [병합]이 켜진다", () => {
    expect(mergeRow({ integration: integration() })).toEqual({ kind: "ready", branch: "orch-1-int", canMerge: true, stale: false, stop: null });
  });
  it("뒤처졌거나 대상 브랜치가 없으면 [병합]을 막는다", () => {
    expect(mergeRow({ integration: integration({ expectedHead: H2 }) })).toMatchObject({ kind: "stale", canMerge: false, stale: true });
    expect(mergeRow({ integration: integration({ baseBranch: null }) })).toMatchObject({ kind: "no-target", canMerge: false });
  });
  it("앱이 한 병합 — 사람 · 자동을 가르고 커밋을 보인다", () => {
    const merged = (by: "human" | "server") => ({ merged: { commit: H2, head: H1, target: "main", by, at: 1 } });
    expect(mergeRow({ integration: integration(), merge: merged("human") })).toEqual({ kind: "merged", target: "main", commit: H2, auto: false });
    expect(mergeRow({ integration: integration(), merge: merged("server") })).toEqual({ kind: "merged", target: "main", commit: H2, auto: true });
  });
  it("그 뒤 다시 내보낸 머리는 아직 병합되지 않았다", () => {
    const merge = { merged: { commit: H2, head: "3".repeat(40), target: "main", by: "human" as const, at: 1 } };
    expect(mergeRow({ integration: integration(), merge }).kind).toBe("ready");
  });
  it("터미널에서 직접 병합했으면 커밋 칩 없이 같은 결과", () => {
    expect(mergeRow({ integration: integration(), mergedOutside: true })).toEqual({ kind: "merged", target: "main", commit: null, auto: false });
  });
  it("자동 병합이 멈췄으면 대기 + 까닭 — 내보내지 못했으면 [병합]은 꺼진다", () => {
    const merge = { stopped: { reason: "dirty", detail: "2", at: 1 } };
    expect(mergeRow({ integration: integration(), merge })).toMatchObject({ kind: "waiting", canMerge: true, stop: merge.stopped });
    expect(mergeRow({ integration: integration({ exportedHead: null }), merge: { stopped: { reason: "export-failed", at: 1 } } })).toMatchObject({ kind: "waiting", canMerge: false });
  });
});

const preview = (over: Partial<MergePreview> = {}): MergePreview => ({
  runId: "r", branch: "orch-1-int", target: "main", head: H1, state: "ready", checked: true, mergeBase: H2, commits: 3, files: 6, additions: 214, deletions: 1,
  dirty: { count: 0, paths: [] }, inProgress: false, current: "main", onTarget: true, conflicts: { count: 0, paths: [] }, ...over,
});

describe("확인 창 검사 줄", () => {
  it("병합할 수 있으면 세 줄 모두 ✓", () => {
    expect(mergeCheckRows(preview(), tr).map((r) => [r.id, r.ok])).toEqual([["clean", true], ["branch", true], ["conflict", true]]);
  });
  it("막히면 그 줄이 ✕ + 까닭 + 해결 방법", () => {
    const rows = mergeCheckRows(preview({
      state: "blocked", dirty: { count: 2, paths: ["README.md", "utils/__init__.py"] }, onTarget: false, current: "feat-login", conflicts: { count: 1, paths: ["utils/chunk.py"] },
    }), tr);
    expect(rows.every((r) => !r.ok)).toBe(true);
    expect(rows[0].text).toBe("orch.merge.check.clean.bad|2");
    expect(rows[0].fix).toBe("orch.merge.check.clean.fix|README.md, utils/__init__.py");
    expect(rows[1].text).toBe("orch.merge.check.branch|feat-login");
    expect(rows[1].fix).toBe("orch.merge.check.branch.fix|main");
    expect(rows[2].fix).toBe("orch.merge.check.conflict.fix|utils/chunk.py|main");
  });
  it("경로가 잘렸으면 줄임표", () => {
    expect(mergeCheckRows(preview({ dirty: { count: 25, paths: ["a"] } }), tr)[0].fix).toContain("a …");
  });
  it("분리 HEAD · 진행 중인 병합", () => {
    const rows = mergeCheckRows(preview({ onTarget: false, current: null, inProgress: true }), tr);
    expect(rows.map((r) => r.id)).toEqual(["clean", "progress", "branch", "conflict"]);
    expect(rows[2].text).toBe("orch.merge.check.branch.detached");
  });
  it("세 줄을 판정하지 못했으면 까닭 한 줄만", () => {
    expect(mergeCheckRows(preview({ state: "blocked", checked: false, reason: "stale" }), tr)).toEqual([{ id: "blocked", ok: false, text: "orch.merge.why.stale|" }]);
  });
  it("AI 설정 파일은 막지 않는 경고 줄 하나 — 경로를 그대로 싣는다", () => {
    const rows = mergeCheckRows(preview({ agentConfigFiles: [".claude/settings.json", "AGENTS.md"] }), tr);
    expect(rows.map((r) => r.id)).toEqual(["clean", "branch", "conflict", "agent-config"]);
    expect(rows[3]).toEqual({ id: "agent-config", ok: true, warn: true, text: "orch.merge.check.agentConfig|2", fix: ".claude/settings.json, AGENTS.md" });
    expect(mergeCheckRows(preview({ agentConfigFiles: [] }), tr).some((r) => r.id === "agent-config")).toBe(false);
    expect(mergeCheckRows(preview(), tr).some((r) => r.id === "agent-config")).toBe(false);
    expect(mergeWhyText("agent-config", "2", tr)).toBe("orch.merge.why.agent-config|2");
  });
  it("충돌 검사를 돌리지 않았으면 '충돌 없음' 을 말하지 않는다", () => {
    const rows = mergeCheckRows(preview({ state: "blocked", reason: "git-unsupported", detail: "merge-driver" }), tr);
    expect(rows.map((r) => r.id)).toEqual(["blocked", "clean", "branch"]);
  });
});

describe("까닭 문구", () => {
  it("공유 워크트리는 자동 병합만 멈추고 직접 병합은 열어 둔다", () => {
    const stopped = { reason: "shared-worktree", at: 1 };
    expect(mergeRow({ integration: integration(), merge: { stopped } })).toMatchObject({ kind: "waiting", canMerge: true, stop: stopped });
    expect(mergeWhyText(stopped.reason, null, tr)).toBe("orch.merge.why.shared-worktree|");
  });
  it("낱말 표의 키가 두 언어에 다 있다", () => {
    for (const key of Object.values(MERGE_WHY_KEY)) {
      const k = key.replace(/^orch\./, "") as keyof typeof ko;
      expect(ko[k], key).toBeTruthy();
      expect(en[k as keyof typeof en], key).toBeTruthy();
    }
    expect(ko["merge.why.detached"]).toBeTruthy();
  });
  it("모르는 낱말은 그대로 · 분리 HEAD 는 따로", () => {
    expect(mergeWhyText("new-word", null, tr)).toBe("new-word");
    expect(mergeWhyText("wrong-branch", null, tr)).toBe("orch.merge.why.detached");
    expect(mergeWhyText("dirty", "2", tr)).toBe("orch.merge.why.dirty|2");
  });
});

describe("작업 줄 · 타임라인", () => {
  const task = (id: string, title: string) => ({ id, title }) as never;
  const art = (over = {}) => ({ taskId: "t", jobId: "j", integrationCommit: H1, ...over }) as never;
  it("수락 · 검증 · 검토를 잇고 거둔 수락은 뺀다", () => {
    const run = { tasks: [task("t", "chunk"), task("u", "gone")], jobs: [{ jobId: "j", verify: { outcome: "pass" } }] as never, accepted: [art({ judgments: ["r"] }), art({ taskId: "u", revokedAt: 1 })] };
    expect(mergeTracks(run, tr)).toEqual([{ id: "t", title: "chunk", status: "orch.merge.track.accepted · orch.merge.track.verified · orch.merge.track.reviewed" }]);
  });
  it("덮어쓰기 · 면제를 사실대로", () => {
    const run = { tasks: [task("t", "x")], jobs: [{ jobId: "j", override: { failedJobId: "f" }, verify: null }] as never, accepted: [art({ waived: [{ rule: "judgment" }] })] };
    expect(mergeTracks(run, tr)[0].status).toBe("orch.merge.track.accepted · orch.merge.track.overridden · orch.merge.track.waived");
  });
  it("병합 줄만 문장을 짓는다", () => {
    expect(mergeTimelineWhat({ action: "integration_merged", target: "main" }, tr)).toBe("orch.merge.timeline.to|main");
    expect(mergeTimelineWhat({ action: "integration_auto_merged", target: "main" }, tr)).toBe("orch.action.integration_auto_merged");
    expect(mergeTimelineWhat({ action: "run_done" }, tr)).toBeNull();
    expect(shortCommit(H1)).toHaveLength(7);
  });
});

describe("자동 병합 칸", () => {
  const base = (over: Partial<AlbumConfigView> = {}): AlbumConfigView => ({
    rev: 7, changedAt: 1, riskConfirmedAt: null, members: [], accept: { require: [], maxRework: 3 }, verifyAuto: false, planTools: false, wakeMax: 30, ...over,
  });
  it("스웜 권한 — 켬은 넓힘 · 위험 확인, 끔은 좁힘", () => {
    const off = base();
    const on = base({ autoMerge: true, riskConfirmedAt: 1 });
    expect(albumWidens(off, { ...albumPermissions(off), autoMerge: true })).toBe(true);
    expect(albumWidens(on, { ...albumPermissions(on), autoMerge: false })).toBe(false);
    expect(albumPermissionRisk(off, { ...albumPermissions(off), autoMerge: true })).toBe(true);
    expect(albumPermissionRisk(on, albumPermissions(on))).toBe(false);
  });
  it("스웜 권한 몸 — 끄면 칸을 뺀다(서버는 칸 없음 = 꺼짐)", () => {
    const on = base({ autoMerge: true, riskConfirmedAt: 1 });
    expect(albumChangeBody("r", on, albumPermissions(on), false, false).next).toMatchObject({ autoMerge: true });
    expect("autoMerge" in albumChangeBody("r", on, { ...albumPermissions(on), autoMerge: false }, false, false).next).toBe(false);
  });
});

describe("병합 확인 창의 정리 줄", () => {
  it("통합된 작업 폴더 · 그 작업 브랜치 수 — 잠겨 고를 수 없는 것도 센다(못 지우면 답의 kept)", () => {
    const row = (integrated: boolean, eligible: boolean, branch: string | null, exists = true) =>
      ({ path: "p", attemptId: "a", taskId: "t", taskTitle: "t", taskState: "accepted", exists, inUse: !eligible, integrated, eligible, defaultChecked: integrated && eligible, branch }) as const;
    expect(mergeCleanupCounts({ worktrees: [row(true, true, "a"), row(true, false, "b"), row(false, true, "c"), row(true, true, null), row(true, true, "d", false)] })).toEqual({ wt: 3, br: 2 });
    expect(mergeCleanupCounts({ worktrees: [{ ...row(true, true, "kept"), branchDeletes: false }] })).toEqual({ wt: 1, br: 0 });
    expect(mergeCleanupCounts({ worktrees: [] })).toEqual({ wt: 0, br: 0 });
  });
});

describe("중단된 스웜의 병합", () => {
  const tasks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}` })) as never;
  const ok = (taskId: string, over = {}) => ({ taskId, integrationCommit: H1, ...over }) as never;
  it("수락돼 통합된 작업만 센다 — 거둔 수락 · 통합 전 수락은 빠진다 · 통합이 없으면 0", () => {
    const run = { tasks: tasks(4), integration: integration({ exportedHead: null }), accepted: [ok("t1"), ok("t2", { revokedAt: 1 }), ok("t3", { integrationCommit: null }), ok("t4")] };
    expect(acceptedForMerge(run)).toEqual({ n: 2, left: [2, 3] });
    expect(acceptedForMerge({ ...run, integration: null as never })).toEqual({ n: 0, left: [1, 2, 3, 4] });
    expect(acceptedForMerge({ tasks: tasks(2), integration: integration(), accepted: [ok("t1"), ok("t1")] })).toEqual({ n: 1, left: [2] });
  });
  it("첫 줄 — 빠진 것이 없으면 첫 문장만 · 셋까지 번호 · 넘으면 '외 n개' · 조사는 마지막 번호의 받침", () => {
    expect(partialMergeText({ n: 3, left: [] }, tr)).toBe("orch.merge.partial|3");
    expect(partialMergeText({ n: 1, left: [3] }, tr)).toBe("orch.merge.partial.left.eul|1|orch.merge.partial.track|3");
    expect(partialMergeText({ n: 1, left: [2, 4] }, tr)).toBe("orch.merge.partial.left.reul|1|orch.merge.partial.track|2, orch.merge.partial.track|4");
    expect(partialMergeText({ n: 1, left: [2, 3, 5, 6] }, tr)).toBe("orch.merge.partial.left.reul|1|orch.merge.partial.more|orch.merge.partial.track|2|3");
    const ko2 = (k: string, v?: Record<string, string | number>): string =>
      Object.entries(v ?? {}).reduce<string>((s, [a, b]) => s.replace(`{${a}}`, String(b)), ko[k.replace(/^orch\./, "") as keyof typeof ko]);
    expect(partialMergeText({ n: 2, left: [3] }, ko2)).toBe("수락된 작업 2개만 들어갑니다. 작업 3은 빠집니다.");
    expect(partialMergeText({ n: 2, left: [2] }, ko2)).toBe("수락된 작업 2개만 들어갑니다. 작업 2는 빠집니다.");
    expect(partialMergeText({ n: 1, left: [3, 4, 5, 6] }, ko2)).toBe("수락된 작업 1개만 들어갑니다. 작업 3 외 3개는 빠집니다.");
  });
  it("완료 · 중단된 스웜만 병합 뒤 머리에 '병합함'을 표시한다", () => {
    const merge = { merged: { commit: H2, head: H1, target: "main", by: "human" as const, at: 1 } };
    const at = (state: string, over = {}) => ({ state, integration: integration(), merge, ...over }) as never;
    expect(mergedEnd(at("stopped"))).toEqual({ kind: "merged", target: "main", commit: H2, auto: false });
    expect(mergedEnd(at("done"))).toEqual(mergedEnd(at("stopped")));
    expect(mergedEnd(at("orphaned", { previousState: "stopped" }))?.kind).toBe("merged");
    expect(mergedEnd(at("stopped", { merge: null }))).toBeNull();
    for (const live of ["running", "paused", "stopping"]) expect(mergedEnd(at(live))).toBeNull();
  });
  it("병합 창 점검 줄은 '작업 트리' 를 쓰지 않는다(화면 낱말은 작업 폴더 · 저장소)", () => {
    for (const k of ["merge.check.clean.ok", "merge.check.clean.bad", "merge.why.dirty"] as const) {
      expect(ko[k]).not.toContain("작업 트리");
      expect(en[k]).not.toContain("working tree");
    }
    expect(ko["merge.check.clean.ok"]).toBe("저장소에 커밋하지 않은 변경 없음");
  });
});
