import { describe, expect, it } from "vitest";
import {
  commandFinishEvent,
  commandGrade,
  bridgeLabelText,
  DEFAULT_MESSENGER_AWAY_AFTER_MIN,
  DEFAULT_MESSENGER_WHEN,
  noticeGrade,
  operationGrade,
  messengerChannels,
  oscEvent,
  resolveMessengerRules,
  shouldSendMessenger,
  type MessengerRules,
} from "$lib/messenger-notify";
import type { Tr } from "$lib/finish-notify";
import { translate } from "$lib/i18n/dict";

/**
 * 메신저 알림의 규칙과 문구 (docs/log/2026-09-27-discord-notify.md · docs/log/2026-09-28-messenger-channels.md).
 * 순수 모듈이라 그대로 돈다 — 보내는 일(`invoke`)은 `app/messenger.ts` 에 있다. 여기 문구는 **평문**이다 —
 * 채널 서식(Discord 마크다운 · 남의 글자 걷기)의 시험은 `src-tauri/src/messenger.rs` 로 옮겼다.
 */

const ko: Tr = (key, params) => translate("ko", key, params);
const en: Tr = (key, params) => translate("en", key, params);

const on: MessengerRules = resolveMessengerRules({});

describe("resolveMessengerRules — 안 정한 칸의 기본값", () => {
  it("자리 비움만 · 사건 칸은 켬 · 명령 줄은 뺀다", () => {
    expect(resolveMessengerRules(undefined)).toEqual({
      when: "away",
      agentStop: true,
      agentPermission: true,
      commandMinSecs: 300,
      osc: true,
      operationResults: true,
      operationPending: true,
      includeSummary: true,
      includeCommand: false,
      includeConversation: true,
      awayAfterMin: 5,
      phoneApp: true,
      discord: true,
      slack: true,
      telegram: true,
    });
  });

  it("채널 칸 — 안 정하면 셋 다 켬 · 일부만 · 모두 끄면 목록이 빈다", () => {
    expect(messengerChannels(resolveMessengerRules({}))).toEqual(["discord", "slack", "telegram"]);
    expect(messengerChannels(resolveMessengerRules({ discord: null, slack: null, telegram: null }))).toEqual([
      "discord",
      "slack",
      "telegram",
    ]);
    expect(messengerChannels(resolveMessengerRules({ discord: false }))).toEqual(["slack", "telegram"]);
    expect(messengerChannels(resolveMessengerRules({ slack: false, telegram: false }))).toEqual(["discord"]);
    expect(messengerChannels(resolveMessengerRules({ discord: false, slack: false }))).toEqual(["telegram"]);
    expect(messengerChannels(resolveMessengerRules({ discord: false, slack: false, telegram: false }))).toEqual([]);
  });

  it("폰 앱 알림은 안 정하면 켬 · 끈 사람만 끈다", () => {
    expect(resolveMessengerRules({ phone_app: null }).phoneApp).toBe(true);
    expect(resolveMessengerRules({ phone_app: false }).phoneApp).toBe(false);
  });

  // 전송 조건의 판정은 Rust `presence.rs` 다 — 그쪽 `defaults_match_the_front` 시험과 같은 값이어야 한다
  it("전송 조건 기본값은 Rust presence 와 같다", () => {
    expect(DEFAULT_MESSENGER_WHEN).toBe("away");
    expect(DEFAULT_MESSENGER_AWAY_AFTER_MIN).toBe(5);
  });

  it("모르는 when 은 기본(away)으로 떨어지고, 0 은 살아남는다", () => {
    const r = resolveMessengerRules({ when: "sometimes", command_min_secs: 0, away_after_min: 0 });
    expect(r.when).toBe("away");
    expect(r.commandMinSecs).toBe(0);
    expect(r.awayAfterMin).toBe(0);
  });
});

describe("shouldSendMessenger — 표 하나(전송 조건은 Rust 가 본다)", () => {
  it("켜진 채널이 없으면 아무것도 안 보낸다", () => {
    const off = { ...on, discord: false, slack: false, telegram: false };
    for (const kind of ["osc", "operation-result", "operation-pending", "orchestration"] as const) {
      expect(shouldSendMessenger(kind, off)).toBe(false);
    }
    expect(shouldSendMessenger("command-finish", off, 3_600_000)).toBe(false);
  });

  it("when 은 보지 않는다 — away 든 always 든 같은 답", () => {
    for (const when of ["away", "always"] as const) {
      expect(shouldSendMessenger("operation-result", { ...on, when })).toBe(true);
      expect(shouldSendMessenger("osc", { ...on, when })).toBe(true);
    }
  });

  it("사건 칸을 끄면 그 사건만 빠진다", () => {
    expect(shouldSendMessenger("osc", { ...on, osc: false })).toBe(false);
    // 작업안 실행 결과(③-4) — 제 칸 하나 · 안 정하면 켬
    expect(shouldSendMessenger("operation-result", on)).toBe(true);
    expect(shouldSendMessenger("operation-result", { ...on, operationResults: false })).toBe(false);
    expect(resolveMessengerRules({ operation_results: false }).operationResults).toBe(false);
    // 작업안 승인 대기(승인 요약) — 제 칸 하나 · 안 정하면 켬
    expect(shouldSendMessenger("operation-pending", on)).toBe(true);
    expect(shouldSendMessenger("operation-pending", { ...on, operationPending: false })).toBe(false);
    expect(resolveMessengerRules({ operation_pending: false, include_summary: false })).toMatchObject({
      operationPending: false,
      includeSummary: false,
    });
  });

  it("긴 명령은 제 하한을 쓴다 — 넘거나 같으면 · 0 은 끔 · 길이를 모르면 안 보낸다", () => {
    expect(shouldSendMessenger("command-finish", on, 299_999)).toBe(false);
    expect(shouldSendMessenger("command-finish", on, 300_000)).toBe(true);
    expect(shouldSendMessenger("command-finish", { ...on, commandMinSecs: 0 }, 9e9)).toBe(false);
    expect(shouldSendMessenger("command-finish", on)).toBe(false);
    expect(shouldSendMessenger("command-finish", on, Number.NaN)).toBe(false);
  });
});

