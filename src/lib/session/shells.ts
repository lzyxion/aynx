// 이 기기의 셸·AI CLI 목록과 기본 셸 판정. 실패해도 throw 하지 않는다.

import { invoke } from "../ipc";
import { withoutDisabled } from "$lib/agent-enabled";

/** Rust 계약 */
export interface ShellInfo {
  /** `"pwsh"` | `"powershell"` | `"cmd"` | `"wsl:<distro>"` | `"gitbash"` */
  id: string;
  /** 목록을 만든 순간의 언어로 구운 이름 — 화면은 그대로 찍지 않고 `shellInfoLabel`(names.ts)을 거친다 */
  label: string;
}

/** Rust `ShellList` 와 1:1 — 기본을 함께 싣는 것은 프런트가 목록 순서에 기대지 않게 하려는 것이다 */
export interface ShellList {
  shells: ShellInfo[];
  /** 아직 구현하지 않은 OS 에서는 `null` */
  default_id: string | null;
}

export async function listShells(): Promise<ShellList> {
  try {
    const list = await invoke<ShellList>("list_shells");
    return {
      shells: Array.isArray(list?.shells) ? list.shells : [],
      default_id: typeof list?.default_id === "string" ? list.default_id : null,
    };
  } catch {
    return { shells: [], default_id: null };
  }
}

/**
 * 저장된 셸이 이 기기에 없으면 OS 초기값으로 떨어진다. 설정 파일은 고쳐 쓰지 않는다 — 지운 배포판을 다시 깔면 원래 고른 셸로
 * 돌아와야 한다. `null` 이면 셸을 지정하지 않고 열어 백엔드 폴백에 맡긴다.
 */
export function effectiveDefaultShellId(
  shells: readonly ShellInfo[],
  stored: string | null | undefined,
  osDefaultId: string | null,
): string | null {
  if (stored && shells.some((s) => s.id === stored)) return stored;
  return osDefaultId;
}

/** Rust `AiCli` 계약 */
export interface AiCli {
  /** 안정 id (`"claude"` · `"codex"` · `"agy"`) — 등록·상태 조회의 키 */
  id: string;
  name: string;
  command: string;
  installed: boolean;
  /** 터미널 모양이 Aynx MCP · 외부 MCP · 타일 MCP 토큰을 싣는다(agy = 거짓) — 옛 서버가 칸을 안 주면 참으로 본다 */
  mcp?: boolean;
  /** 원격(SSH) 프로젝트 · 호스트 · 원격 훅에 나온다(agy = 거짓) — 칸이 없으면 참 */
  remote?: boolean;
}

/** 터미널 모양이 MCP 를 싣는가 — `mcp` 칸이 거짓인 CLI(agy)만 아니다 · 칸이 없는 행(옛 판 · 폴백)은 참. Aynx 세션 서버 대상 칩이 쓴다 */
export function terminalMcpCapable(row: { mcp?: boolean } | null | undefined): boolean {
  return row?.mcp !== false;
}

/** 어느 모양으로든 MCP 를 싣는가(터미널 또는 채팅) — 외부 MCP 서버 대상 칩이 쓴다 · `chatMcp` 칸이 없으면 `mcp` 와 같다고 본다 */
export function anyFormMcpCapable(row: { mcp?: boolean; chatMcp?: boolean } | null | undefined): boolean {
  return terminalMcpCapable(row) || row?.chatMcp === true;
}

/** `remote` 칸이 거짓인 CLI 만 아니다 */
export function remoteCapable(row: { remote?: boolean } | null | undefined): boolean {
  return row?.remote !== false;
}

/**
 * 감지 자체가 실패했을 때만(빈 목록) claude 한 줄로 폴백한다 — 감지 딸꾹질 하나가 AI 진입점을 없애면 안 된다. 감지는 됐는데 하나도
 * 안 깔렸으면 빈 목록(부르는 쪽이 "설치" 안내를 그린다). AI CLI 를 고르는 자리는 전부 이 한 규칙을 쓴다.
 */
export function offeredAiClis(
  clis: readonly AiCli[],
  disabled: readonly string[] = [],
): { command: string; id: string; name: string }[] {
  const installed = clis.filter((c) => c.installed).map((c) => ({ command: c.command, id: c.id, name: c.name }));
  const offered = clis.length === 0 ? [{ command: "claude", id: "claude", name: "Claude Code" }] : installed;
  // 끈 에이전트는 폴백까지 지나서 뺀다 — 모두 끄면 빈 목록이다.
  return withoutDisabled(offered, (c) => c.id, disabled);
}

/** 프로젝트 시작 화면의 AI 단추 — 원격은 서버에 무엇이 깔렸는지 몰라 원격을 받는 CLI 를 다 세운다. 감지가 비었으면 [`offeredAiClis`] 의 폴백 */
export function projectOfferedAiClis(
  clis: readonly AiCli[],
  disabled: readonly string[],
  remote: boolean,
): { command: string; id: string; name: string }[] {
  if (!remote || clis.length === 0) return offeredAiClis(clis, disabled);
  return withoutDisabled(clis.filter(remoteCapable), (c) => c.id, disabled).map((c) => ({ id: c.id, command: c.command, name: c.name }));
}

export async function listAiClis(): Promise<AiCli[]> {
  try {
    const clis = await invoke<AiCli[]>("list_ai_clis");
    return Array.isArray(clis) ? clis : [];
  } catch {
    return [];
  }
}
