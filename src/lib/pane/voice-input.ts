/**
 * 폰 채팅 입력 칸의 음성 입력(사용자 결정 2026-12-12 · 목업 B2) — 플랫폼 갈래는 여기 하나다. 입력 칸(`ChatComposer`)은 이것만 부른다.
 * - Aynx Android 앱: 다리 이음매 `__AYNX_DEVICE__.voice`(`remote/polyfill.js` 앱 껍데기 절) — 앱이 시스템 음성 인식 화면을 띄운다.
 *   앱에는 마이크 권한이 없다(WebView 의 Web Speech 는 권한 거절로 늘 실패하니 앱 안에서는 그쪽으로 떨어지지 않는다).
 * - 그 밖(폰 브라우저 원격 창): Web Speech(`SpeechRecognition` · `webkitSpeechRecognition`). 없으면 단추가 서지 않는다.
 * 받은 글은 입력 칸에 넣기만 한다 — 보내는 길은 여기 없다(docs/invariants.md 전문 13).
 * 순수 판정(`voiceRoute` · `showMic` · `insertHeard` · `webOutcome` · `appOutcome`)은 voice-input.test.ts 가 본다.
 */

import { DEVICE_UPDATE_EVENT } from "$lib/browser/device-update";

export type VoiceRoute = "app" | "web" | null;

export type VoiceOutcome =
  | { kind: "text"; text: string }
  /** 말없이 닫음 · 빈 결과 — 아무 일 없음 */
  | { kind: "cancel" }
  /** `denied` = 브라우저가 마이크를 막았다 */
  | { kind: "fail"; why: "denied" | "unavailable" };

export interface VoiceSession {
  readonly result: Promise<VoiceOutcome>;
  /** 듣기를 끝낸다(들은 것까지는 받는다). 앱 쪽은 시스템 화면이 덮고 있어 할 일이 없다 */
  stop(): void;
  /** 결과를 버리고 끝낸다 */
  abort(): void;
}

interface AppVoiceSeam {
  available?: unknown;
  listen?: (lang: string) => Promise<unknown>;
}

interface WebRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type WebRecognitionCtor = new () => WebRecognition;

/** 다리가 있으면(앱 안) `voice` 를 돌려준다 — 옛 폴리필이라 `voice` 가 없어도 `{}` 로 "앱 안" 을 알린다 */
function appSeam(): AppVoiceSeam | null {
  const d = (globalThis as unknown as { __AYNX_DEVICE__?: { voice?: unknown } }).__AYNX_DEVICE__;
  if (!d || typeof d !== "object") return null;
  const v = d.voice;
  return v && typeof v === "object" ? (v as AppVoiceSeam) : {};
}

function webCtor(): WebRecognitionCtor | null {
  const w = globalThis as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const c = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof c === "function" ? (c as WebRecognitionCtor) : null;
}

/** 앱 다리가 있으면 앱만 본다(앱이 음성 인식 앱이 없다고 했으면 없음) · 없으면 Web Speech */
export function voiceRoute(env: { app: { available?: unknown; listen?: unknown } | null; web: boolean }): VoiceRoute {
  if (env.app) return env.app.available === true && typeof env.app.listen === "function" ? "app" : null;
  return env.web ? "web" : null;
}

export function currentVoiceRoute(): VoiceRoute {
  return voiceRoute({ app: appSeam(), web: webCtor() !== null });
}

/** 앱의 `state` 가 늦게 오면 그때 다시 읽는다 */
export function watchVoiceRoute(onchange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(DEVICE_UPDATE_EVENT, onchange);
  return () => window.removeEventListener(DEVICE_UPDATE_EVENT, onchange);
}

/**
 * B2 — 빈 칸(공백뿐 · 첨부 없음)이면 보내기 자리에 🎤. 멈춤 단추가 서면 멈춤이 이긴다.
 * 듣는 중에는 글이 생겨도 🎤 를 남긴다(다시 눌러 멈춘다).
 */
