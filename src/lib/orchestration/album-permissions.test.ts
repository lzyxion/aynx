import { describe, expect, it, vi } from "vitest";
import { invoke } from "$lib/ipc";
import { workerMcpChoices } from "./api";
import { orch as ko } from "$lib/i18n/ko/orch";
import { orch as en } from "$lib/i18n/en/orch";
import { albumChangeBody, albumPermissionFailureKey, albumPermissionRisk, albumPermissions, albumPermissionsValid, albumWidens, ALBUM_PERMISSION_FAILURES, verifyChanged, verifyNext, verifyNextValid, verifyWidens, workerMcpEdit, type AlbumConfigView, type VerifyNext } from "./album-permissions";
import type { VerifyConfigView } from "./model/types";

const base = (): AlbumConfigView => ({
  rev: 7, changedAt: 999, riskConfirmedAt: 100,
  members: [{ artist: "a-write", name: "구현", joinedRev: 1, grade: "edit" }, { artist: "a-judge", name: "검토", joinedRev: 2, grade: "read" }],
  accept: { require: [{ role: "a-judge", passes: 2 }], maxRework: 3 }, verifyAuto: false, planTools: false, wakeMax: 30,
});

describe("권한 패널 ↔ 서버 구성", () => {
  it("다섯 칸만 복사하고 서버 메타데이터·고정 칸 · 걷은 허용 명령 칸을 몸에서 뺀다", () => {
    const server = { ...base(), name: "스웜", limits: { turnMinutes: 10 }, verify: { command: "npm test" } };
    // 서버 구성에 허용 명령이 남아 있어도(옛 Run) 화면은 싣지 않는다 — 보내지 않으면 서버가 비운다(좁힘)
    (server.members[0] as Record<string, unknown>).allowedCommands = ["cargo test"];
    const draft = albumPermissions(server);
    const body = albumChangeBody("run-1", server, draft, false, true);
    expect(body).toEqual({ runId: "run-1", expectRev: 7, next: {
      members: [{ artist: "a-write", grade: "edit" }, { artist: "a-judge", grade: "read" }],
      accept: { require: [{ role: "a-judge", passes: 2 }], maxRework: 3 }, verifyAuto: false, planTools: false, wakeMax: 30,
    } });
    for (const forbidden of ["rev", "changedAt", "riskConfirmedAt", "name", "joinedRev", "limits", "verify", "allowedCommands"]) expect(JSON.stringify(body.next)).not.toContain(`"${forbidden}"`);
    draft.members[0].grade = "full"; draft.accept.require[0].passes = 1;
    expect(server.members[0].grade).toBe("edit"); expect(server.accept.require[0].passes).toBe(2);
    expect(albumChangeBody("run-1", server, draft, true, true).riskConfirmed).toBe(true);
  });

  // S2 tests_album.rs::album_widen_table와 노트 2-3의 모든 행·개별 변경을 같은 기대값으로 고정한다.
  const cases: [string, boolean, (a: AlbumConfigView) => void][] = [
    ["등급 올림", true, a => { a.members[0].grade = "full"; }],
    ["작업형 편집 들이기", true, a => { a.members.push({ artist: "new", name: "새 작업", joinedRev: 8, grade: "edit" }); }],
    ["자동 검증", true, a => { a.verifyAuto = true; }],
    ["작업안 도구", true, a => { a.planTools = true; }],
    ["깨움 올림", true, a => { a.wakeMax++; }],
    ["필수 판정 빼기", true, a => { a.accept.require = []; }],
    ["pass 내림", true, a => { a.accept.require[0].passes = 1; }],
    ["되돌림 올림", true, a => { a.accept.maxRework++; }],
    ["등급 내림", false, a => { a.members[0].grade = "read"; }],
    ["멤버 빼기", false, a => { a.members.shift(); }],
    ["깨움 내림", false, a => { a.wakeMax--; }],
    ["수락 강화", false, a => { a.accept.require[0].passes = 3; }],
    ["되돌림 내림", false, a => { a.accept.maxRework--; }],
    ["판정형 들이기", false, a => { a.members.push({ artist: "judge2", name: "새 검토", joinedRev: 8, grade: "read" }); }],
    ["작업형 읽기 들이기", false, a => { a.members.push({ artist: "write2", name: "읽기", joinedRev: 8, grade: "read" }); }],
    ["판 메타데이터", false, a => { a.rev++; a.changedAt++; }],
  ];
  it.each(cases)("넓힘 거울: %s → %s", (_, want, change) => {
    const old = base(); const next = base(); change(next);
    expect(albumWidens(old, next)).toBe(want);
  });
  it("자동 검증·작업안 끔은 좁힘", () => {
    const old = base(); old.verifyAuto = old.planTools = true;
    expect(albumWidens(old, { ...old, verifyAuto: false })).toBe(false);
    expect(albumWidens(old, { ...old, planTools: false })).toBe(false);
  });
  it("새 위험 세 종류만 다시 확인하고 기존 확인을 유지한 좁힘은 통과한다", () => {
    const old = base();
    for (const change of [(a: AlbumConfigView) => { a.members[0].grade = "full"; }, (a: AlbumConfigView) => { a.verifyAuto = true; }, (a: AlbumConfigView) => { a.planTools = true; }]) {
      const next = base(); change(next); expect(albumPermissionRisk(old, next)).toBe(true);
      expect(albumPermissionRisk(next, { ...next, wakeMax: 0 })).toBe(false);
      next.riskConfirmedAt = null; expect(albumPermissionRisk(next, next)).toBe(true);
    }
    expect(albumPermissionRisk(old, { ...old, wakeMax: 40 })).toBe(false);
  });
  it("권한은 전원 읽기로 좁힐 수 있고 숫자 오류를 막는다", () => {
    const next = albumPermissions(base()); next.members[0].grade = "read";
    expect(albumPermissionsValid(next)).toBe(true);
    expect(albumPermissionsValid({ ...next, members: [], accept: { require: [], maxRework: 3 } })).toBe(true);
    next.wakeMax = 201; expect(albumPermissionsValid(next)).toBe(false);
    next.wakeMax = 0; next.accept.maxRework = 11; expect(albumPermissionsValid(next)).toBe(false);
  });
  it("알려진 오류 낱말과 알 수 없는 오류를 ko·en 문구로 바꾼다", () => {
    for (const word of [...ALBUM_PERMISSION_FAILURES, "unknown"]) {
      const key = albumPermissionFailureKey(new Error(`[${word}] 서버 내부 상세`));
      expect(key).toBe(`orch.perm.failure.${word}`);
      const name = key.slice(5) as keyof typeof ko;
      expect(ko[name]).toBeTruthy(); expect(en[name]).toBeTruthy();
      expect(ko[name]).not.toContain("서버 내부 상세");
    }
  });
});

