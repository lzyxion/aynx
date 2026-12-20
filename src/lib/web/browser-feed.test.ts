import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchBrowser } from "./browser-feed";
import type { DrawVideo } from "./browser-video";

const wire = vi.hoisted(() => ({
  invoke: vi.fn(),
  unregister: vi.fn(),
  video: vi.fn(),
}));
vi.mock("$lib/ipc", () => ({
  Channel: class { id = 9; },
  invoke: wire.invoke,
  closeRemoteChannel: wire.unregister,
}));
vi.mock("./browser-video", () => ({ receiveVideo: wire.video }));

type Peer = { draw: DrawVideo; fail: () => void; stop: () => void };
type Ack = { stop: boolean; video: number; wantVideo: boolean };

function start() {
  const peers: Peer[] = [];
  const acks: Ack[] = [];
  let ended!: () => void;
  let channel!: { onmessage: (b: ArrayBuffer) => Promise<void> };
  let enabled = true;
  let reporting = true;
  wire.invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "remote_browser_watch") {
      channel = args.onFrame;
      return new Promise<void>(resolve => { ended = resolve; });
    }
    if (cmd === "remote_browser_ack") {
      acks.push(args);
      if (reporting && args.video) return { sourceFps: 0 };
    }
    return null;
  });
  wire.video.mockImplementation((_key, _stream, draw, fail) => {
    const peer = { draw, fail, stop: vi.fn(), stats: async () => new Map() };
    peers.push(peer);
    return peer;
  });
  const draw = vi.fn(), fallback = vi.fn(), stats = vi.fn();
  const close = watchBrowser("tile", () => enabled, {
    packet: async data => new Uint8Array(data)[0] ?? 0, draw, fallback, stats,
  });
  async function frame(stream = 1, jpeg = true, seq = 1) {
    const data = new Uint8Array(jpeg ? 15 : 13);
    data[0] = stream;
    data[4] = seq;
    await channel.onmessage(data.buffer);
    return acks.at(-1);
  }
  return { peers, frame, draw, fallback, close, ended, acks, stats,
    stopReports: () => { reporting = false; }, disable: () => { enabled = false; } };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("RTCPeerConnection", class {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("같은 화면에서 영상이 끊기면 송신기를 거두고 JPEG를 받으며 재협상한다", async () => {
  const t = start();
  await t.frame();
  const old = t.peers[0];
  old.draw({} as VideoFrame, 20, 10);
  expect(await t.frame(1, false)).toMatchObject({ video: 1, wantVideo: true });
  old.fail();
  expect(await t.frame(1, false)).toMatchObject({ video: 0, wantVideo: false });
  expect(old.stop).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(999);
  await t.frame();
  expect(t.peers).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await t.frame(1, false);
  expect(t.peers).toHaveLength(2);
  old.draw({} as VideoFrame, 20, 10);
  old.fail();
  expect(t.draw).toHaveBeenCalledOnce();
  t.peers[1].draw({} as VideoFrame, 20, 10);
  expect(await t.frame()).toMatchObject({ video: 1, wantVideo: true });
  expect(t.fallback).not.toHaveBeenCalled();
  t.close();
});

it("협상 실패가 이어지면 지연을 늘리고 전환한 문서의 첫 JPEG부터 새로 시작한다", async () => {
  const t = start();
  await t.frame();
  t.peers[0].fail();
  await t.frame();
  await vi.advanceTimersByTimeAsync(1000);
  await t.frame();
  t.peers[1].fail();
  await t.frame();
  await vi.advanceTimersByTimeAsync(1500);
  await t.frame();
  expect(t.peers).toHaveLength(2);
  await t.frame(2, false);
  expect(t.peers).toHaveLength(2);
  await t.frame(2);
  expect(t.peers).toHaveLength(3);
  t.disable();
  expect(await t.frame(2)).toMatchObject({ video: 0, wantVideo: false });
  expect(t.peers[2].stop).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(2000);
  await t.frame(2);
  expect(t.peers).toHaveLength(3);
  t.close();
});

it("정지 화면은 유지하고 원본만 바뀐 뒤 영상이 오지 않을 때 JPEG로 전환한다", async () => {
  const t = start();
  await t.frame();
  t.peers[0].draw({} as VideoFrame, 20, 10);
  for (let i=0;i<10;i++) {
    await vi.advanceTimersByTimeAsync(550);
    expect(await t.frame(1,false)).toMatchObject({video:1});
  }
  await t.frame(1,false,2);
  t.peers[0].draw({} as VideoFrame, 20, 10);
  await t.frame(1,false,3);
  await vi.advanceTimersByTimeAsync(2100);
  expect(await t.frame(1,false,3)).toMatchObject({video:1});
  await t.frame(1,false,4);
  await vi.advanceTimersByTimeAsync(2100);
  expect(await t.frame(1,false,4)).toMatchObject({video:0,wantVideo:false});
  expect(t.peers[0].stop).toHaveBeenCalledOnce();
  t.close();
});

it("정지 중 송신기 통계가 사라지면 같은 화면에서 해제 후 재연결하고 사유를 남긴다", async () => {
  const t = start();
  await t.frame();
  t.peers[0].draw({} as VideoFrame, 20, 10);
  await t.frame(1, false);
  t.stopReports();
  await t.frame(1, false);
  expect(t.peers[0].stop).toHaveBeenCalledOnce();
  expect(await t.frame()).toMatchObject({video:0, wantVideo:false});
  await vi.advanceTimersByTimeAsync(1000);
  expect(t.stats.mock.calls.at(-1)?.[5]).toMatchObject({reason:"sender", failures:1});
  await t.frame();
  expect(t.peers).toHaveLength(2);
  t.peers[1].draw({} as VideoFrame, 20, 10);
  expect(await t.frame()).toMatchObject({video:1, wantVideo:true});
  await t.frame(2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(t.stats.mock.calls.at(-1)?.[5]).toBeNull();
  t.close();
});

it("구독 시간 초과와 늦은 종료가 겹쳐도 대체 요청과 정리는 한 번만 한다", async () => {
  const t = start();
  await t.frame();
  await vi.advanceTimersByTimeAsync(3000);
  t.ended();
  await vi.advanceTimersByTimeAsync(5000);
  await t.frame();
  expect(t.fallback).toHaveBeenCalledOnce();
  expect(t.peers[0].stop).toHaveBeenCalledOnce();
  expect(wire.unregister).toHaveBeenCalledExactlyOnceWith(9);
  expect(t.acks.filter(a => a.stop)).toHaveLength(1);
  expect(t.peers).toHaveLength(1);
});