describe("문구 — 평문 (서식은 Rust 가 입힌다)", () => {
  it("긴 명령 — 기본은 명령 줄을 싣지 않는다", () => {
    const base = { commandLine: "deploy --token=SECRET", durationMs: 185_000, exit: 1 };
    const hidden = commandFinishEvent({ ...base, includeCommand: false }, ko);
    expect(hidden).toBe("명령 실패 · 3분 05초 (코드 1)");
    expect(hidden).not.toContain("SECRET");
    expect(commandFinishEvent({ ...base, exit: 0, includeCommand: false }, ko)).toBe("명령 끝남 · 3분 05초");
  });

  it("긴 명령 — 켜면 명령 줄을 싣되 접어서(걷기는 Rust)", () => {
    const shown = commandFinishEvent(
      { commandLine: "npm run\n  *build*", durationMs: 185_000, exit: 0, includeCommand: true },
      ko,
    );
    expect(shown).toBe('"npm run *build*" 끝남 · 3분 05초');
    // 빈 명령 줄이면 켜 두어도 일반 문구
    expect(commandFinishEvent({ commandLine: "  ", durationMs: 1000, exit: 0, includeCommand: true }, ko)).toBe(
      "명령 끝남 · 1.0초",
    );
  });

  it("대화 싣기는 안 정하면 켬(2026-11-16) — 끈 사람만 뺀다", () => {
    expect(resolveMessengerRules({ include_conversation: true }).includeConversation).toBe(true);
    expect(resolveMessengerRules({ include_conversation: null }).includeConversation).toBe(true);
    expect(resolveMessengerRules({ include_conversation: false }).includeConversation).toBe(false);
  });

  it("프로그램 알림 — 본문을 걷지 않은 채 싣는다", () => {
    expect(oscEvent("build done", ko)).toBe("프로그램 알림 — build done");
    expect(oscEvent("[x](y)", en)).toBe("Program notification — [x](y)");
  });
});

describe("등급 · 거르기 (2026-11-16)", () => {
  it("앨범 사건 — 제 칸 없이 채널만(전송 조건은 Rust)", () => {
    expect(shouldSendMessenger("orchestration", on)).toBe(true);
    expect(shouldSendMessenger("orchestration", { ...on, discord: false, slack: false, telegram: false })).toBe(false);
  });

  it("앨범 등급 표 — Rust messenger_grade 와 같다", () => {
    expect(noticeGrade("verify-approval")).toBe("action");
    expect(noticeGrade("worker-blocked")).toBe("action");
    expect(noticeGrade("run-ended")).toBe("done");
    expect(noticeGrade("verify-failed")).toBe("failed");
    for (const quiet of ["exit-unconfirmed", "wake-limit", "wake-failed", "worker-idle", "turn-timeout", "run-adopted", "other"]) {
      expect(noticeGrade(quiet)).toBeNull();
    }
  });

  it("명령 · 작업안 등급", () => {
    expect(commandGrade(0)).toBe("done");
    expect(commandGrade(null)).toBe("done");
    expect(commandGrade(101)).toBe("failed");
    expect(operationGrade("good")).toBe("done");
    expect(operationGrade("bad")).toBe("failed");
    expect(operationGrade("plain")).toBeNull();
  });

  it("메신저 다리 이름표 — <CLI> · <프로젝트 / 워크트리 | 폴더 끝 이름> (탭 제목 없음)", () => {
    // 프로젝트 안
    expect(bridgeLabelText("Claude Code", "aynx · feat-y", "C:\\work\\aynx-wt\\feat-y")).toBe("Claude Code · aynx / feat-y");
    // 프로젝트 밖 — 폴더 끝 이름(끝의 구분자 · 두 모양 모두)
    expect(bridgeLabelText("Codex", null, "C:\\Users\\wlsdu\\")).toBe("Codex · wlsdu");
    expect(bridgeLabelText("Codex", "", "/home/me/proj")).toBe("Codex · proj");
    // 폴더 모름 — CLI 이름만
    expect(bridgeLabelText("Claude Code", null, null)).toBe("Claude Code");
    // CLI 모름 — 범위만 · 둘 다 모르면 빈 글자
    expect(bridgeLabelText(null, "aynx · main", null)).toBe("aynx / main");
    expect(bridgeLabelText(null, null, "C:\\x\\y")).toBe("y");
    expect(bridgeLabelText(null, null, null)).toBe("");
  });
});
