import type { PaneKind } from "$lib/session/spec";
import { chatTileCliOk } from "./spec";

export interface TileSwitchInput {
  kind: PaneKind;
  cli: string | null;
  conv: string | null;
  busy: boolean;
  enabled: boolean;
}

export function tileSwitchState({ kind, cli, conv, busy, enabled }: TileSwitchInput) {
  if (!enabled || (kind !== "local" && kind !== "chat") || !chatTileCliOk(cli)) return "hidden";
  if (busy) return "busy";
  return conv ? "ok" : "missing";
}

export type TileSwitchState = ReturnType<typeof tileSwitchState>;

export const SWITCH_REFUSAL_KEYS = {
  "switch-busy": "pane.switch.busy",
  "switch-missing": "pane.switch.missing",
  "switch-setting": "pane.switch.setting",
  "switch-unavailable": "pane.switch.unavailable",
  "switch-changed": "pane.switch.changed",
  "switch-close-failed": "pane.switch.closeFailed",
  "switch-failed": "pane.switch.failed",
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
