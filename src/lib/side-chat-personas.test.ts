import { describe, expect, it, vi } from "vitest";
import { invoke } from "$lib/ipc";
import {
  blankPersona, iconAfterCliChange, listPersonas, personaDirty, personaFormError,
  personaIconChoices, removePersona, savePersona, seedPersonaPayload, seedPersonas,
} from "./side-chat-personas";

vi.mock("$lib/ipc", () => ({ invoke: vi.fn(), isRemote: false }));

const original = { ...blankPersona(), id: "p-abcdef01", name: "Alpha" };

describe("사이드 채팅 캐릭터", () => {
  it("빈 폼에는 권한이 없고 이름은 필수다", () => {
    expect(blankPersona()).toEqual({
      name: "", icon: "claude", roleTag: "", cli: "claude", model: "", effort: "", persona: "", defaultAssistant: false,
    });
    expect(personaFormError(blankPersona())).toBe("settings.personas.error.name");
    expect(personaDirty(blankPersona(), null)).toBe(true);
  });

  it("이름과 역할은 글자 수를 세고 제어 문자를 거절한다", () => {
    expect(personaFormError({ ...original, name: "🧑".repeat(40), roleTag: "한".repeat(32) })).toBeNull();
    for (const name of ["   ", "x\n", "x\u0085y", "한".repeat(41)]) {
      expect(personaFormError({ ...original, name })).toBe("settings.personas.error.name");
    }
    for (const roleTag of ["a\t", "한".repeat(33)]) {
      expect(personaFormError({ ...original, roleTag })).toBe("settings.personas.error.role");
    }
  });

  it("본인을 뺀 멘션 이름은 대소문자와 앞뒤 공백을 무시해도 유일하다", () => {
    const form = { ...original, name: " ALPHA " };
    expect(personaFormError(form, [original])).toBeNull();
    expect(personaFormError({ ...form, id: undefined }, [original])).toBe("settings.personas.error.duplicate");
  });

  it("지침은 UTF-8로 8192바이트까지이고 NUL을 받지 않는다", () => {
    const persona = "한".repeat(2730) + "ab";
    expect(personaFormError({ ...original, persona })).toBeNull();
    for (const value of [persona + "a", "a\0b"]) {
      expect(personaFormError({ ...original, persona: value })).toBe("settings.personas.error.persona");
    }
  });

  it("CLI별 강도와 모델 꼴을 검사한다", () => {
    expect(personaFormError({ ...original, model: "opus", effort: "max" })).toBeNull();
    expect(personaFormError({ ...original, model: "bad model" })).toBe("settings.personas.error.model");
    expect(personaFormError({ ...original, cli: "agy", effort: "x y" })).toBe("settings.personas.error.model");
  });

  it("사용자 그림과 내장 그림을 함께 쓰고 직접 고른 그림은 유지한다", () => {
    const icons = personaIconChoices([{ id: "user-0123456789ab" }]);
    expect(icons).toEqual(["claude", "codex", "gpt", "gemini", "grok", "user:0123456789ab"]);
    for (const icon of icons) expect(personaFormError({ ...original, icon })).toBeNull();
    for (const icon of ["user-0123456789ab", "user:0123456789AB", "../gpt"]) {
      expect(personaFormError({ ...original, icon })).toBe("settings.personas.error.icon");
    }
    expect(iconAfterCliChange("gpt", "codex", "agy", false)).toBe("gemini");
    expect(iconAfterCliChange("claude", "claude", "codex", true)).toBe("claude");
  });

  it("공백과 줄끝만 달라지면 그대로이고 역할과 기본 표시도 비교한다", () => {
    const before = { ...original, persona: "a\r\nb" };
    expect(personaDirty({ ...before, name: " Alpha ", persona: "a\nb" }, before)).toBe(false);
    expect(personaDirty({ ...before, defaultAssistant: true }, before)).toBe(true);
    expect(personaDirty({ ...before, roleTag: "총괄" }, before)).toBe(true);
  });

  it("화면 언어로 기본 이름을 짓고 명령 인자를 맞춘다", async () => {
    const names = seedPersonaPayload((key) => key.endsWith(".assistant") ? "총괄" : "리뷰어");
    expect(names).toEqual({ assistant: "총괄", reviewer: "리뷰어" });
    await listPersonas();
    await seedPersonas(names);
    await savePersona(original);
    await removePersona(original.id);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["side_chat_personas_list"],
      ["side_chat_personas_seed", { names }],
      ["side_chat_persona_set", { input: original }],
      ["side_chat_persona_remove", { id: original.id }],
    ]);
  });
});
