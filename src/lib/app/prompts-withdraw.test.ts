import { beforeEach, describe, expect, it, vi } from "vitest";

// 룬 모듈을 그대로 부른다 — 반응성 대신 줄의 순서 · 답 · 입력 칸만 본다
const focus = vi.hoisted(() => {
  vi.stubGlobal("$state", <T>(value: T) => value);
  return { remember: vi.fn(), back: vi.fn() };
});
vi.mock("$lib/app/focus-return.svelte.js", () => ({ rememberFocusOrigin: focus.remember, returnFocus: focus.back }));

import type { HostKeyPrompt, PassphrasePrompt, PasswordPrompt } from "$lib/session";
import {
  answerHostKey,
  confirmHostKey,
  hostKeyPrompt,
  passphrasePrompt,
  passwordPrompt,
  pp,
  promptPassphrase,
  promptPassword,
  pw,
  resolvePassphrase,
  resolvePassword,
} from "./prompts.svelte.js";

const pwAsk = (name: string) => ({ alias: name }) as unknown as PasswordPrompt;

describe("물은 타일이 닫히면 그 물음 창을 거둔다(12-04)", () => {
  beforeEach(() => {
    while (passwordPrompt()) resolvePassword(null);
    while (passphrasePrompt()) resolvePassphrase(null);
    while (hostKeyPrompt()) answerHostKey("reject");
    focus.back.mockClear();
  });

  it("보이는 비밀번호 창 — 끊으면 null 로 답하고 입력 칸을 비우고 다음 칸이 앞으로 온다", async () => {
    const ac = new AbortController();
    const first = promptPassword(pwAsk("a"), ac.signal);
    const second = promptPassword(pwAsk("b"));
    pw.value = "typed";
    pw.save = true;
    ac.abort();
    await expect(first).resolves.toBeNull();
    expect(passwordPrompt()).toEqual(pwAsk("b"));
    expect([pw.value, pw.save]).toEqual(["", false]);
    expect(focus.back).not.toHaveBeenCalled();
    resolvePassword("x");
    await expect(second).resolves.toBe("x");
  });

  it("뒤에 줄 선 칸 — 빼기만 하고 보이는 창 · 입력은 그대로", async () => {
    const ac = new AbortController();
    const head = promptPassword(pwAsk("a"));
    const queued = promptPassword(pwAsk("b"), ac.signal);
    pw.value = "typing";
    ac.abort();
    await expect(queued).resolves.toBeNull();
    expect(passwordPrompt()).toEqual(pwAsk("a"));
    expect(pw.value).toBe("typing");
    resolvePassword("ok");
    await expect(head).resolves.toBe("ok");
    expect(passwordPrompt()).toBeNull();
  });

  it("마지막 칸을 빼면 포커스를 되돌린다 · 이미 답한 뒤 끊어도 아무 일 없다", async () => {
    const ac = new AbortController();
    const only = promptPassword(pwAsk("a"), ac.signal);
    ac.abort();
    await expect(only).resolves.toBeNull();
    expect(focus.back).toHaveBeenCalledTimes(1);

    const ac2 = new AbortController();
    const answered = promptPassword(pwAsk("c"), ac2.signal);
    const other = promptPassword(pwAsk("d"));
    resolvePassword("v");
    await expect(answered).resolves.toBe("v");
    ac2.abort();
    expect(passwordPrompt()).toEqual(pwAsk("d"));
    resolvePassword(null);
    await expect(other).resolves.toBeNull();
  });

  it("호스트 키는 거부 · 암호구는 null 로 답한다", async () => {
    const ac = new AbortController();
    const key = confirmHostKey({ alias: "h" } as unknown as HostKeyPrompt, ac.signal);
    const phrase = promptPassphrase({ path: "k" } as unknown as PassphrasePrompt, ac.signal);
    pp.value = "secret";
    ac.abort();
    await expect(key).resolves.toBe("reject");
    await expect(phrase).resolves.toBeNull();
    expect([hostKeyPrompt(), passphrasePrompt(), pp.value]).toEqual([null, null, ""]);
  });

  it("이미 끊긴 신호로 물으면 줄에 남지 않는다", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(promptPassword(pwAsk("a"), ac.signal)).resolves.toBeNull();
    expect(passwordPrompt()).toBeNull();
  });
});