describe("모드 · 외부 MCP 넓힘(서버 album::widens 와 같은 표)", () => {
  it("모드는 ask < edits < auto · 칸 없는 옛 Run 은 edits · 다음 칸 없음은 그대로", () => {
    const old = { ...albumPermissions(base()), mode: "edits" as const };
    expect(albumWidens(old, { ...old, mode: "auto" })).toBe(true);
    expect(albumWidens(old, { ...old, mode: "ask" })).toBe(false);
    expect(albumWidens({ ...old, mode: undefined }, { ...old, mode: "auto" })).toBe(true);
    expect(albumWidens({ ...old, mode: undefined }, { ...old, mode: "edits" })).toBe(false);
    expect(albumWidens({ ...old, mode: "auto" }, { ...albumPermissions(base()) })).toBe(false);
  });
  it("외부 MCP 는 새 이름이 늘면 넓힘 · 빼기는 좁힘", () => {
    const old = { ...albumPermissions(base()), externalMcp: ["github"] };
    expect(albumWidens(old, { ...old, externalMcp: ["github", "linear"] })).toBe(true);
    expect(albumWidens(old, { ...old, externalMcp: [] })).toBe(false);
    expect(albumWidens({ ...old, externalMcp: undefined }, { ...old, externalMcp: ["x"] })).toBe(true);
  });
  it("모드를 고른 몸에만 mode 칸을 싣는다(권한 화면의 몸은 그대로)", () => {
    const old = base();
    expect(albumChangeBody("r", old, { ...albumPermissions(old), mode: "ask" }, false, false).next).toMatchObject({ mode: "ask" });
    expect("mode" in albumChangeBody("r", old, albumPermissions(old), false, false).next).toBe(false);
    expect("externalMcp" in albumChangeBody("r", old, albumPermissions(old), false, false).next).toBe(false);
  });
});

describe("스웜별 외부 MCP 선택", () => {
  it("해당 Run의 이름 목록만 요청하고 옛 서버의 응답은 빈 목록과 구분한다", async () => {
    const call = vi.mocked(invoke);
    call.mockResolvedValueOnce({ mcpChoices: ["docs"] }).mockResolvedValueOnce({ runId: "r" });
    expect(await workerMcpChoices("r")).toEqual(["docs"]);
    expect(call).toHaveBeenCalledWith("orchestration_run", { runId: "r", mcpChoicesOnly: true });
    await expect(workerMcpChoices("r")).rejects.toThrow();
  });
  it("이름 순서가 바뀌거나 선택을 복원하면 전송하지 않고 모두 해제하면 빈 배열을 보낸다", () => {
    const old = { ...base(), externalMcp: ["docs", "missing"] };
    const edit = (names: string[]) => ({ ...albumPermissions(old), externalMcp: workerMcpEdit(old.externalMcp, names) });
    const body = (n: string[]) => albumChangeBody("r", old, edit(n), albumWidens(old, edit(n)), false);
    expect(body(["missing", "docs"]).next).not.toHaveProperty("externalMcp");
    expect(body([])).toMatchObject({ expectRev: 7, next: { externalMcp: [] } });
    expect(body([])).not.toHaveProperty("riskConfirmed");
    expect(body(["missing", "db", "db"])).toMatchObject({ next: { externalMcp: ["db", "missing"] }, riskConfirmed: false });
    expect(old.externalMcp).toEqual(["docs", "missing"]);
    const names = Array.from({ length: 16 }, (_, i) => `s${i}`);
    expect(albumPermissionsValid(edit(names))).toBe(true);
    expect(albumPermissionsValid(edit([...names, "extra"]))).toBe(false);
  });
});

