const CLI_RE = /^[a-z0-9-]{1,32}$/;

/** Rust `side_chat::event::model_ok` 와 같은 규칙 */
export function sideChatModelOk(model: string): boolean {
  return model.length <= 64 && /^[A-Za-z0-9._:[\]-]*$/.test(model);
}

/** Rust `side_chat::event::word_ok` 와 같은 규칙 */
export const sideChatEffortOk = sideChatModelOk;

/** 지어낸 이름 없음 — 지금 값(목록 밖이어도 보이게) · 설정 파일 기본 모델 · 제안 목록 순. "CLI 기본" 줄은 부르는 쪽이 맨 앞에 세운다. */
export function sideChatModelChoices(
  current: string,
  configured: string | null | undefined,
  suggestions: readonly string[],
): string[] {
  const out: string[] = [];
  for (const m of [current, configured ?? "", ...suggestions]) {
    if (m && sideChatModelOk(m) && !out.includes(m)) out.push(m);
  }
  return out;
}

/** 지어낸 값 없음 — 악수가 그 모델을 모르면 `fallback`. 빈 목록 = 그 모델은 강도를 받지 않는다 → 칩을 숨긴다. */
export function sideChatEffortChoices(
  efforts: Readonly<Record<string, readonly string[]>> | null | undefined,
  model: string,
  fallback: readonly string[],
): string[] {
  const known = efforts && Object.prototype.hasOwnProperty.call(efforts, model) ? efforts[model] : null;
  const out: string[] = [];
  for (const e of known ?? fallback) {
    if (e && sideChatEffortOk(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

/**
 * CLI 가 `ready` 로 마지막에 알린 모델 목록 · 모델별 강도 표 — 띄우기 전 메뉴가 `ready` 대신 같은 함수(`sideChatModelChoices` ·
 * `sideChatEffortChoices`)에 넣는다. 기억 자리는 `app/chat-tile-seen`(CLI 별 `localStorage`).
 */
export interface CliLists {
  /** 빈 목록은 기억하지 않는다 */
  models: string[];
  /** 열쇠 `""` = Default(CLI 기본) 모델의 강도 */
  efforts: Record<string, string[]>;
}

const LISTS_CLIS_MAX = 8;
const LISTS_MODELS_MAX = 64;
const LISTS_LEVELS_MAX = 16;

/** 낱말 · 개수가 하나라도 틀리면 null(없는 것으로) */
export function cliListsOf(raw: unknown): CliLists | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const word = (v: unknown, ok: (s: string) => boolean): v is string => typeof v === "string" && v !== "" && ok(v);
  if (!Array.isArray(r.models) || r.models.length === 0 || r.models.length > LISTS_MODELS_MAX) return null;
  if (!r.models.every((m) => word(m, sideChatModelOk))) return null;
  if (!r.efforts || typeof r.efforts !== "object" || Array.isArray(r.efforts)) return null;
  const entries = Object.entries(r.efforts as Record<string, unknown>);
  if (entries.length > LISTS_MODELS_MAX + 1) return null;
  const efforts: Record<string, string[]> = {};
  for (const [k, v] of entries) {
    if (!sideChatModelOk(k) || !Array.isArray(v) || v.length > LISTS_LEVELS_MAX) return null;
    if (!v.every((e) => word(e, sideChatEffortOk))) return null;
    efforts[k] = [...v];
  }
  return { models: [...(r.models as string[])], efforts };
}

/** 기억 전체(`{ [cli]: CliLists }`) — 틀린 줄은 버린다 */
export function parseCliLists(text: string | null): Record<string, CliLists> {
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, CliLists> = {};
  for (const [cli, v] of Object.entries(raw as Record<string, unknown>).slice(0, LISTS_CLIS_MAX)) {
    const lists = CLI_RE.test(cli) ? cliListsOf(v) : null;
    if (lists) out[cli] = lists;
  }
  return out;
}

/**
 * `ready` 하나로 새 기억 — 통째로 바꾼다. 빈 모델 목록이면 null(기억을 그대로 둔다).
 * `""` 열쇠는 CLI 기본으로 뜬 새 대화의 것만 믿는다(`defaultOk` — Codex · Antigravity 는 뜬 스레드 모델의 강도를 싣는다) · 아니면 앞 기억의 것을 잇는다.
 */
export function nextCliLists(
  ready: { models: readonly string[]; efforts: Readonly<Record<string, readonly string[]>> },
  prev: CliLists | null,
  defaultOk: boolean,
): CliLists | null {
  // 전선 값 그대로 올 수 있다(옛 서버 · 칸 없음) — 틀린 모양은 빈 목록과 같이
  const models = Array.isArray(ready.models) ? sideChatModelChoices("", null, ready.models).slice(0, LISTS_MODELS_MAX) : [];
  if (models.length === 0 || !ready.efforts || typeof ready.efforts !== "object") return null;
  const efforts: Record<string, string[]> = {};
  const put = (k: string, levels: readonly string[]) => {
    if (!sideChatModelOk(k) || Object.keys(efforts).length >= LISTS_MODELS_MAX + 1) return;
    efforts[k] = sideChatEffortChoices({ [k]: levels }, k, []).slice(0, LISTS_LEVELS_MAX);
  };
  const def = defaultOk ? ready.efforts[""] : prev?.efforts[""];
  if (def) put("", def);
  for (const [k, v] of Object.entries(ready.efforts)) if (k !== "" && Array.isArray(v)) put(k, v);
  return { models, efforts };
}
