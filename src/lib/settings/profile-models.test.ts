import { describe, expect, it, vi } from "vitest";

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
import { EFFORTS } from "$lib/orchestration/config";
import { profileLists, type ProfilePick } from "./profile-models.svelte";

const pick = (p: Partial<ProfilePick>): ProfilePick => ({ cli: "claude", model: "", effort: "", saved: "", ...p });
const CODEX = {
  configured: "gpt-6.3-astra",
  models: ["gpt-6.3-astra", "gpt-6-luna"],
  levels: {
    "gpt-6.3-astra": { levels: ["low", "max", "ultra", "persistent"], default: "low" },
    "gpt-6-luna": { levels: ["low", "max"], default: "low" },
  },
};

describe("캐릭터 · 스웜 워커의 모델 · 강도 목록", () => {
  it("Claude — CLI 가 알린 목록 · `default` 별칭은 뺀다", () => {
    const known = { models: ["default", "sonnet", "opus", "claude-haiku-4-5"], efforts: { "": ["low", "max"], opus: ["high"], "claude-haiku-4-5": [] } };
    expect(profileLists(pick({}), known, null)).toEqual({ models: ["opus", "sonnet", "claude-haiku-4-5"], efforts: ["", "low", "max"] });
    expect(profileLists(pick({ model: "opus" }), known, null).efforts).toEqual(["", "high"]);
    expect(profileLists(pick({ model: "claude-haiku-4-5" }), known, null).efforts).toEqual([""]);
  });

  it("Codex — 캐시 파일이 기억보다 먼저 · 모델마다 그 모델의 강도", () => {
    const stale = { models: ["gpt-5"], efforts: { "": ["low"], "gpt-5": ["low"] } };
    const at = (model: string) => profileLists(pick({ cli: "codex", model }), stale, CODEX);
    expect(at("").models).toEqual(["gpt-6.3-astra", "gpt-6-luna"]);
    expect(at("").efforts).toEqual(["", "low", "max", "ultra", "persistent"]);
    expect(at("gpt-6-luna").efforts).toEqual(["", "low", "max"]);
  });

  it("Codex — 캐시가 비면 기억한 목록", () => {
    const known = { models: ["gpt-6-sol"], efforts: { "gpt-6-sol": ["low", "ultra"] } };
    const v = profileLists(pick({ cli: "codex", model: "gpt-6-sol" }), known, { configured: null, models: [] });
    expect(v).toEqual({ models: ["gpt-6-sol"], efforts: ["", "low", "ultra"] });
  });

  it("아무것도 모르면 내장 표", () => {
    expect(profileLists(pick({}), null, null)).toEqual({ models: ["fable", "opus", "sonnet", "haiku"], efforts: [...EFFORTS.claude] });
  });

  it("저장된 모델 · 강도는 목록 밖이어도 보이고, 치는 중인 글은 목록에 넣지 않는다", () => {
    const v = profileLists(pick({ cli: "codex", saved: "gpt-old", model: "gp", effort: "minimal" }), null, CODEX);
    expect(v.models).toContain("gpt-old");
    expect(v.models).not.toContain("gp");
    expect(v.efforts.slice(0, 2)).toEqual(["", "minimal"]);
  });
});
