import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { receiveVideo } from "./browser-video";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("$lib/ipc", () => ({ invoke }));

function start(ports = true) {
  const fail = vi.fn(), close = vi.fn(), apply = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({}) });
  vi.stubGlobal("RTCPeerConnection", class {
    connectionState = "new";
    iceGatheringState = "complete";
    localDescription = { sdp: "v=0\r\n" };
    onicecandidate?: (event: unknown) => void;
    addTransceiver() {}
    async createOffer() { return this.localDescription; }
    async setLocalDescription() {
      if (ports) this.onicecandidate?.({candidate:{type:"host",protocol:"udp",port:50000}});
    }
    async setRemoteDescription() { apply(); this.connectionState = "connected"; }
    close = close;
  });
  const receiver = receiveVideo("test-key", 1, vi.fn(), fail);
  return { receiver, fail, close, apply };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("협상 대기는 첫 화면 시간에서 제외하고 첫 장이 없으면 한 번만 정리한다", async () => {
  invoke.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve("v=0\r\n"), 5700)));
  const t = start();
  await vi.advanceTimersByTimeAsync(8400);
  expect(t.apply).toHaveBeenCalledOnce();
  expect(t.fail).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(7000);
  expect(t.fail).toHaveBeenCalledWith("first");
  t.receiver.stop();
  expect(t.close).toHaveBeenCalledOnce();
});

it("종료한 문서로 늦게 돌아온 응답은 적용하지 않는다", async () => {
  invoke.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve("v=0\r\n"), 500)));
  const t = start();
  await vi.advanceTimersByTimeAsync(100);
  t.receiver.stop();
  await vi.advanceTimersByTimeAsync(9000);
  expect(t.apply).not.toHaveBeenCalled();
  expect(t.fail).not.toHaveBeenCalled();
  expect(t.close).toHaveBeenCalledOnce();
});

it("포트가 없거나 협상이 거절되면 원문 없이 고정 사유만 돌려준다", async () => {
  const first = start(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(first.fail.mock.calls).toEqual([["ports"]]);
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockRejectedValue(new Error("private diagnostic"));
  const second = start();
  await vi.advanceTimersByTimeAsync(0);
  expect(second.fail.mock.calls).toEqual([["answer"]]);
  expect(second.close).toHaveBeenCalledOnce();
});
