/** 폰 "전체 설정" 하위 화면의 순수 조각 — 터미널 테마 목록 · MCP 보기만 목록 · 페어링 날짜 · 보안 관문 문구 · 기기 순서 · 고르지 않은 단계의 스테퍼 */

import type { Key } from "$lib/i18n/keys";
import type { AiMcpServer } from "$lib/settings/model/schema";
import { VAULT_GATE_NOTE, type VaultGateKind } from "$lib/settings/credentials-view";
import {
  DYNAMIC_DARK_TERM_KEY,
  DYNAMIC_FIXED_TERM_LABEL,
  DYNAMIC_LIGHT_TERM_KEY,
  TERM_PRESETS,
  isUserTermKey,
  termPresetGroups,
  userTermId,
  userTermKey,
} from "$lib/theme";

export type TermThemeGroupId = "dark" | "light" | "user";

export interface TermThemeGroup {
  id: TermThemeGroupId;
  options: { key: string; label: string }[];
}

/**
 * 설정 › 터미널의 테마 고르개와 같은 후보 — 고정 밝기 동적 테마는 그 밝기 묶음 끝에, 고른 내 테마의 파일이 없으면 그 사실을 내 테마 묶음에 한 줄.
 * 빈 묶음은 뺀다.
 */
export function termThemeGroups(input: {
  presetKey: string;
  userThemes: readonly { id: string; name: string }[];
  /** 고른 내 테마의 파일이 목록에 있는가 */
  userKnown: (id: string) => boolean;
  fixed: { dark?: unknown; light?: unknown };
  label: (key: Key) => string;
}): TermThemeGroup[] {
  const { presetKey, userThemes, userKnown, fixed, label } = input;
  const presets = termPresetGroups();
  const preset = (key: string) => ({ key, label: label(TERM_PRESETS[key].labelKey) });
  const dark = presets.dark.map(preset);
  const light = presets.light.map(preset);
  if (fixed.dark) dark.push({ key: DYNAMIC_DARK_TERM_KEY, label: label(DYNAMIC_FIXED_TERM_LABEL.dark) });
  if (fixed.light) light.push({ key: DYNAMIC_LIGHT_TERM_KEY, label: label(DYNAMIC_FIXED_TERM_LABEL.light) });
  const user = userThemes.map((u) => ({ key: userTermKey(u.id), label: u.name }));
  if (isUserTermKey(presetKey) && !userKnown(userTermId(presetKey))) {
    user.push({ key: presetKey, label: label("settings.terminal.theme.userMissing") });
  }
  const groups: TermThemeGroup[] = [
    { id: "dark", options: dark },
    { id: "light", options: light },
    { id: "user", options: user },
  ];
  return groups.filter((g) => g.options.length > 0);
}

/** 후보에 없으면(앱 밝기를 따르던 옛 `dynamic` 키) 빈 글자 */
export function termThemeName(groups: readonly TermThemeGroup[], key: string): string {
  for (const g of groups) for (const o of g.options) if (o.key === key) return o.label;
  return "";
}

export interface McpViewRow {
  name: string;
  /** 실리는 에이전트의 표시 이름(대상 칩과 같은 순서) */
  agents: string[];
  enabled: boolean;
}

/** `projectId === null` 은 앱 전체 */
export interface McpViewGroup {
  projectId: string | null;
  rows: McpViewRow[];
}

/**
 * 범위별로 묶는다 — `ordered` 는 데스크톱 목록과 같은 순서(`sortForDisplay`)로 받는다. 값(env · 헤더 · 명령 · 주소)은 싣지 않는다.
 * `targets` 는 외부 서버 대상 칩의 에이전트 — 서버가 고른 id 중 대상에 없는 것은 데스크톱 칩처럼 보이지 않는다.
 */
export function mcpGroups(
  ordered: readonly AiMcpServer[],
  targets: readonly { id: string; display: string }[],
  defaultAgents: readonly string[],
): McpViewGroup[] {
  const groups: McpViewGroup[] = [];
  for (const server of ordered) {
    const projectId = server.project_id ?? null;
    let group = groups.at(-1);
    if (!group || group.projectId !== projectId) {
      group = { projectId, rows: [] };
      groups.push(group);
    }
    const picked = server.agents ?? defaultAgents;
    group.rows.push({
      name: server.name,
      agents: targets.filter((tg) => picked.includes(tg.id)).map((tg) => tg.display),
      enabled: server.enabled,
    });
  }
  return groups;
}

/** 올해면 `MM-DD`, 아니면 `YYYY-MM-DD`(지역 시각). 읽지 못하면 빈 글자 */
export function pairedDay(stamp: string, now: Date): string {
  const at = new Date(stamp);
  if (!Number.isFinite(at.getTime())) return "";
  const mm = String(at.getMonth() + 1).padStart(2, "0");
  const dd = String(at.getDate()).padStart(2, "0");
  return at.getFullYear() === now.getFullYear() ? `${mm}-${dd}` : `${at.getFullYear()}-${mm}-${dd}`;
}

/** 폰 보안 관문 카드의 설명 — 메인 PC 문구를 쓰되, 누가 열 수 있는지 말하는 nomaster 만 "이 PC 의 내 계정" 대신 "이 기기를 쥔 사람" */
export const MOBILE_GATE_NOTE: Readonly<Record<VaultGateKind, Key>> = {
  ...VAULT_GATE_NOTE,
  nomaster: "app.mobile.settings.gate.nomaster",
};

/** 이 기기를 맨 앞으로 — 나머지는 원래 순서. 이 기기가 없으면 원래 순서의 사본 */
export function thisDeviceFirst<T extends { id: string }>(devices: readonly T[], thisId: string | null): T[] {
  const mine = thisId === null ? -1 : devices.findIndex((d) => d.id === thisId);
  if (mine <= 0) return [...devices];
  return [devices[mine], ...devices.slice(0, mine), ...devices.slice(mine + 1)];
}

/**
 * 고르지 않은 간격의 단계에서 한 칸 — 단계에 없는 값(파일에 손으로 적은 값)은 그 값 너머 첫 단계로 간다. 끝이면 `null`.
 */
export function stepAlong(steps: readonly number[], value: number, by: -1 | 1): number | null {
  const next = by > 0 ? steps.find((s) => s > value) : [...steps].reverse().find((s) => s < value);
  return next ?? null;
}
