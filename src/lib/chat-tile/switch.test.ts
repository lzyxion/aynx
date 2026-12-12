import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translate } from "$lib/i18n/dict";
import type { Tr } from "$lib/session/spec";
import { switchReasonKey, tileSwitchState, tmuxSwitchPlan, tmuxSwitchPrompt, type TileSwitchInput, type TmuxSwitchFacts } from "./switch";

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

it.each(["doc", "start", "query"] as const)("%s 타일은 숨긴다", (kind) => {
  expect(tileSwitchState({ ...ready, kind })).toBe("hidden");
});

describe.each([
  ["원격 SSH", { kind: "ssh" as const }],
  ["원격 채팅", { kind: "chat" as const, remote: true }],
])("%s 타일의 같은 대화 전환", (_, at) => {
  const tile = { ...ready, ...at };
  it.each(["claude", "codex"])("%s 는 쉬는 대화를 이어 간다", (cli) => {
    expect(tileSwitchState({ ...tile, cli })).toBe("ok");
  });
  it("원격에는 agy 가 없다", () => {
    expect(tileSwitchState({ ...tile, cli: "agy" })).toBe("hidden");
    expect(switchReasonKey("hidden", { ...tile, cli: "agy" })).toBe("pane.switch.unavailable");
  });
  it("일하는 중 · 대화 없음은 로컬과 같은 이유로 막는다", () => {
    expect(switchReasonKey(tileSwitchState({ ...tile, busy: true }))).toBe("pane.switch.busy");
    expect(switchReasonKey(tileSwitchState({ ...tile, conv: null }))).toBe("pane.switch.missing");
    expect(tileSwitchState({ ...tile, enabled: false })).toBe("hidden");
  });
});

describe("tmux 세션의 전환 판정", () => {
  const mine: TmuxSwitchFacts = { checked: true, found: true, owned: true, killable: true, attached: 1, windows: 1, appTiles: 1 };
  it("앱이 만든 세션 · 이 타일 하나 · 창 하나면 묻지 않고 끝낸다", () => {
    expect(tmuxSwitchPlan(mine)).toBe("end");
  });
  it.each([
    ["사람이 만든 세션", { owned: false }],
    ["다른 클라이언트", { attached: 2 }],
    ["이 앱의 다른 타일", { attached: 2, appTiles: 2 }],
    ["창이 더 있음", { windows: 2 }],
    ["붙은 클라이언트를 모름", { attached: 0 }],
  ])("%s 이면 사람에게 묻는다", (_, patch) => {
    expect(tmuxSwitchPlan({ ...mine, ...patch })).toBe("ask");
  });
  it("확인하지 못했으면 거절하고, 서버에 없으면 끌 것이 없다", () => {
    expect(tmuxSwitchPlan(null)).toBe("switch-tmux-check");
    expect(tmuxSwitchPlan({ ...mine, checked: false })).toBe("switch-tmux-check");
    expect(tmuxSwitchPlan({ ...mine, found: false, owned: false })).toBe("gone");
  });
  it("앱이 끌 수 없는 이름은 묻기 전에 거절한다", () => {
    expect(tmuxSwitchPlan({ ...mine, killable: false })).toBe("switch-tmux-name");
    expect(tmuxSwitchPlan({ ...mine, killable: false, owned: false, windows: 3 })).toBe("switch-tmux-name");
  });
  it("확인 글은 이 타일 몫을 빼고 센다", () => {
    const ko: Tr = (key, params) => translate("ko", key, params);
    const p = tmuxSwitchPrompt("work", { ...mine, owned: false, attached: 3, appTiles: 2, windows: 2 }, ko);
    expect(p.title).toBe(ko("pane.switch.toChat"));
    expect(p.body).toBe(ko("pane.switch.tmux.body", { name: "work" }));
    expect(p.okLabel).toBe(ko("pane.switch.tmux.ok"));
    expect(p.points).toEqual([
      ko("pane.switch.tmux.notApp"),
      ko("pane.tmux.kill.appTiles", { n: 1 }),
      ko("pane.tmux.kill.others", { n: 1 }),
      ko("pane.tmux.kill.windows", { n: 2 }),
    ]);
    expect(tmuxSwitchPrompt("aynx-1", { ...mine, windows: 2 }, ko).points).toEqual([ko("pane.tmux.kill.windows", { n: 2 })]);
  });
});

// 전문 4 — 전환은 TUI 를 끝내려고 PTY 에 아무것도 쓰지 않는다. tmux 는 사람 끄기 단추와 같은 `killTmuxSession`(Rust 고정 조립) 하나다.
it("전환 몸은 PTY 쓰기 · tmux 키 · 원시 명령 길을 부르지 않는다", () => {
  const src = readFileSync(fileURLToPath(new URL("../app/tile-switch.svelte.ts", import.meta.url)), "utf8");
  for (const bad of ["writeSession", "write_session", "switchTmuxSession", "send-keys", "ssh_exec", "invoke("]) {
    expect(src).not.toContain(bad);
  }
  expect(src.match(/killTmuxSession\(/g)?.length).toBe(1);
});
