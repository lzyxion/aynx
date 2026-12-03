import { describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";

vi.mock("$lib/settings.svelte.js", () => ({ settings: { current: { keybindings: {} } } }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (k: string) => k }));
vi.mock("$lib/app/ask-ai.svelte.js", () => ({ askAiAboutLastBlock: vi.fn() }));

import { attachKeyHandler, type KeyHost } from "./key-handlers";

function setup(overrides: Partial<KeyHost> = {}) {
  let handler!: (ev: KeyboardEvent) => boolean;
  const term = {
    attachCustomKeyEventHandler(fn: (ev: KeyboardEvent) => boolean) {
      handler = fn;
    },
  } as unknown as Terminal;
  const host: KeyHost = {
    paneId: "pane-1",
    screenOnly: false,
    deadState: () => ({ connecting: false }),
    ended: { note: null },
    reconnectEnded: vi.fn(async () => {}),
    connectDeferred: vi.fn(async () => {}),
    onclose: vi.fn(),
    handleSuggestKeys: () => false,
    commands: { jump: () => false, copyOutput: async () => ({ ok: true }) as never },
    showNote: vi.fn(),
    sendInput: vi.fn(),
    ...overrides,
  };
  attachKeyHandler(term, host);
  return { handler, host };
}

function keyEvent(code: string, opts: { ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean; repeat?: boolean } = {}) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const ev = {
    type: "keydown",
    code,
    keyCode: 0,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    defaultPrevented: false,
    preventDefault: () => {
      ev.defaultPrevented = true;
      preventDefault();
    },
    stopPropagation,
    ...opts,
  };
  return { ev: ev as unknown as KeyboardEvent, preventDefault, stopPropagation };
}

describe("attachKeyHandler — 죽은 타일 Ctrl+D · Enter 전파 차단", () => {
  it("죽은 타일의 Ctrl+D 는 타일을 한 번만 닫고 전파를 끊어 형제 타일(채팅 등)을 함께 닫지 않는다", () => {
    const { handler, host } = setup();
    const { ev, preventDefault, stopPropagation } = keyEvent("KeyD", { ctrlKey: true });

    expect(handler(ev)).toBe(false);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(host.onclose).toHaveBeenCalledOnce();
  });

  it("죽은 타일의 Ctrl+D 반복 입력(repeat)은 닫기를 다시 부르지 않고 전파만 끊는다", () => {
    const { handler, host } = setup();
    const { ev, preventDefault, stopPropagation } = keyEvent("KeyD", { ctrlKey: true, repeat: true });

    expect(handler(ev)).toBe(false);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(host.onclose).not.toHaveBeenCalled();
  });

  it("살아 있는 세션의 Ctrl+D 는 셸 EOF 로 그대로 넘긴다", () => {
    const { handler, host } = setup({ deadState: () => null, ended: null });
    const { ev, preventDefault, stopPropagation } = keyEvent("KeyD", { ctrlKey: true });

    expect(handler(ev)).toBe(true);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
    expect(host.onclose).not.toHaveBeenCalled();
  });

  it("죽은 타일의 Enter 는 재접속하고 전파를 끊으며 반복 입력은 무시한다", () => {
    const { handler, host } = setup();
    const first = keyEvent("Enter");
    expect(handler(first.ev)).toBe(false);
    expect(first.preventDefault).toHaveBeenCalledOnce();
    expect(first.stopPropagation).toHaveBeenCalledOnce();
    expect(host.reconnectEnded).toHaveBeenCalledOnce();

    const repeated = keyEvent("Enter", { repeat: true });
    expect(handler(repeated.ev)).toBe(false);
    expect(repeated.preventDefault).toHaveBeenCalledOnce();
    expect(repeated.stopPropagation).toHaveBeenCalledOnce();
    expect(host.reconnectEnded).toHaveBeenCalledOnce();
  });
});
