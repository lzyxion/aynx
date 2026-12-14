/**
 * 프로듀서 잎 명세(`ProducerSpec`) 읽기 · 쓰기와 앨범 뒤 채팅의 고르기. 오케스트레이션 탭([크게 보기])은 걷었다 — 앨범은 채팅 타일 옆 진행 칸 하나다.
 */

import type { ProducerSpec } from "$lib/session/spec";
import { permModeOk } from "$lib/chat-tile/chat-tile-mode";
import { parseAlbumSegments, parseConvChain, saveAlbumSegments } from "./producer-history";

/** 서버 `ID_PREFIX` 와 같은 값 — 사이드 채팅 id 와 섞이지 않는다 */
export const PRODUCER_CHAT_PREFIX = "pc-";

/** 폴더 이름 하나 · 서버 `id_ok` */
export function newProducerChatId(): string {
  const u =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  return `${PRODUCER_CHAT_PREFIX}${u}`;
}

/** 서버 `id_ok` 와 같은 꼴 */
export function producerChatIdOk(id: unknown): id is string {
  return typeof id === "string" && id.length <= 80 && /^pc-[A-Za-z0-9-]+$/.test(id);
}

/** 서버 `word_ok` 근사 */
const WORD_RE = /^[A-Za-z0-9._:[\]-]{0,64}$/;

/** 채팅 id 가 틀리면 `null` — 복원이 새 id 로 다시 짓는다 */
export function parseProducerSpec(raw: unknown): ProducerSpec | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!producerChatIdOk(r.chatId)) return null;
  const word = (v: unknown) => (typeof v === "string" && WORD_RE.test(v) ? v : "");
  const out: ProducerSpec = {
    chatId: r.chatId,
    cli: word(r.cli),
    model: word(r.model),
    effort: word(r.effort),
    studio: typeof r.studio === "string" && r.studio.length <= 4096 ? r.studio : "",
  };
  if (r.opened === true) out.opened = true;
  if (typeof r.conv === "string" && /^[A-Za-z0-9-]{8,80}$/.test(r.conv)) out.conv = r.conv;
  const fork = parseForkFrom(r.forkFrom);
  if (fork) out.forkFrom = fork;
  const history = parseConvChain(r.history);
  if (history) out.history = history;
  const albums = parseAlbumSegments(r.albums);
  if (albums) out.albums = albums;
  if (typeof r.runId === "string" && RUN_ID_RE.test(r.runId)) out.runId = r.runId;
  if (typeof r.permMode === "string" && r.permMode !== "" && WORD_RE.test(r.permMode)) out.permMode = r.permMode;
  return out;
}

function parseForkFrom(raw: unknown): { agent: string; conv: string } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if ((r.agent !== "claude" && r.agent !== "codex" && r.agent !== "agy") || typeof r.conv !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(r.conv)) return null;
  return { agent: r.agent, conv: r.conv };
}

/** 서버 Run id 의 글자(경로 · 파일 이름에 쓰인다) */
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export function saveProducerSpec(p: ProducerSpec): ProducerSpec {
  const out: ProducerSpec = { chatId: p.chatId, cli: p.cli, model: p.model, effort: p.effort, studio: p.studio };
  if (p.opened === true) out.opened = true;
  if (p.conv) out.conv = p.conv;
  if (p.forkFrom) out.forkFrom = { agent: p.forkFrom.agent, conv: p.forkFrom.conv };
  if (p.history?.length) out.history = [...p.history];
  if (p.albums?.length) out.albums = saveAlbumSegments(p.albums);
  if (p.runId) out.runId = p.runId;
  if (p.permMode) out.permMode = p.permMode;
  return out;
}

/** Codex 앨범 뒤 채팅의 권한 — 프로듀서 스레드에 저장된 정책(`never` · 읽기 전용)이 `thread/resume` · `thread/fork` 모두 남는다(B 실측 · codex 0.177.4) */
export const CODEX_AFTER_ALBUM = "readOnly";

/**
 * 앨범 뒤 채팅 타일의 모델 · 강도 · 권한 모드 — 프로듀서 채팅의 값(앨범을 연 채팅에서 받아 사람이 고친 것)을 잇는다.
 * 그 CLI 의 마지막 고르기를 쓰지 않는다 — 다른 타일에서 고른 Auto 가 섞이면 권한이 넓어진다. 모드가 없으면 `null`(CLI 사용자 설정 · 앨범 전과 같다).
 * Codex 는 `null` 이면 사용자 설정이 아니라 프로듀서 정책이 남으므로 묻는 읽기 전용([`CODEX_AFTER_ALBUM`])을 싣는다.
 */
export function backPick(p: Pick<ProducerSpec, "model" | "effort" | "permMode">, cli: string): { model: string; effort: string; permMode: string | null } {
  const kept = p.permMode !== "plan" && permModeOk(cli, p.permMode) ? (p.permMode ?? null) : null;
  return { model: p.model, effort: p.effort, permMode: kept ?? (cli === "codex" ? CODEX_AFTER_ALBUM : null) };
}

export function orchEscapeAllowed(e: Pick<KeyboardEvent, "key" | "code" | "defaultPrevented" | "isComposing" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">, blocked: boolean): boolean {
  return e.key === "Escape" && !e.isComposing && !e.defaultPrevented && !blocked && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
}

export function orchEscapeTargetBlocked(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]');
}
