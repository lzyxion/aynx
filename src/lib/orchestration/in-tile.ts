// 타일 안 앨범(진행 칸 · 승인 카드 · 프로듀서 모드 칩)의 순수 층. 값 import 는 채팅 타일 모드 낱말(`chat-tile-mode` — 그쪽도 값 import 없음) 하나.
// 승인 카드는 서버가 `pending` 으로 둔 요청만 그린다 — 결정은 사람 Tauri op 하나(`orchestration_worker_approval_decide`).

import type { Key } from "$lib/i18n/keys";
import type { AlbumMode, RunDetail, WorkerApprovalView } from "./model/types";
import type { TrackRow } from "./model/album";
import { cliModeWord, codexPermWord } from "$lib/chat-tile/chat-tile-mode";

/** 카드로 그릴 요청 — 대기 중인 것만 · 오래된 것부터 */
export function pendingApprovals(d: Pick<RunDetail, "workerApprovals"> | null | undefined): WorkerApprovalView[] {
  return (d?.workerApprovals ?? []).filter((a) => a.state === "pending").sort((a, b) => a.at - b.at);
}

/** [이 앨범 동안 허용] 단추를 그리나 — 서버가 기억할 수 있다고 한 요청만 */
export function approvalButtons(a: Pick<WorkerApprovalView, "state" | "canRemember">): ("once" | "album" | "deny")[] {
  if (a.state !== "pending") return [];
  return a.canRemember ? ["once", "album", "deny"] : ["once", "deny"];
}

/** 트랙 id → 그 트랙 Attempt 의 대기 요청. Attempt 를 모르는 요청은 `stray` */
export function approvalsByTask(d: Pick<RunDetail, "workerApprovals" | "attempts"> | null | undefined): {
  byTask: Map<string, WorkerApprovalView[]>;
  stray: WorkerApprovalView[];
} {
  const byTask = new Map<string, WorkerApprovalView[]>();
  const stray: WorkerApprovalView[] = [];
  for (const a of pendingApprovals(d as Pick<RunDetail, "workerApprovals">)) {
    const task = d?.attempts?.find((x) => x.id === a.attemptId)?.taskId;
    if (!task) {
      stray.push(a);
      continue;
    }
    const list = byTask.get(task) ?? [];
    list.push(a);
    byTask.set(task, list);
  }
  return { byTask, stray };
}

/**
 * 카드에 보일 명령 글. Codex app-server 는 공백 낀 낱말을 `"C:\\Program Files\\…" -Command "… \"never\" …"` 처럼 따옴표 안을 이스케이프해 보낸다.
 * 따옴표 덩어리 안의 `\\` · `\"` 두 가지만 푼다(다른 `\x` 는 글자 그대로 — 숨은 문자를 되살리지 않는다). 꼴이 맞지 않으면 서버 글 그대로다.
 * 표시만 바꾼다 — 기억 열쇠는 서버가 원문(`shown`)으로 짓는다.
 */
export function approvalShownText(tool: string, shown: string): string {
  if (tool !== "commandExecution" || !shown.includes("\\")) return shown;
  let out = "";
  let i = 0;
  while (i < shown.length) {
    const c = shown[i];
    if (c !== '"' || (i > 0 && !/\s/.test(shown[i - 1]))) {
      out += c;
      i += 1;
      continue;
    }
    let body = "";
    let j = i + 1;
    let closed = false;
    while (j < shown.length) {
      const d = shown[j];
      if (d === "\\" && (shown[j + 1] === "\\" || shown[j + 1] === '"')) {
        body += shown[j + 1];
        j += 2;
      } else if (d === '"') {
        closed = true;
        break;
      } else {
        body += d;
        j += 1;
      }
    }
    if (!closed || (j + 1 < shown.length && !/\s/.test(shown[j + 1]))) return shown;
    out += `"${body}"`;
    i = j + 1;
  }
  return out;
}

