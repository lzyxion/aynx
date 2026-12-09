import { describe, expect, it } from "vitest";
import { emptyAgentSignals } from "$lib/agent-status";
import { endsUnseen, idleAway, noteEnded, parseAgentSeen, parseSideChatSeen, seenApplies, shouldSend, sideChatSeenApplies, turnEnded, watching } from "$lib/agent-seen";

const base = { visible: true, watching: true, handheld: false, mark: { seq: 5, gen: 1 }, gen: 2, sent: undefined };

describe("turnEnded", () => {
  it("턴 끝만 — 실행 · 권한 · 신호 없음 · 끝난 세션은 아니다", () => {
    expect(turnEnded(null)).toBe(false);
    expect(turnEnded(emptyAgentSignals())).toBe(false);
    expect(turnEnded({ ...emptyAgentSignals(), signalStopAt: 10 })).toBe(true);
    expect(turnEnded({ ...emptyAgentSignals(), signalStopAt: 10, signalRunningAt: 20 })).toBe(false);
    expect(turnEnded({ ...emptyAgentSignals(), signalStopAt: 10, signalPermissionAt: 20 })).toBe(false);
    expect(turnEnded({ ...emptyAgentSignals(), signalStopAt: 10, exitedAt: 20 })).toBe(false);
  });

  it("서브 에이전트가 도는 동안의 끝은 끝이 아니다", () => {
    expect(turnEnded({ ...emptyAgentSignals(), signalStopAt: 10, subagents: ["a"] })).toBe(false);
  });
});

describe("noteEnded", () => {
  it("같은 턴이면 처음 안 때를 지키고 새 턴이면 지금 번호로", () => {
    const first = noteEnded(undefined, 5, 1);
    expect(first).toEqual({ seq: 5, gen: 1 });
    expect(noteEnded(first, 5, 9)).toBe(first);
    expect(noteEnded(first, 6, 9)).toEqual({ seq: 6, gen: 9 });
  });
});

describe("watching", () => {
  const on = { veil: false, pageShown: true, handheld: false, focused: true };
  it("가림막 · 숨은 페이지는 어느 창이든 아니다", () => {
    expect(watching({ ...on, veil: true })).toBe(false);
    expect(watching({ ...on, handheld: true, pageShown: false })).toBe(false);
  });
  it("넓은 창은 포커스까지 · 폰은 페이지가 보이면", () => {
    expect(watching(on)).toBe(true);
    expect(watching({ ...on, focused: false })).toBe(false);
    expect(watching({ ...on, focused: false, handheld: true })).toBe(true);
  });
});

describe("shouldSend", () => {
  it("넓은 창은 그 턴이 끝난 뒤의 입력이 있어야 한다 — 자리를 비운 채 앞에 있는 창이 폰의 완료를 지우지 않게", () => {
    expect(shouldSend(base)).toBe(true);
    expect(shouldSend({ ...base, gen: 1 })).toBe(false);
  });
  it("폰은 입력을 묻지 않는다", () => {
    expect(shouldSend({ ...base, gen: 1, handheld: true })).toBe(true);
  });
  it("안 보이거나 · 안 보고 있거나 · 이미 알린 턴이면 보내지 않는다", () => {
    expect(shouldSend({ ...base, visible: false })).toBe(false);
    expect(shouldSend({ ...base, watching: false })).toBe(false);
    expect(shouldSend({ ...base, sent: 5 })).toBe(false);
    expect(shouldSend({ ...base, sent: 4 })).toBe(true);
  });
});

describe("endsUnseen", () => {
  it("다른 탭이거나 이 창을 보고 있지 않으면 안 봄 — 떠 있는 탭이어도", () => {
    expect(endsUnseen({ shownTab: false, watching: true, away: false })).toBe(true);
    expect(endsUnseen({ shownTab: false, watching: false, away: false })).toBe(true);
    expect(endsUnseen({ shownTab: true, watching: false, away: false })).toBe(true);
    expect(endsUnseen({ shownTab: true, watching: true, away: false })).toBe(false);
  });
  it("가림막 · 비포커스(넓은 창) · 숨은 페이지는 보고 있지 않음 · 폰은 포커스를 묻지 않는다", () => {
    const on = { veil: false, pageShown: true, handheld: false, focused: true };
    const at = (s: Partial<typeof on>) => endsUnseen({ shownTab: true, watching: watching({ ...on, ...s }), away: false });
    expect(at({})).toBe(false);
    expect(at({ veil: true })).toBe(true);
    expect(at({ focused: false })).toBe(true);
    expect(at({ handheld: true, pageShown: false })).toBe(true);
    expect(at({ handheld: true, focused: false })).toBe(false);
  });
  it("포커스된 떠 있는 탭이어도 자리 비움이면 안 봄", () => {
    expect(endsUnseen({ shownTab: true, watching: true, away: true })).toBe(true);
  });
});

describe("idleAway", () => {
  const MIN = 60_000;
  it("메인 PC: 기준 분 이상 입력이 없으면 자리 비움 · 경계 포함", () => {
    expect(idleAway({ remote: false, idleMs: 5 * MIN, awayAfterMin: 5 })).toBe(true);
    expect(idleAway({ remote: false, idleMs: 5 * MIN - 1, awayAfterMin: 5 })).toBe(false);
    expect(idleAway({ remote: false, idleMs: 2 * MIN, awayAfterMin: 1 })).toBe(true);
  });
  it("0 분이면 무입력은 보지 않는다(가림막만)", () => {
    expect(idleAway({ remote: false, idleMs: 999 * MIN, awayAfterMin: 0 })).toBe(false);
  });
  it("원격 창의 무입력은 메인 PC 의 자리 비움이 아니다", () => {
    expect(idleAway({ remote: true, idleMs: 999 * MIN, awayAfterMin: 5 })).toBe(false);
  });
});

