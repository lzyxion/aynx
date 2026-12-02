import { beforeEach, describe, expect, it, vi } from "vitest";

// 모듈 상태 — 컴파일러 없이 평범한 값으로(`app/app-icons.test.ts` 와 같은 관례).
vi.hoisted(() => {
  const state = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(state, { raw: state }));
});
const picked = vi.hoisted(() => ({ aiIconStyle: "avatar", aiAvatarClaude: "claude", aiAvatarCodex: "gpt", aiAvatarAgy: "gemini" }));
vi.mock("$lib/settings/model/store.svelte.js", () => ({ settings: picked }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/ipc", () => ({ invoke: vi.fn(async () => null) }));

import { avatarLibrary, avatarSrc, cliAvatarId, cliAvatarSrc } from "./avatars.svelte.js";

describe("CLI 별 아바타", () => {
  beforeEach(() => {
    Object.assign(picked, { aiAvatarClaude: "claude", aiAvatarCodex: "gpt", aiAvatarAgy: "gemini" });
    avatarLibrary.list = [];
  });

  it("기본 = claude · gpt · gemini", () => {
    expect(cliAvatarId("claude")).toBe("claude");
    expect(cliAvatarId("codex")).toBe("gpt");
    expect(cliAvatarId("agy")).toBe("gemini");
    expect(cliAvatarSrc("agy")).toBe(avatarSrc("gemini"));
  });

  it("CLI 마다 자기 칸을 읽는다", () => {
    Object.assign(picked, { aiAvatarClaude: "grok", aiAvatarCodex: "claude", aiAvatarAgy: "user-0123456789ab" });
    avatarLibrary.list = [{ id: "user-0123456789ab", src: "data:image/png;base64,AA" }];
    expect(cliAvatarId("claude")).toBe("grok");
    expect(cliAvatarId("codex")).toBe("claude");
    expect(cliAvatarId("agy")).toBe("user-0123456789ab");
    expect(cliAvatarSrc("agy")).toBe("data:image/png;base64,AA");
  });

  it("지운 그림 · 모르는 값은 그 CLI 의 기본으로 접는다", () => {
    Object.assign(picked, { aiAvatarClaude: "luna", aiAvatarCodex: "user-0123456789ab", aiAvatarAgy: "user-0123456789ab" });
    expect(cliAvatarId("claude")).toBe("claude");
    expect(cliAvatarId("codex")).toBe("gpt");
    expect(cliAvatarId("agy")).toBe("gemini");
    picked.aiAvatarAgy = "luna";
    expect(cliAvatarId("agy")).toBe("gemini");
  });

  it("모르는 CLI 는 얼굴이 없다", () => {
    expect(cliAvatarSrc("gemini")).toBeNull();
    expect(cliAvatarSrc(null)).toBeNull();
  });
});
