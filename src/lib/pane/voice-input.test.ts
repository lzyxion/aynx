import { afterEach, describe, expect, it } from "vitest";
import { appOutcome, currentVoiceRoute, insertHeard, showMic, startVoice, voiceLang, voiceRoute, webOutcome } from "./voice-input";

const g = globalThis as unknown as { __AYNX_DEVICE__?: unknown; SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };

afterEach(() => {
  delete g.__AYNX_DEVICE__;
  delete g.SpeechRecognition;
  delete g.webkitSpeechRecognition;
});

describe("음성 입력 갈래", () => {
  const listen = () => Promise.resolve(null);

  it("앱 다리가 있으면 앱만 본다", () => {
    expect(voiceRoute({ app: { available: true, listen }, web: true })).toBe("app");
    // 앱 안의 Web Speech 는 마이크 권한이 없어 쓰지 않는다
    expect(voiceRoute({ app: { available: false, listen }, web: true })).toBeNull();
    expect(voiceRoute({ app: {}, web: true })).toBeNull();
    expect(voiceRoute({ app: { available: true }, web: false })).toBeNull();
  });

  it("다리가 없으면 Web Speech", () => {
    expect(voiceRoute({ app: null, web: true })).toBe("web");
    expect(voiceRoute({ app: null, web: false })).toBeNull();
  });

  it("전역에서 읽는다", () => {
    expect(currentVoiceRoute()).toBeNull();
    g.webkitSpeechRecognition = function () {};
    expect(currentVoiceRoute()).toBe("web");
    // 옛 폴리필(voice 없음)도 앱 안이다
    g.__AYNX_DEVICE__ = { alerts: false };
    expect(currentVoiceRoute()).toBeNull();
    g.__AYNX_DEVICE__ = { voice: { available: true, listen } };
    expect(currentVoiceRoute()).toBe("app");
  });
});

describe("B2 단추 자리", () => {
  const base = { route: "web" as const, text: "", attachments: 0, stop: false, listening: false };

  it("빈 칸이면 🎤 · 글이나 첨부가 있으면 ↑", () => {
    expect(showMic(base)).toBe(true);
    expect(showMic({ ...base, text: " \n " })).toBe(true);
    expect(showMic({ ...base, text: "a" })).toBe(false);
    expect(showMic({ ...base, attachments: 1 })).toBe(false);
  });

  it("멈춤이 이기고 · 쓸 수 없으면 ↑ · 듣는 중이면 글이 있어도 🎤", () => {
    expect(showMic({ ...base, stop: true })).toBe(false);
    expect(showMic({ ...base, stop: true, listening: true })).toBe(false);
    expect(showMic({ ...base, route: null })).toBe(false);
    expect(showMic({ ...base, text: "a", listening: true })).toBe(true);
  });
});

describe("넣기", () => {
  it("커서 자리 · 선택 자리에 넣는다", () => {
    expect(insertHeard("", 0, 0, "안녕")).toEqual({ value: "안녕", caret: 2 });
    expect(insertHeard("ab", 1, 1, "X")).toEqual({ value: "aXb", caret: 2 });
    expect(insertHeard("abcd", 1, 3, "X")).toEqual({ value: "aXd", caret: 2 });
    expect(insertHeard("abcd", 3, 1, "X")).toEqual({ value: "aXd", caret: 2 });
    expect(insertHeard("ab", 9, 9, "X")).toEqual({ value: "abX", caret: 3 });
  });

  it("언어 태그", () => {
    expect(voiceLang("ko")).toBe("ko-KR");
    expect(voiceLang("en")).toBe("en-US");
  });
});

describe("결과", () => {
  it("Web Speech", () => {
    expect(webOutcome(" 안녕 ", null)).toEqual({ kind: "text", text: "안녕" });
    expect(webOutcome("", null)).toEqual({ kind: "cancel" });
    expect(webOutcome("", "no-speech")).toEqual({ kind: "cancel" });
    expect(webOutcome("", "aborted")).toEqual({ kind: "cancel" });
    expect(webOutcome("", "not-allowed")).toEqual({ kind: "fail", why: "denied" });
    expect(webOutcome("x", "service-not-allowed")).toEqual({ kind: "fail", why: "denied" });
    expect(webOutcome("", "network")).toEqual({ kind: "fail", why: "unavailable" });
  });

  it("앱 다리", () => {
    expect(appOutcome({ text: "안녕" })).toEqual({ kind: "text", text: "안녕" });
    expect(appOutcome({ text: "  " })).toEqual({ kind: "cancel" });
    expect(appOutcome({ why: "cancel" })).toEqual({ kind: "cancel" });
    expect(appOutcome({ why: "fail" })).toEqual({ kind: "fail", why: "unavailable" });
    expect(appOutcome(null)).toEqual({ kind: "cancel" });
    expect(appOutcome({ text: 3 })).toEqual({ kind: "cancel" });
  });

  it("앱 갈래는 다리의 답을 읽는다 · 버린 뒤의 답은 접는다", async () => {
    g.__AYNX_DEVICE__ = { voice: { available: true, listen: (lang: string) => Promise.resolve({ text: lang }) } };
    await expect(startVoice("app", "ko-KR").result).resolves.toEqual({ kind: "text", text: "ko-KR" });
    const s = startVoice("app", "en-US");
    s.abort();
    await expect(s.result).resolves.toEqual({ kind: "cancel" });
  });

  it("Web Speech 갈래 — 한 번 받기", async () => {
    let made: Record<string, unknown> | null = null;
    g.SpeechRecognition = function (this: Record<string, unknown>) {
      made = this;
      this.start = () => {
        const on = this as unknown as {
          onresult: (ev: unknown) => void;
          onend: () => void;
        };
        on.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "hello" }], { isFinal: true })] });
        on.onend();
      };
    };
    const s = startVoice("web", "en-US");
    await expect(s.result).resolves.toEqual({ kind: "text", text: "hello" });
    expect(made).toMatchObject({ lang: "en-US", interimResults: false, continuous: false });
  });
});