describe("떠 있는 탭에서 안 보는 동안 끝난 턴 — 걷히는 길", () => {
  it("넓은 창: 끝날 때 번호를 적고, 돌아와 입력이 번호를 올리면 보낸다(그 방송이 표식을 거둔다)", () => {
    const away = watching({ veil: false, pageShown: true, handheld: false, focused: false });
    expect(endsUnseen({ shownTab: true, watching: away, away: false })).toBe(true);
    // 끝난 순간의 `$effect` — 안 보고 있어도 표는 적는다
    const mark = noteEnded(undefined, 7, 3);
    expect(shouldSend({ visible: true, watching: away, handheld: false, mark, gen: 3, sent: undefined })).toBe(false);
    // 창으로 돌아옴 = 포커스 + 입력 한 번(`onFocus`)
    const back = watching({ veil: false, pageShown: true, handheld: false, focused: true });
    expect(shouldSend({ visible: true, watching: back, handheld: false, mark: noteEnded(mark, 7, 4), gen: 4, sent: undefined })).toBe(true);
  });
  it("넓은 창: 포커스를 쥔 채 자리 비움으로 선 표식 — 보고 있어도 번호가 그대로면 안 보내고, 입력이 번호를 올리면 보낸다", () => {
    expect(endsUnseen({ shownTab: true, watching: true, away: true })).toBe(true);
    const mark = noteEnded(undefined, 7, 3);
    expect(shouldSend({ visible: true, watching: true, handheld: false, mark, gen: 3, sent: undefined })).toBe(false);
    expect(shouldSend({ visible: true, watching: true, handheld: false, mark: noteEnded(mark, 7, 4), gen: 4, sent: undefined })).toBe(true);
  });
  it("넓은 창: 포커스만 돌아오고 번호가 그대로면 아직 보내지 않는다", () => {
    const mark = noteEnded(undefined, 7, 3);
    expect(shouldSend({ visible: true, watching: true, handheld: false, mark, gen: 3, sent: undefined })).toBe(false);
  });
  it("폰: 페이지가 다시 보이면 입력 없이 보낸다", () => {
    const hidden = watching({ veil: false, pageShown: false, handheld: true, focused: true });
    expect(endsUnseen({ shownTab: true, watching: hidden, away: false })).toBe(true);
    const mark = noteEnded(undefined, 7, 3);
    const shown = watching({ veil: false, pageShown: true, handheld: true, focused: false });
    expect(shouldSend({ visible: true, watching: shown, handheld: true, mark, gen: 3, sent: undefined })).toBe(true);
  });
});

describe("parseSideChatSeen · sideChatSeenApplies", () => {
  it("모양이 틀리면 null — 몸은 채팅 id · 세대 · 번호뿐", () => {
    expect(parseSideChatSeen({ chat: "c", epoch: 2, seq: 9 })).toEqual({ chat: "c", epoch: 2, seq: 9 });
    for (const v of [null, "x", {}, { chat: "c", seq: 9 }, { chat: "c", epoch: 2 }, { chat: 1, epoch: 2, seq: 9 }, { chat: "c", epoch: "2", seq: 9 }, { chat: "c", epoch: 2, seq: Infinity }]) {
      expect(parseSideChatSeen(v)).toBeNull();
    }
  });
  it("이 창의 마지막 턴 끝과 같은 세대 · 그 번호 이후의 확인만 푼다", () => {
    const mine = { epoch: 2, seq: 9 };
    expect(sideChatSeenApplies({ epoch: 2, seq: 9 }, mine)).toBe(true);
    expect(sideChatSeenApplies({ epoch: 2, seq: 12 }, mine)).toBe(true);
    // 이 창이 더 늦은 턴 끝을 받았다 — 지난 턴의 확인
    expect(sideChatSeenApplies({ epoch: 2, seq: 8 }, mine)).toBe(false);
    // 다시 떴다 · CLI 를 바꿨다
    expect(sideChatSeenApplies({ epoch: 3, seq: 9 }, mine)).toBe(false);
    // 다음 턴이 섰다(턴 끝 없음) — 풀 것이 없다
    expect(sideChatSeenApplies({ epoch: 2, seq: 9 }, null)).toBe(false);
  });
});

describe("parseAgentSeen · seenApplies", () => {
  it("모양이 틀리면 null", () => {
    expect(parseAgentSeen({ stream: "s", seq: 3 })).toEqual({ stream: "s", seq: 3 });
    for (const v of [null, 1, {}, { stream: "s" }, { seq: 1 }, { stream: 1, seq: 1 }, { stream: "s", seq: "1" }, { stream: "s", seq: NaN }]) {
      expect(parseAgentSeen(v)).toBeNull();
    }
  });
  it("이 창이 더 새 신호를 받았으면 지난 턴의 확인이다", () => {
    expect(seenApplies(5, null)).toBe(true);
    expect(seenApplies(5, 5)).toBe(true);
    expect(seenApplies(6, 5)).toBe(true);
    expect(seenApplies(4, 5)).toBe(false);
  });
});
