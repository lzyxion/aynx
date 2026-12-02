/**
 * 사이드 채팅 권한 카드의 몸 — 채팅 타일 카드(`chatPermView`)와 같은 꼴로 짓는다. 사이드 채팅 사건에는 도구 입력이 없어
 * 서버가 지은 제목 · 설명 글에서만 읽는다(파일을 읽지 않는다). 못 읽는 꼴은 `chatPermView` 의 설명 글 그대로로 물러선다.
 * - Codex 파일 변경: 설명 = `[이유\n]경로\n<diff>[\n경로\n<diff>…]`(`side_chat/codex.rs`), 제목 = 경로를 `, ` 로 이은 것.
 * - Codex 명령: 제목 = 명령 한 줄, 설명 = `[이유\n][폴더]` — 입력이 없어도 잘린 명령이 아니다.
 * - Claude 읽기 · 웹: 설명이 한 줄이면 그 대상(경로 · 주소 · 검색어)이다.
 * - Antigravity(`side_chat/agy.rs`): 제목은 CLI 가 지은 한 줄이라 대상이 아니다 — 명령은 설명 = 명령 그대로,
 *   파일 변경은 설명 = `경로\n[경로\n…]<unified diff>`(첫 `@@` · `diff --git` 줄부터 diff),
 *   채팅 폴더 밖 읽기 · 검색(`tool`)은 한 줄 경로일 때 `read` 대상.
 */
import { chatPermView, unifiedRows, type ChatPermSource, type ChatPermView } from "$lib/chat-tile/chat-tile-text";
import type { DiffRow } from "$lib/tile-permission";

const ABS_DIR = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;

function fileChangeView(base: ChatPermView, perm: ChatPermSource): ChatPermView {
  const files = perm.title.split(", ").filter((f) => f !== "");
  const lines = perm.detail.replace(/\r\n/g, "\n").split("\n");
  const known = new Set(files);
  const at = lines.findIndex((l) => known.has(l));
  if (files.length === 0 || at < 0) return base;
  const rows: DiffRow[] = [];
  let chunk: string[] = [];
  const flush = () => {
    if (chunk.length > 0) rows.push(...unifiedRows(chunk.join("\n")));
    chunk = [];
  };
  for (const l of lines.slice(at)) {
    if (!known.has(l)) {
      chunk.push(l);
      continue;
    }
    flush();
    // 파일이 여럿이면 덩어리마다 경로 머리 — 하나면 위의 경로 줄로 충분하다
    if (files.length > 1) rows.push({ op: "hunk", text: l });
  }
  flush();
  const reason = lines.slice(0, at).join("\n").trim() || null;
  return { ...base, patch: { rows, files, truncated: false }, reason, text: null };
}

function commandView(base: ChatPermView, perm: ChatPermSource): ChatPermView {
  if (perm.title.trim() === "") return base;
  const lines = perm.detail.split("\n").filter((l) => l.trim() !== "");
  const cwd = lines.length > 0 && ABS_DIR.test(lines[lines.length - 1]) ? lines.pop()! : null;
  return { ...base, command: { text: perm.title, cwd, truncated: false }, reason: lines.join("\n") || null, text: null };
}

function agyView(base: ChatPermView, perm: ChatPermSource): ChatPermView {
  if (perm.permKind === "command" && perm.detail.trim() !== "") {
    return { ...base, kind: "command", command: { text: perm.detail.trim(), cwd: null, truncated: false }, text: null };
  }
  if (perm.permKind === "tool") {
    const d = perm.detail.trim();
    if (d !== "" && !d.includes("\n") && !d.startsWith("{")) {
      return { ...base, kind: "read", target: d, text: null };
    }
    return base;
  }
  if (perm.permKind !== "fileChange") return base;
  const lines = perm.detail.replace(/\r\n/g, "\n").split("\n");
  const at = lines.findIndex((l) => l.startsWith("@@") || l.startsWith("diff --git "));
  const files = lines.slice(0, at).filter((f) => f.trim() !== "");
  if (at < 0 || files.length === 0) return base;
  return { ...base, patch: { rows: unifiedRows(lines.slice(at).join("\n")), files, truncated: false }, text: null };
}

export function sidePermView(perm: ChatPermSource, cli = ""): ChatPermView {
  const base = chatPermView(perm, undefined);
  if (cli === "agy") return agyView(base, perm);
  if (base.kind === "patch") return fileChangeView(base, perm);
  if (base.kind === "command" && perm.permKind === "command") return commandView(base, perm);
  if ((base.kind === "read" || base.kind === "fetch" || base.kind === "search") && base.text !== null && !base.text.includes("\n")) {
    return { ...base, target: base.text.trim(), text: null };
  }
  return base;
}
