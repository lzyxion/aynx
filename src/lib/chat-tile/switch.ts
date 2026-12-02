import type { PaneKind } from "$lib/session/spec";

export interface TileSwitchInput {
  kind: PaneKind;
  cli: string | null;
  conv: string | null;
  busy: boolean;
  enabled: boolean;
  remote: boolean;
}

export function tileSwitchState({ kind, cli, conv, busy, enabled, remote }: TileSwitchInput) {
  if (!enabled || remote || (kind !== "local" && kind !== "chat") || (cli !== "claude" && cli !== "codex")) return "hidden";
  if (busy) return "busy";
  return conv ? "ok" : "missing";
}

export type TileSwitchState = ReturnType<typeof tileSwitchState>;

export function switchReasonKey(state: TileSwitchState, input?: TileSwitchInput) {
  switch (state) {
    case "busy": return "pane.switch.busy";
    case "missing": return "pane.switch.missing";
    case "hidden":
      if (input?.remote) return "pane.switch.localWindow";
      if (input && !input.enabled) return "pane.switch.setting";
      return "pane.switch.unavailable";
    case "ok": return null;
  }
}
