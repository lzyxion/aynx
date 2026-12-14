// 실기(진짜 Claude 로 앨범 하나 끝까지)에서 나온 프로듀서 채팅 버그 — 18 · 34.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { historyNotYet, producerSendClosed } from "./model/producer";

describe("끝난 앨범 · 끝낸 프로듀서는 입력 칸을 끈다(실기 34)", () => {
  it("앨범 끝은 서버 판정 · 끝 사건 · 표에 없는 이유 어느 쪽이든", () => {
    expect(producerSendClosed({ albumEnded: true, exitWhy: null, gone: null })).toBe("albumEnded");
    expect(producerSendClosed({ albumEnded: false, exitWhy: "album-ended", gone: null })).toBe("albumEnded");
    expect(producerSendClosed({ albumEnded: false, exitWhy: null, gone: "album-ended" })).toBe("albumEnded");
  });
  it("사람이 끝낸 채팅은 닫힘 · 다시 띄우는 끝(충돌 · 서버 재시작)과 산 채팅은 칸을 둔다", () => {
    expect(producerSendClosed({ albumEnded: false, exitWhy: null, gone: "closed" })).toBe("closed");
    expect(producerSendClosed({ albumEnded: false, exitWhy: null, gone: "close-all" })).toBe("closed");
    expect(producerSendClosed({ albumEnded: false, exitWhy: "crashed", gone: null })).toBeNull();
    expect(producerSendClosed({ albumEnded: false, exitWhy: null, gone: "server-restarted" })).toBeNull();
    expect(producerSendClosed({ albumEnded: false, exitWhy: null, gone: null })).toBeNull();
  });
});

describe("앨범 시작 직후 기록이 아직 없다(실기 18)", () => {
  it("첫 턴이 끝나기 전의 산 채팅만 실패를 '아직 기록 없음' 으로 본다 — 대화 id 는 첫 턴 전에도 있다", () => {
    expect(historyNotYet({ status: "starting", ended: 0 })).toBe(true);
    expect(historyNotYet({ status: "ready", ended: 0 })).toBe(true);
    expect(historyNotYet({ status: "running", ended: 0 })).toBe(true);
    expect(historyNotYet({ status: "running", ended: 1 })).toBe(false);
    expect(historyNotYet({ status: "ready", ended: 1 })).toBe(false);
    expect(historyNotYet({ status: "stopped", ended: 0 })).toBe(false);
    expect(historyNotYet(null)).toBe(false);
  });
  it("잎은 대화 id 가 서도(target 이 새로 지어져도) 떠났다 다시 붙지 않는다 — 채팅 id 에만 건다", () => {
    const leaf = readFileSync(fileURLToPath(new URL("./player/ProducerLeaf.svelte", import.meta.url)), "utf8");
    expect(leaf).toMatch(/const chatId = \$derived\(target\?\.chat \?\? null\)/);
    // 상자 목록이 다시 지어질 때 prop 을 다시 읽어도 떠나지 않게 값으로 거른다
    expect(leaf).toMatch(/const shown = \$derived\(visible\);/);
    expect(leaf).toMatch(/if \(!shown \|\| !chatId\) return;\s*const tg = untrack\(\(\) => target\);/);
  });
});

