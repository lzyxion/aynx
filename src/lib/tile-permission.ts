/** 채팅의 권한 카드에서 그리는 diff와 질문·선택 답의 순수 판정. */
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** diff 한 줄 — `hunk` 는 apply_patch 의 머리(`*** Update File:` · `@@`) · `gap` 은 MultiEdit 조각 사이 */
export interface DiffRow {
  op: " " | "-" | "+" | "hunk" | "gap";
  text: string;
}

/** `options` 의 이름이 곧 답 글자 */
export interface CardQuestion {
  question: string;
  header: string | null;
  multiSelect: boolean;
  options: { label: string; description: string | null }[];
}

/** `other` = 직접 쓴 글(비면 없음) */
export interface QuestionPick {
  labels: readonly string[];
  other: string;
}

export function cardQuestions(input: unknown): CardQuestion[] {
  if (!isObj(input) || !Array.isArray(input.questions)) return [];
  const out: CardQuestion[] = [];
  for (const q of input.questions) {
    const question = str(q, "question");
    if (!question) continue;
    const opts = isObj(q) && Array.isArray(q.options) ? q.options : [];
    out.push({
      question,
      header: str(q, "header"),
      multiSelect: isObj(q) && q.multiSelect === true,
      options: opts
        .map((o) => ({ label: str(o, "label") ?? "", description: str(o, "description") }))
        .filter((o) => o.label !== ""),
    });
  }
  return out;
}

/** 여러 개 고르기 = 이름들 + 직접 쓴 글을 `, ` 로 잇는다 — Claude TUI 와 같은 꼴 */
export function answerText(q: Pick<CardQuestion, "multiSelect">, pick: QuestionPick | undefined): string {
  if (!pick) return "";
  const other = pick.other.trim();
  if (!q.multiSelect) return other !== "" ? other : (pick.labels[0] ?? "");
  return [...pick.labels, ...(other !== "" ? [other] : [])].join(", ");
}

/** 모든 질문에 답이 있어야 한다(아니면 `null` — [답하기]를 막는다). 선택지 이름은 그 질문의 선택지에 있는 것만 싣는다 */
export function cardAnswers(questions: readonly CardQuestion[], picks: Readonly<Record<string, QuestionPick>>): Record<string, string> | null {
  if (questions.length === 0) return null;
  const out: Record<string, string> = {};
  for (const q of questions) {
    const p = picks[q.question];
    const known = p ? p.labels.filter((l) => q.options.some((o) => o.label === l)) : [];
    const text = answerText(q, p ? { labels: known, other: p.other } : undefined);
    if (text.trim() === "") return null;
    out[q.question] = text;
  }
  return out;
}

export function questionAnswered(q: CardQuestion, pick: QuestionPick | undefined): boolean {
  if (!pick) return false;
  const known = pick.labels.filter((l) => q.options.some((o) => o.label === l));
  return answerText(q, { labels: known, other: pick.other }).trim() !== "";
}

export function missingQuestions(questions: readonly CardQuestion[], picks: Readonly<Record<string, QuestionPick>>): number[] {
  return questions.flatMap((q, i) => (questionAnswered(q, picks[q.question]) ? [] : [i + 1]));
}

export function togglePick(q: Pick<CardQuestion, "multiSelect" | "options">, pick: QuestionPick | undefined, label: string): QuestionPick {
  const cur = pick ?? { labels: [], other: "" };
  if (!q.multiSelect) return { labels: [label], other: "" };
  const on = cur.labels.includes(label);
  // 여러 개 고르기는 선택지 순서를 지킨다(답 글자의 순서)
  const labels = q.options.map((o) => o.label).filter((l) => (l === label ? !on : cur.labels.includes(l)));
  return { labels, other: cur.other };
}

function str(o: unknown, k: string): string | null {
  return isObj(o) && typeof o[k] === "string" ? (o[k] as string) : null;
}

const DIFF_MAX_LINES = 400;

function splitLines(s: string): string[] {
  if (s === "") return [];
  const lines = s.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** 조각만의 diff 다 — 파일의 앞뒤 문맥은 훅에 없어 그리지 않는다 */
export function lineDiff(before: string, after: string): DiffRow[] {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length > DIFF_MAX_LINES || b.length > DIFF_MAX_LINES) {
    return [...a.map((text) => ({ op: "-" as const, text })), ...b.map((text) => ({ op: "+" as const, text }))];
  }
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const am = a.slice(head, a.length - tail);
  const bm = b.slice(head, b.length - tail);
  const n = am.length;
  const m = bm.length;
  // lcs[i][j] = am[i..] · bm[j..] 의 공통 길이
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = am[i] === bm[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const mid: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (am[i] === bm[j]) {
      mid.push({ op: " ", text: am[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      mid.push({ op: "-", text: am[i++] });
    } else {
      mid.push({ op: "+", text: bm[j++] });
    }
  }
  while (i < n) mid.push({ op: "-", text: am[i++] });
  while (j < m) mid.push({ op: "+", text: bm[j++] });
  return [
    ...a.slice(0, head).map((text) => ({ op: " " as const, text })),
    ...mid,
    ...a.slice(a.length - tail).map((text) => ({ op: " " as const, text })),
  ];
}

const PATCH_FILE = ["*** Add File:", "*** Update File:", "*** Delete File:", "*** Move to:"];

/** Rust `patch_files` 와 같은 규칙 — 정렬 · 중복 없음 */
export function patchFiles(patch: string): string[] {
  const out = new Set<string>();
  for (const l of patch.replace(/\r\n/g, "\n").split("\n")) {
    const p = PATCH_FILE.find((x) => l.startsWith(x));
    const f = p ? l.slice(p.length).trim() : "";
    if (f) out.add(f);
  }
  return [...out].sort();
}

export function patchRows(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const l of splitLines(patch)) {
    if (l === "*** Begin Patch" || l === "*** End Patch" || l === "*** End of File") continue;
    if (l.startsWith("*** ") || l.startsWith("@@")) rows.push({ op: "hunk", text: l });
    else if (l.startsWith("+")) rows.push({ op: "+", text: l.slice(1) });
    else if (l.startsWith("-")) rows.push({ op: "-", text: l.slice(1) });
    else rows.push({ op: " ", text: l.startsWith(" ") ? l.slice(1) : l });
  }
  return rows;
}
