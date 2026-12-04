import { describe, expect, it } from "vitest";
import { switchReasonKey, tileSwitchState, type TileSwitchInput } from "./switch";

const ready: TileSwitchInput = { kind: "local", cli: "claude", conv: "conversation", busy: false, enabled: true };

describe.each(["local", "chat"] as const)("%s 대화 전환", (kind) => {
  const tile = { ...ready, kind };
  it.each(["claude", "codex", "agy"])("%s의 쉬는 대화를 이어 간다", (cli) => {
    expect(tileSwitchState({ ...tile, cli })).toBe("ok");
  });
  it("일하는 중이면 대화 확인보다 먼저 막는다", () => {
    expect(tileSwitchState({ ...tile, busy: true, conv: null })).toBe("busy");
    expect(tileSwitchState({ ...tile, busy: true })).toBe("busy");
    expect(tileSwitchState({ ...tile, conv: null })).toBe("missing");
  });
  it("설정 끔 · 지원하지 않는 CLI 는 숨긴다", () => {
    expect(tileSwitchState({ ...tile, enabled: false })).toBe("hidden");
    expect(tileSwitchState({ ...tile, cli: "gemini" })).toBe("hidden");
    expect(tileSwitchState({ ...tile, cli: null })).toBe("hidden");
  });
});

it("막힌 이유를 헤더와 요청 안내가 같은 문구로 보여 준다", () => {
  expect(switchReasonKey("hidden", { ...ready, enabled: false })).toBe("pane.switch.setting");
  expect(switchReasonKey("hidden", { ...ready, cli: null })).toBe("pane.switch.unavailable");
  expect(switchReasonKey("busy")).toBe("pane.switch.busy");
  expect(switchReasonKey("missing")).toBe("pane.switch.missing");
});

it.each(["ssh", "doc", "start"] as const)("%s 타일은 숨긴다", (kind) => {
  expect(tileSwitchState({ ...ready, kind })).toBe("hidden");
});
