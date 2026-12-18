import type { PaneKind, Tr } from "$lib/session/spec";
import { chatTileCliOk, chatTileRemoteCli } from "./spec";

export interface TileSwitchInput {
  kind: PaneKind;
  cli: string | null;
  conv: string | null;
  busy: boolean;
  enabled: boolean;
  /** 원격 채팅 타일 — SSH 타일은 늘 원격이다. 원격은 Claude · Codex 만 */
  remote?: boolean;
}

/** 글자를 적어 둔다 — 추론한 반환(넓어지는 글자)이면 객체 칸에 넣을 때 string 으로 넓어진다 */
export type TileSwitchState = "hidden" | "busy" | "ok" | "missing";

export function tileSwitchState({ kind, cli, conv, busy, enabled, remote }: TileSwitchInput): TileSwitchState {
  const onHost = remote === true || kind === "ssh";
  if (!enabled || (kind !== "local" && kind !== "chat" && kind !== "ssh") || !(onHost ? chatTileRemoteCli(cli) : chatTileCliOk(cli))) return "hidden";
  if (busy) return "busy";
  return conv ? "ok" : "missing";
}


export const SWITCH_REFUSAL_KEYS = {
  "switch-busy": "pane.switch.busy",
  "switch-missing": "pane.switch.missing",
  "switch-setting": "pane.switch.setting",
  "switch-unavailable": "pane.switch.unavailable",
  "switch-changed": "pane.switch.changed",
  "switch-close-failed": "pane.switch.closeFailed",
  "switch-failed": "pane.switch.failed",
  "switch-tmux-check": "pane.switch.tmuxCheck",
  "switch-tmux-name": "pane.switch.tmuxName",
  "switch-tmux-home": "pane.switch.tmuxHome",
} as const;

export type SwitchRefusal = keyof typeof SWITCH_REFUSAL_KEYS;

export function isSwitchRefusal(r: string): r is SwitchRefusal {
  return Object.hasOwn(SWITCH_REFUSAL_KEYS, r);
}

export function switchRefusal(state: TileSwitchState, input?: TileSwitchInput): SwitchRefusal | null {
  switch (state) {
    case "busy": return "switch-busy";
    case "missing": return "switch-missing";
    case "hidden":
      return input && !input.enabled ? "switch-setting" : "switch-unavailable";
    case "ok": return null;
  }
}

export function switchReasonKey(state: TileSwitchState, input?: TileSwitchInput) {
  const reason = switchRefusal(state, input);
  return reason ? SWITCH_REFUSAL_KEYS[reason] : null;
}

/** Rust `tmux_runs::SwitchFacts` — 원격 터미널 → 채팅 전환의 tmux 재료 */
export interface TmuxSwitchFacts {
  checked: boolean;
  found: boolean;
  /** 앱 장부에 있다(앱이 만든 세션) */
  owned: boolean;
  killable: boolean;
  attached: number;
  windows: number;
  /** 이 세션에 붙은 이 앱 타일 수(이 타일 포함) */
  appTiles: number;
}

/**
 * tmux 안의 TUI 는 세션을 끝내야 멈춘다(PTY 에 키를 보내지 않는다 — 전문 4).
 * `end` = 묻지 않고 끝냄(앱이 만든 세션 · 붙은 것은 이 타일 하나 · 창 하나) · `ask` = 사람 확인 뒤 · `gone` = 서버에 없어 끝낼 것이 없음.
 */
export type TmuxSwitchPlan = "end" | "ask" | "gone" | "switch-tmux-check" | "switch-tmux-name";

export function tmuxSwitchPlan(f: TmuxSwitchFacts | null): TmuxSwitchPlan {
  if (!f || !f.checked) return "switch-tmux-check";
  if (!f.found) return "gone";
  if (!f.killable) return "switch-tmux-name";
  return f.owned && f.attached === 1 && f.appTiles <= 1 && f.windows === 1 ? "end" : "ask";
}

/** `ask` 의 확인 글 — 이 타일 몫(클라이언트 1 · 앱 타일 1)은 빼고 센다 */
export function tmuxSwitchPrompt(
  name: string,
  f: TmuxSwitchFacts,
  tr: Tr,
): { title: string; body: string; okLabel: string; points: string[] } {
  const rest = Math.max(0, f.attached - 1);
  const mine = Math.min(rest, Math.max(0, f.appTiles - 1));
  const others = rest - mine;
  const points: string[] = [];
  if (!f.owned) points.push(tr("pane.switch.tmux.notApp"));
  if (mine > 0) points.push(tr("pane.tmux.kill.appTiles", { n: mine }));
  if (others > 0) points.push(tr("pane.tmux.kill.others", { n: others }));
  points.push(tr("pane.tmux.kill.windows", { n: f.windows }));
  return {
    title: tr("pane.switch.toChat"),
    body: tr("pane.switch.tmux.body", { name }),
    okLabel: tr("pane.switch.tmux.ok"),
    points,
  };
}
