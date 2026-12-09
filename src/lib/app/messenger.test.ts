import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveMessengerRules } from "$lib/messenger-notify";

const state = vi.hoisted(() => ({ settings: { messenger: null as unknown } }));

vi.mock("$lib/ipc", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/settings.svelte.js", () => ({ settings: state.settings }));
vi.mock("$lib/app/instance", () => ({ APP_TITLE: "Aynx" }));

import { invoke } from "$lib/ipc";
import { messengerAgent, type MessengerAgentInput } from "./messenger";

const base: Omit<MessengerAgentInput, "kind" | "paneId"> = {
  stream: "ct-x",
  label: "proj",
  turnMs: 120_000,
  tools: null,
  files: null,
  conversation: { agent: "codex", id: "conv-1" },
};
const sends = () =>
  vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "messenger_send").map(([, a]) => a as Record<string, unknown>);

afterEach(() => vi.mocked(invoke).mockClear());

describe("messengerAgent — 실패 종류", () => {
  it("failed → 등급 failed · 실패 문구 · 와이어 kind 와 대화 event 는 stop", async () => {
    state.settings.messenger = resolveMessengerRules({ when: "always", telegram: true });
    messengerAgent({ ...base, paneId: "p-fail", kind: "failed" });
    await vi.waitFor(() => expect(sends()).toHaveLength(1));
    const [s] = sends();
    expect(s.kind).toBe("stop");
    expect(s.stream).toBe("ct-x");
    expect(s.conversation).toEqual({ agent: "codex", id: "conv-1", event: "stop" });
    expect(s.message).toMatchObject({ grade: "failed", event: "app.messenger.agent.failed", label: "proj" });
  });

  it("failed 는 agent-stop 규칙을 따른다 — 끄면 · 1분 미만이면 안 간다", async () => {
    state.settings.messenger = resolveMessengerRules({ when: "always", telegram: true, agent_stop: false });
    messengerAgent({ ...base, paneId: "p-off", kind: "failed" });
    state.settings.messenger = resolveMessengerRules({ when: "always", telegram: true });
    messengerAgent({ ...base, paneId: "p-short", kind: "failed", turnMs: 5_000 });
    await Promise.resolve();
    await Promise.resolve();
    expect(sends()).toEqual([]);
  });

  it("터미널 타일의 stop · permission 은 그대로(등급 done · action · 와이어 같은 값)", async () => {
    state.settings.messenger = resolveMessengerRules({ when: "always", telegram: true });
    messengerAgent({ ...base, paneId: "p-term", stream: "pane-1", kind: "stop" });
    messengerAgent({ ...base, paneId: "p-term", stream: "pane-1", kind: "permission", turnMs: null });
    await vi.waitFor(() => expect(sends()).toHaveLength(2));
    const [stop, perm] = sends();
    expect(stop).toMatchObject({ kind: "stop", conversation: { event: "stop" }, message: { grade: "done", event: "app.messenger.agent.stop" } });
    expect(perm).toMatchObject({ kind: "permission", conversation: { event: "permission" }, message: { grade: "action", event: "app.messenger.agent.permission" } });
  });

  it("사건 열쇠는 eventKey 로 실린다 · 없으면 null", async () => {
    state.settings.messenger = resolveMessengerRules({ when: "always", telegram: true });
    messengerAgent({ ...base, paneId: "p-key", stream: "pane-2", kind: "stop", eventKey: "41" });
    messengerAgent({ ...base, paneId: "p-nokey", stream: "pane-3", kind: "stop" });
    await vi.waitFor(() => expect(sends()).toHaveLength(2));
    expect(sends().map((s) => [s.stream, s.eventKey])).toEqual([
      ["pane-2", "41"],
      ["pane-3", null],
    ]);
  });
});