export function showMic(p: { route: VoiceRoute; text: string; attachments: number; stop: boolean; listening: boolean }): boolean {
  if (p.route === null || p.stop) return false;
  return p.listening || (p.text.trim() === "" && p.attachments === 0);
}

/** 앱 언어 → 인식 언어 태그 */
export function voiceLang(locale: string): string {
  return locale === "en" ? "en-US" : "ko-KR";
}

/** 커서 자리(선택이 있으면 그 자리)에 넣는다. `caret` = 넣은 글 끝 */
export function insertHeard(value: string, start: number, end: number, heard: string): { value: string; caret: number } {
  const a = Math.max(0, Math.min(start, end, value.length));
  const b = Math.max(a, Math.min(Math.max(start, end), value.length));
  return { value: value.slice(0, a) + heard + value.slice(b), caret: a + heard.length };
}

/** Web Speech 의 끝 — 들은 글과 마지막 오류 */
export function webOutcome(heard: string, error: string | null): VoiceOutcome {
  if (error === "not-allowed" || error === "service-not-allowed") return { kind: "fail", why: "denied" };
  const text = heard.trim();
  if (text !== "") return { kind: "text", text };
  if (error === null || error === "no-speech" || error === "aborted") return { kind: "cancel" };
  return { kind: "fail", why: "unavailable" };
}

/** 다리 답(`{text}` · `{why}`)의 모양을 본다 — 이음매 너머는 이 페이지가 고칠 수 없다 */
export function appOutcome(m: unknown): VoiceOutcome {
  if (m && typeof m === "object") {
    const o = m as Record<string, unknown>;
    if (typeof o.text === "string") {
      const text = o.text.trim();
      return text === "" ? { kind: "cancel" } : { kind: "text", text };
    }
    if (o.why === "fail") return { kind: "fail", why: "unavailable" };
  }
  return { kind: "cancel" };
}

/** 사람이 🎤 를 누른 자리에서만 부른다 */
export function startVoice(route: Exclude<VoiceRoute, null>, lang: string): VoiceSession {
  return route === "app" ? startApp(lang) : startWeb(lang);
}

function startApp(lang: string): VoiceSession {
  const listen = appSeam()?.listen;
  let dropped = false;
  const result: Promise<VoiceOutcome> =
    typeof listen === "function"
      ? listen(lang).then(
          (m) => (dropped ? { kind: "cancel" } : appOutcome(m)),
          () => (dropped ? { kind: "cancel" } : { kind: "fail", why: "unavailable" }),
        )
      : Promise.resolve({ kind: "fail", why: "unavailable" });
  return {
    result,
    stop: () => {},
    abort: () => {
      dropped = true;
    },
  };
}

function startWeb(lang: string): VoiceSession {
  const Ctor = webCtor();
  if (!Ctor) return { result: Promise.resolve({ kind: "fail", why: "unavailable" }), stop: () => {}, abort: () => {} };
  let heard = "";
  let error: string | null = null;
  let dropped = false;
  let r: WebRecognition;
  let settle: (o: VoiceOutcome) => void = () => {};
  const result = new Promise<VoiceOutcome>((resolve) => (settle = resolve));
  try {
    r = new Ctor();
    r.lang = lang;
    r.interimResults = false;
    r.continuous = false;
    r.maxAlternatives = 1;
    r.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal && res.length > 0) heard += res[0].transcript;
      }
    };
    r.onerror = (ev) => {
      error = String(ev.error);
    };
    r.onend = () => settle(dropped ? { kind: "cancel" } : webOutcome(heard, error));
    r.start();
  } catch {
    settle({ kind: "fail", why: "unavailable" });
    return { result, stop: () => {}, abort: () => {} };
  }
  return {
    result,
    stop: () => {
      try {
        r.stop();
      } catch {
        /* 이미 끝났다 */
      }
    },
    abort: () => {
      dropped = true;
      try {
        r.abort();
      } catch {
        /* 이미 끝났다 */
      }
      settle({ kind: "cancel" });
    },
  };
}
