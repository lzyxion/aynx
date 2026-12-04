import { describe, expect, it } from "vitest";
import { autoCommitOff, autoCommitToggle, runRoute } from "./auto-commit";
import { txButtons, type TxSeen } from "./tx-work";

const base = { writable: true, txOpen: false, running: false, busy: false, connected: true };

describe("자동 커밋 토글", () => {
  it("판 13 서버면 늘 보인다 — 기본 켬", () => {
    expect(autoCommitToggle({ ...base, autoCommit: true })).toEqual({ shown: true, on: true, disabled: false });
    expect(autoCommitToggle({ ...base, autoCommit: false }).on).toBe(false);
    // 판 12 서버(칸 없음) — 숨김(보내면 서버가 버려 끈 줄 알고 친 문장이 커밋된다).
    expect(autoCommitToggle({ ...base, autoCommit: undefined }).shown).toBe(false);
    // 쓰기로 바꾸지 못한 연결(옛 서버의 읽기 전용) — 숨김.
    expect(autoCommitToggle({ ...base, writable: false, autoCommit: true }).shown).toBe(false);
  });

  it("작업이 열려 있으면 숨는다(잠금이 아니다) · 도는 중 · 끊김은 막는다", () => {
    expect(autoCommitToggle({ ...base, txOpen: true, autoCommit: false }).shown).toBe(false);
    expect(autoCommitToggle({ ...base, txOpen: true, autoCommit: true }).shown).toBe(false);
    expect(autoCommitToggle({ ...base, running: true, autoCommit: true }).disabled).toBe(true);
    expect(autoCommitToggle({ ...base, busy: true, autoCommit: true }).disabled).toBe(true);
    expect(autoCommitToggle({ ...base, connected: false, autoCommit: true }).disabled).toBe(true);
  });

  it("끔 = 쓰기 연결 + 서버가 끔이라고 말할 때만", () => {
    expect(autoCommitOff({ writable: true, autoCommit: false })).toBe(true);
    expect(autoCommitOff({ writable: true, autoCommit: true })).toBe(false);
    expect(autoCommitOff({ writable: true, autoCommit: undefined })).toBe(false);
    expect(autoCommitOff({ writable: false, autoCommit: false })).toBe(false);
  });

  it("[시작] [커밋] [되돌리기] 는 수동일 때만 — 자동이어도 작업이 열리면 선다", () => {
    const o = { writable: true, manual: false, tx: null as TxSeen | null, now: 0, running: false, busy: false, connected: true };
    expect(txButtons(o).shown).toBe(false);
    expect(txButtons({ ...o, manual: true }).shown).toBe(true);
    expect(txButtons({ ...o, manual: true, writable: false }).shown).toBe(false);
  });
});

describe("Ctrl+Enter 의 갈래 — 여러 문장은 스크립트 길", () => {
  const multi = "INSERT INTO t VALUES (1); UPDATE t SET a = 2";
  const r = (text: string, scriptSupported = true) => runRoute({ text, dialect: "postgres", scriptSupported });

  it("여러 문장이면 자동 · 수동 · 작업 중 모두 스크립트 실행기로", () => {
    expect(r(multi)).toBe("script");
  });

  it("문장 하나 · 판 9 서버는 단문", () => {
    expect(r("SELECT 1;")).toBe("query");
    expect(r("SELECT 'a;b'")).toBe("query");
    expect(r(multi, false)).toBe("query");
  });

  it("방언의 렉서로 센다 — 문자열 · 주석 안의 세미콜론은 가르지 않는다", () => {
    expect(r("SELECT 1 -- ; x\n")).toBe("query");
    expect(runRoute({ text: "SELECT `a;b` FROM t; SELECT 2", dialect: "mysql", scriptSupported: true })).toBe("script");
  });
});
