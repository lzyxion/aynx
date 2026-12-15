/** 공용 보드의 표시와 입력 보조. 글을 올릴 때 멘션을 확정하고 깨울 대상은 서버 board.rs 가 정한다. */
import type { ArtistProfile } from "../artist-form";
import { trackNoOf } from "./lyrics";
import { isReviewer } from "./review";
import type { BoardMentionView, BoardMessageView, RunDetail, WorkerCli } from "./types";
import { attemptClosed } from "./worker";

export interface BoardMentionCandidate {
  token: string;
  label: string;
  sub?: string;
  kind: "producer" | "all" | "worker";
  cli?: WorkerCli | null;
  attemptId?: string;
  taskNo?: number;
}

// Rust word() = char::is_alphanumeric() 와 _ - #. # 으로 시작하거나 id 꼴이면 이름보다 먼저 해석한다.
const plain = /^[\p{Alphabetic}\p{N}_#-]+$/u;
const reserved = /^(?:all$|#|(?:att|task)-[0-9a-f]{32}$)/i;
const coordinatorAliases = ["coordinator", "조정자", "producer", "프로듀서"];

export function boardMentionCandidates(detail: RunDetail, profiles: readonly ArtistProfile[] = []): BoardMentionCandidate[] {
  const list: BoardMentionCandidate[] = [
    { kind: "producer", token: "coordinator", label: "Coordinator" },
    { kind: "all", token: "all", label: "Everyone in the swarm" },
  ];
  const reported = new Set(detail.reports?.map((r) => r.attemptId));
  const writers = (detail.attempts ?? []).filter((a) =>
    a.kind === "write" && !isReviewer(a) && !attemptClosed(a) &&
    !a.conversationBroken && !a.stopRequested && !reported.has(a.id),
  );
  for (const a of writers) {
    const taskNo = trackNoOf(detail, a) || undefined;
    const track = taskNo && detail.tasks[taskNo - 1];
    const name = a.roleName ?? "";
    // 이름 · 작업 번호로 부르면 일치하는 워커가 모두 깬다. 후보 한 줄은 한 명만 가리킨다.
    const uniqueName = name && plain.test(name) && !reserved.test(name)
      && !coordinatorAliases.includes(name.toLowerCase())
      && !writers.some((b) => b !== a && b.roleName?.toLowerCase() === name.toLowerCase());
    const uniqueTrack = taskNo && !writers.some((b) => b !== a && b.taskId === a.taskId);
    const token = uniqueName ? name : uniqueTrack ? `#${taskNo}` : a.id;
    // 프로필 이름은 바뀔 수 있으므로 표시용으로만 쓴다.
    const label = name || profiles.find((p) => p.id === a.roleId)?.name || token;
    list.push({
      kind: "worker", token, label, cli: a.cli, attemptId: a.id, taskNo,
      sub: track ? `#${taskNo} · ${track.title}` : undefined,
    });
  }
  return list;
}

/** 커서 앞까지로 후보를 찾되 낱말 중간에서 고르면 뒤에 남은 조각까지 함께 바꾼다. */
export function activeBoardMention(text: string, cursor: number): { start: number; end: number; query: string } | null {
  if (cursor < 1 || cursor > text.length) return null;
  const hit = /(?:^|\s)@([\p{Alphabetic}\p{N}_#-]*)$/u.exec(text.slice(0, cursor));
  if (!hit) return null;
  const query = hit[1];
  const suffix = /^[\p{Alphabetic}\p{N}_#-]*/u.exec(text.slice(cursor));
  return { start: cursor - query.length - 1, end: cursor + (suffix?.[0].length ?? 0), query };
}

export function filterMentionCandidates(list: readonly BoardMentionCandidate[], query: string): BoardMentionCandidate[] {
  const needle = query.trim().replace(/^@/, "").toLowerCase();
  const exact: BoardMentionCandidate[] = [];
  const prefix: BoardMentionCandidate[] = [];
  const other: BoardMentionCandidate[] = [];
  for (const candidate of list) {
    // @# 로 찾으면 같은 워커의 별칭을 삽입한다. 한 작업에 여럿이면 개별 토큰을 유지한다.
    const alias = candidate.taskNo && `#${candidate.taskNo}`;
    const item = alias && needle.startsWith("#") && alias.startsWith(needle)
      && !list.some((c) => c !== candidate && c.taskNo === candidate.taskNo)
      ? { ...candidate, token: alias } : candidate;
    const fields = [item.token, item.label, item.sub ?? ""].map((s) => s.toLowerCase());
    if (item.kind === "producer") fields.push(...coordinatorAliases);
    if (fields[0] === needle || (item.kind === "producer" && coordinatorAliases.includes(needle))) exact.push(item);
    else if (fields.some((s) => s.startsWith(needle))) prefix.push(item);
    else if (fields.some((s) => s.includes(needle))) other.push(item);
  }
  return [...exact, ...prefix, ...other];
}

export function applyBoardMention(
  text: string,
  range: { start: number; end: number },
  token: string,
): { text: string; cursor: number } {
  const before = text.slice(0, range.start);
  const after = text.slice(range.end);
  const gap = before && !/\s$/.test(before) ? " " : "";
  const head = `${before}${gap}@${token.replace(/^@/, "")} `;
  return { text: head + after.replace(/^ /, ""), cursor: head.length };
}

/** 서버가 남긴 표기가 있으면 긴 이름부터 맞춘다. 본문을 HTML 로 바꾸지 않는다. */
export function splitBoardBody(body: string, mentions?: readonly BoardMentionView[]): { text: string; mention: boolean }[] {
  // 서버는 같은 대상을 한 번만 기록하므로 본문에 섞여 있는 조정자 별칭도 모두 찾는다.
  const known = mentions?.flatMap((m) => m.target.kind === "producer" ? coordinatorAliases.map((s) => "@" + s) : [m.raw])
    .filter((s) => s.startsWith("@") && s.length > 1)
    .sort((a, b) => b.length - a.length);
  const parts: { text: string; mention: boolean }[] = [];
  let end = 0;
  for (const match of body.matchAll(/(?<![\p{Alphabetic}\p{N}_#-])@[\p{Alphabetic}\p{N}_#-]*/gu)) {
    const start = match.index!;
    if (start < end) continue;
    const rest = body.slice(start);
    const raw = known ? known.find((s) =>
      s.length >= match[0].length && rest.slice(0, s.length).toLowerCase() === s.toLowerCase()
      && !/^[\p{Alphabetic}\p{N}_#-]/u.test(rest.slice(s.length)),
    ) : match[0];
    if (!raw || raw.length < 2) continue;
    if (start > end) parts.push({ text: body.slice(end, start), mention: false });
    end = start + raw.length;
    parts.push({ text: body.slice(start, end), mention: true });
  }
  if (end < body.length) parts.push({ text: body.slice(end), mention: false });
  return parts;
}

/** 본문에서 추측하지 않고 서버가 확정한 멘션만 글 머리에 두 명까지 표시한다. */
export function recipientsOf(msg: BoardMessageView): string {
  const names = new Set<string>();
  for (const { raw, target } of msg.mentions ?? []) {
    if (target.kind === "all") return "@all";
    names.add(target.kind === "producer" ? "@coordinator" : raw);
  }
  const first = [...names].slice(0, 2).join(" · ");
  return names.size > 2 ? `${first} +${names.size - 2}` : first;
}

export type BoardFilter = "all" | "conversation" | "key";

function isKeyMessage(m: BoardMessageView): boolean {
  return m.kind === "decision" || m.kind === "handoff";
}

export function filterBoardMessages(messages: readonly BoardMessageView[], filter: BoardFilter): BoardMessageView[] {
  if (filter === "key") return messages.filter(isKeyMessage);
  return messages.filter((m) => filter === "all" || m.kind !== "system");
}

export function boardMessageCounts(messages: readonly BoardMessageView[]) {
  const system = messages.filter((m) => m.kind === "system").length;
  return { total: messages.length, conversation: messages.length - system, system, key: messages.filter(isKeyMessage).length };
}
