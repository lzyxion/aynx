// 앨범 권한의 화면 거울. 최종 넓힘·위험 판정과 rev 검사는 서버가 맡는다.
import type { AlbumAccept, AlbumLimits, AlbumMemberInput } from "./album-config";
import type { AlbumMode, RunDetail, VerifyConfigView } from "./model/types";
import { VERIFY_COMMAND_MAX, VERIFY_TIMEOUT_DEFAULT, VERIFY_TIMEOUT_MAX } from "./model/integration";

export type AlbumConfigView = NonNullable<RunDetail["album"]>;
export interface AlbumPermissions {
  members: AlbumMemberInput[];
  accept: AlbumAccept;
  verifyAuto: boolean;
  planTools: boolean;
  wakeMax: number;
  autoMerge?: boolean;
  /** 프로듀서 모드 칩만 싣는다 — 권한 편집 화면은 이 칸을 건드리지 않는다(없음 = 그대로) */
  mode?: AlbumMode;
  /** 편집했을 때만 전송. 빈 배열은 모두 해제. */
  externalMcp?: string[];
}

/** 서버 album_start::external_mcp_names와 같은 개수 제한. */
export const WORKER_MCP_MAX = 16;

/** 선택을 되돌리면 칸을 생략한다. 설정에서 사라진 이름도 사람이 직접 빼기 전까지 보존한다. */
export function workerMcpEdit(original: readonly string[], selected: readonly string[]): string[] | undefined {
  const next = [...new Set(selected)].sort();
  return next.length === original.length && original.every((name) => next.includes(name)) ? undefined : next;
}

/** 허용한 칸만 새 객체로 뽑는다. 서버 메타데이터는 보내지 않고 한도와 검증은 따로 받는다. */
export function albumPermissions(source: AlbumPermissions): AlbumPermissions {
  return {
    members: source.members.map(({ artist, grade }) => ({ artist, grade })),
    accept: { require: source.accept.require.map(({ role, passes }) => ({ role, passes })), maxRework: source.accept.maxRework },
    verifyAuto: source.verifyAuto, planTools: source.planTools, wakeMax: source.wakeMax, autoMerge: !!source.autoMerge,
  };
}

const rank = { read: 0, edit: 1, full: 2 };
const modeRank: Record<AlbumMode, number> = { ask: 0, edits: 1, auto: 2 };
/** Rust album::widens와 같은 표(허용 명령은 화면이 보내지 않으니 비교하지 않는다). 모드 칸 없음 = 옛 Run 의 edits · 다음 칸 없음 = 그대로 */
export function albumWidens(old: AlbumPermissions, next: AlbumPermissions): boolean {
  const oldMode = old.mode ?? "edits";
  if (next.mode !== undefined && modeRank[next.mode] > modeRank[oldMode]) return true;
  if (next.externalMcp?.some((n) => !(old.externalMcp ?? []).includes(n))) return true;
  return next.members.some((n) => {
    const o = old.members.find((m) => m.artist === n.artist);
    return o ? rank[n.grade] > rank[o.grade] : n.grade !== "read";
  }) || (!old.verifyAuto && next.verifyAuto) || (!old.planTools && next.planTools) || (!old.autoMerge && !!next.autoMerge)
    || next.wakeMax > old.wakeMax || next.accept.maxRework > old.accept.maxRework
    || old.accept.require.some((o) => !next.accept.require.some((n) => n.role === o.role && n.passes >= o.passes));
}

/** 이미 확인한 위험을 유지하는 좁힘에는 재확인을 요구하지 않는다. */
export function albumPermissionRisk(old: AlbumConfigView, next: AlbumPermissions): boolean {
  const risky = next.verifyAuto || next.planTools || !!next.autoMerge || next.members.some((m) => m.grade === "full");
  return risky && (old.riskConfirmedAt == null || (!old.verifyAuto && next.verifyAuto) || (!old.planTools && next.planTools) || (!old.autoMerge && !!next.autoMerge)
    || next.members.some((n) => n.grade === "full" && old.members.find((o) => o.artist === n.artist)?.grade !== "full"));
}

/** [앨범 권한] 의 검증 칸 — 해시 · 자동 실행은 싣지 않는다(해시는 서버가 짓고 자동 실행은 `verifyAuto`). 명령이 비면 검증 없음 */
export interface VerifyNext {
  command: string;
  timeoutMinutes: number;
  keepDirs: string[];
  cacheKeyFiles: string[];
  extraEnvNames: string[];
}

