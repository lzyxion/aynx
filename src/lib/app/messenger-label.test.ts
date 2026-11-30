import { describe, expect, it, vi } from "vitest";
import type { PaneSpec } from "$lib/session";

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/tabs.svelte.js", () => ({ tabOfPane: () => null }));
vi.mock("$lib/app/titles.svelte.js", () => ({ displayTabTitle: () => "" }));
vi.mock("$lib/app/project-list.svelte.js", () => ({ projects: () => [] }));
vi.mock("$lib/app/worktrees.svelte.js", () => ({ worktreesOf: () => null }));
vi.mock("$lib/app/agent-turn", () => ({
  localFolderOf: (p: PaneSpec) => (p.kind === "local" ? (p.cwd ?? null) : null),
}));

import { bridgeLabel } from "./messenger-label";

const chat = (cwd: string) => ({ id: "pc", kind: "chat", chat: { chatId: "ct-x", cli: "claude", model: "", effort: "", cwd } }) as unknown as PaneSpec;

describe("bridgeLabel — 채팅 잎", () => {
  it("폴더는 명세 cwd — 터미널 타일과 같은 꼴(에이전트 · 폴더 이름)", () => {
    const local = { id: "pl", kind: "local", cwd: "C:/src/proj" } as unknown as PaneSpec;
    expect(bridgeLabel(chat("C:/src/proj"), "Claude Code")).toBe(bridgeLabel(local, "Claude Code"));
    expect(bridgeLabel(chat("C:\\src\\proj\\"), "Claude Code")).toBe("Claude Code · proj");
  });

  it("홈(\"\")이면 에이전트 이름만", () => {
    expect(bridgeLabel(chat(""), "Codex")).toBe("Codex");
  });
});