describe("검증 칸(첫 검증 전까지 · 서버 album::verify_widens 와 같은 표)", () => {
  const cfg = (over: Partial<VerifyConfigView> = {}): VerifyConfigView => ({ command: "npm test", commandSha: "s", timeoutMinutes: 10, autoRun: false,
    keepDirs: ["node_modules"], cacheKeyFiles: ["package-lock.json"], extraEnvNames: ["NODE_ENV"], ...over });
  it("지금 값을 편집 칸으로 · 없으면 빈 명령과 기본 시한", () => {
    expect(verifyNext(null)).toEqual({ command: "", timeoutMinutes: 10, keepDirs: [], cacheKeyFiles: [], extraEnvNames: [] });
    expect(verifyNext(cfg())).toEqual({ command: "npm test", timeoutMinutes: 10, keepDirs: ["node_modules"], cacheKeyFiles: ["package-lock.json"], extraEnvNames: ["NODE_ENV"] });
    expect(verifyChanged(cfg(), verifyNext(cfg()))).toBe(false);
    expect(verifyChanged(null, verifyNext(null))).toBe(false);
    expect(verifyChanged(cfg(), { ...verifyNext(cfg()), command: "  npm test " })).toBe(false);
  });
  const rows: [string, VerifyConfigView | null, (v: VerifyNext) => void, boolean, boolean][] = [
    ["넣기", null, (v) => { v.command = "cargo test"; }, true, true],
    ["명령 바꾸기", cfg(), (v) => { v.command = "npm ci"; }, true, true],
    ["시한 늘림", cfg(), (v) => { v.timeoutMinutes = 11; }, true, true],
    ["시한 줄임", cfg(), (v) => { v.timeoutMinutes = 9; }, true, false],
    ["보존 폴더 더함", cfg(), (v) => { v.keepDirs.push("target"); }, true, true],
    ["보존 폴더 뺌", cfg(), (v) => { v.keepDirs = []; }, true, false],
    ["캐시 키 뺌", cfg(), (v) => { v.cacheKeyFiles = []; }, true, true],
    ["캐시 키 더함", cfg(), (v) => { v.cacheKeyFiles.push("Cargo.lock"); }, true, false],
    ["환경 이름 더함", cfg(), (v) => { v.extraEnvNames.push("CI_TOKEN"); }, true, true],
    ["지우기", cfg(), (v) => { v.command = ""; }, true, false],
  ];
  it.each(rows)("%s → 바뀜 %s · 넓힘 %s", (_, old, edit, changed, widens) => {
    const next = verifyNext(old); edit(next);
    expect(verifyChanged(old, next)).toBe(changed);
    expect(verifyWidens(old, next)).toBe(widens);
  });
  it("바꾼 검증만 몸에 싣고 해시 · 자동 실행은 싣지 않는다", () => {
    const old = base();
    const body = albumChangeBody("r", old, albumPermissions(old), true, true, { ...verifyNext(cfg()), command: " cargo test " });
    expect(body.next.verify).toEqual({ command: "cargo test", timeoutMinutes: 10, keepDirs: ["node_modules"], cacheKeyFiles: ["package-lock.json"], extraEnvNames: ["NODE_ENV"] });
    expect(JSON.stringify(body.next)).not.toMatch(/commandSha|autoRun/);
    expect("verify" in albumChangeBody("r", old, albumPermissions(old), false, false).next).toBe(false);
  });
  it("한 줄 · 1000자 · 시한 1~60 분만", () => {
    const ok = verifyNext(cfg());
    expect(verifyNextValid(ok)).toBe(true);
    expect(verifyNextValid({ ...ok, command: "a\nb" })).toBe(false);
    expect(verifyNextValid({ ...ok, command: "x".repeat(1001) })).toBe(false);
    expect(verifyNextValid({ ...ok, timeoutMinutes: 0 })).toBe(false);
    expect(verifyNextValid({ ...ok, timeoutMinutes: 61 })).toBe(false);
    expect(verifyNextValid({ ...ok, timeoutMinutes: null as unknown as number })).toBe(false);
    expect(verifyNextValid({ ...ok, command: "", timeoutMinutes: 0 })).toBe(true);
  });
  it("잠김 · 지원 안 함 오류는 ko · en 문구가 있다 · 낱말 겹침 없음", () => {
    expect(albumPermissionFailureKey(new Error("[verify-locked] x"))).toBe("orch.perm.failure.verify-locked");
    expect(`${ko["perm.verify"]} ${ko["perm.noVerify"]}`).not.toMatch(/검증.*검증/);
    expect(`${en["perm.verify"]} ${en["perm.noVerify"]}`).not.toMatch(/verification.*verification/i);
  });
});