/** 지금 검증 설정 → 편집 칸. 화면에 없는 보존 폴더 · 캐시 키 · 환경 이름은 그대로 되싣는다 */
export function verifyNext(v: VerifyConfigView | null | undefined): VerifyNext {
  return { command: v?.command ?? "", timeoutMinutes: v?.timeoutMinutes ?? VERIFY_TIMEOUT_DEFAULT,
    keepDirs: [...(v?.keepDirs ?? [])], cacheKeyFiles: [...(v?.cacheKeyFiles ?? [])], extraEnvNames: [...(v?.extraEnvNames ?? [])] };
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** 서버 `same_verify` 거울 — 앞뒤 빈칸은 서버가 걷는다. 명령이 없으면 시한 · 목록은 보지 않는다 */
export function verifyChanged(old: VerifyConfigView | null | undefined, next: VerifyNext): boolean {
  const cmd = next.command.trim();
  if (!old?.command) return cmd !== "";
  return cmd !== old.command || next.timeoutMinutes !== old.timeoutMinutes || !sameList(next.keepDirs, old.keepDirs ?? [])
    || !sameList(next.cacheKeyFiles, old.cacheKeyFiles ?? []) || !sameList(next.extraEnvNames, old.extraEnvNames ?? []);
}

/** 서버 `album::verify_widens` 거울 — 넣기 · 바꾸기 · 시한 늘림 · 보존 폴더 · 환경 이름 더하기 · 캐시 키 빼기가 넓힘, 지우기는 좁힘 */
export function verifyWidens(old: VerifyConfigView | null | undefined, next: VerifyNext): boolean {
  const cmd = next.command.trim();
  if (cmd === "") return false;
  if (!old?.command) return true;
  const has = (list: string[], x: string) => list.some((y) => y.toLowerCase() === x.toLowerCase());
  return cmd !== old.command || next.timeoutMinutes > old.timeoutMinutes
    || next.keepDirs.some((k) => !has(old.keepDirs ?? [], k)) || next.extraEnvNames.some((k) => !has(old.extraEnvNames ?? [], k))
    || (old.cacheKeyFiles ?? []).some((k) => !has(next.cacheKeyFiles, k));
}

/** 서버 `validate_input` 의 모양 검사 거울(한 줄 · 글자 수 · 시한 범위) */
export function verifyNextValid(v: VerifyNext): boolean {
  const cmd = v.command.trim();
  return !/[\r\n\0]/.test(cmd) && [...cmd].length <= VERIFY_COMMAND_MAX
    && (cmd === "" || (Number.isInteger(v.timeoutMinutes) && v.timeoutMinutes >= 1 && v.timeoutMinutes <= VERIFY_TIMEOUT_MAX));
}

/** `verify` 는 검증 칸을 바꿨을 때만 넘긴다(칸 없음 = 서버의 지금 값 그대로 · 첫 검증 뒤 잠긴 칸은 보내지 않는다). */
export function albumChangeBody(runId: string, old: AlbumConfigView, next: AlbumPermissions, widen: boolean, riskConfirmed: boolean, verify?: VerifyNext, limits?: AlbumLimits) {
  // 자동 병합은 켰을 때만 싣는다(판 26 세션 서버가 모르는 칸을 거절하지 않게 · 칸 없음 = 꺼짐).
  const { autoMerge, ...rest } = albumPermissions(next);
  const extra = { ...(limits ? { limits } : {}), ...(next.mode !== undefined ? { mode: next.mode } : {}), ...(next.externalMcp !== undefined ? { externalMcp: [...next.externalMcp] } : {}),
    ...(verify ? { verify: { command: verify.command.trim(), timeoutMinutes: verify.timeoutMinutes, keepDirs: [...verify.keepDirs], cacheKeyFiles: [...verify.cacheKeyFiles], extraEnvNames: [...verify.extraEnvNames] } } : {}) };
  return { runId, expectRev: old.rev, next: { ...rest, ...(autoMerge ? { autoMerge: true } : {}), ...extra }, ...(widen ? { riskConfirmed } : {}) };
}

export const ALBUM_PERMISSION_FAILURES = ["album-changed", "deadline-passed", "server-outdated", "widens", "risk-not-confirmed", "bad-args", "unknown-role", "no-verify-command", "verify-locked", "verify-unsupported", "run-stopped", "run-orphaned", "not-found"] as const;
export function albumPermissionFailureKey(error: unknown) {
  const word = ALBUM_PERMISSION_FAILURES.find((w) => String(error).includes(`[${w}]`));
  return `orch.perm.failure.${word ?? "unknown"}` as const;
}

export function albumPermissionsValid(d: AlbumPermissions): boolean {
  return (d.externalMcp?.length ?? 0) <= WORKER_MCP_MAX
    && d.members.length <= 8 && new Set(d.members.map((m) => m.artist)).size === d.members.length
    && Number.isInteger(d.accept.maxRework) && d.accept.maxRework >= 0 && d.accept.maxRework <= 10
    && d.accept.require.every((r) => d.members.some((m) => m.artist === r.role) && Number.isInteger(r.passes) && r.passes >= 1 && r.passes <= 3)
    && Number.isInteger(d.wakeMax) && d.wakeMax >= 0 && d.wakeMax <= 200;
}