const normReason = (s: string) => s.toLowerCase().replace(/[`'"]/g, "").replace(/\s+/g, " ").replace(/[.:。]+$/, "").trim();

/** CLI 가 까닭 없이 싣는 기본 문구(정보 없음) — 정규화한 꼴 */
const GENERIC_REASONS: ReadonlySet<string> = new Set([
  "this command requires approval",
  "this tool requires approval",
  "requires approval",
  "approval required",
  "permission required",
]);

/** 카드의 까닭 줄 — 명령 글을 되풀이할 뿐이거나(agy 는 명령 줄을 `title` 로 싣는다) CLI 기본 문구면 숨긴다 */
export function approvalReason(reason: string | null | undefined, shown: string): string | null {
  const r = reason?.trim() ?? "";
  if (!r) return null;
  const a = normReason(r);
  if (GENERIC_REASONS.has(a)) return null;
  const b = normReason(shown);
  if (!b) return r;
  if (a === b) return null;
  // 한쪽이 다른 쪽을 거의 다 담으면 같은 말이다(한쪽이 잘린 꼴 · 앞뒤 낱말 하나 더 붙은 꼴)
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return long.includes(short) && short.length >= long.length * 0.8 ? null : r;
}

/** 아티스트 턴이 실은 사용자 Deny 규칙 수 — 각 Attempt 마지막 턴 중 가장 큰 값(규칙 글자는 서버가 싣지 않는다) */
export function albumDenyRules(d: Pick<RunDetail, "attempts"> | null | undefined): number {
  let n = 0;
  for (const a of d?.attempts ?? []) {
    const last = a.turns?.length ? a.turns[a.turns.length - 1] : null;
    n = Math.max(n, last?.args?.userDeny ?? 0);
  }
  return n;
}

/** 승인을 기다리는 트랙은 줄 표지를 "승인 필요" 로 — 다른 사람 필요 표지(막힘 · 충돌 · 검증)는 그대로 둔다 */
export function withApprovalTone(row: TrackRow, waiting: boolean): TrackRow {
  if (!waiting || row.need !== null || row.gate !== null) return row;
  return { ...row, tone: "attention", glyph: "attention", statusKey: "orch.track.status.approval" as Key };
}

/** 앨범 모드의 넓힘 순서 — 서버 `AlbumMode` 의 `Ord` 와 같다 */
export const MODE_RANK: Readonly<Record<AlbumMode, number>> = { ask: 0, edits: 1, auto: 2 };

/** 칸 없는 옛 Run 은 `edits` */
export function albumModeOf(d: Pick<RunDetail, "album"> | null | undefined): AlbumMode {
  return d?.album?.mode ?? "edits";
}

/**
 * 그 CLI 의 원어 — 프로듀서 칩과 같은 낱말. Claude · agy 는 권한 모드 이름(채팅 타일 칩), Codex 는 승인 낱말(edits · auto 는 같은 단계로 옮겨 적는다).
 * 번역하지 않는 CLI 고유 낱말이다.
 */
/** 칩 낱말 — 채팅 타일 모드 칩과 같은 함수(앨범이 끝나 채팅으로 돌아와도 같은 모드면 같은 낱말) */
export function modeWord(cli: string, mode: AlbumMode): string {
  if (cli === "codex") return codexPermWord(mode === "ask" ? "auto" : "autoReview");
  return cliModeWord(mode === "ask" ? "default" : mode === "edits" ? "acceptEdits" : "auto");
}

/** 모드 칩 메뉴의 줄 — Codex 는 edits · auto 가 한 낱말이라 둘만 */
export function modeChoices(cli: string): AlbumMode[] {
  return cli === "codex" ? ["ask", "edits"] : ["ask", "edits", "auto"];
}

/** 같은 단계로 묶이는 Codex 의 auto 는 칩에서 edits 줄이 고른 줄이다 */
export function modeChecked(cli: string, now: AlbumMode, row: AlbumMode): boolean {
  if (cli === "codex") return (now === "ask") === (row === "ask");
  return now === row;
}
