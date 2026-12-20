import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 빌드를 거치지 않는 관문 폴리필을 가짜 전역으로 그대로 돌린다.
const POLYFILL = readFileSync(fileURLToPath(new URL("../../src-tauri/src/remote/polyfill.js", import.meta.url)), "utf8");
const HELLO = '{"t":"hello","version":"test"}';

type Reply = { status: number; data: Record<string, unknown> };
type ReauthCall = { cmd: string; hasMaster: boolean; submit?: (pw: string) => Promise<unknown> };

function boot(first: Reply = { status: 200, data: {} }, entries: Record<string, unknown[]> = {}) {
  const online: Array<() => void> = [];
  const win: Record<string, unknown> = { addEventListener(type: string, fn: () => void) {
    if (type === "online") online.push(fn);
  } };
  const meta = {
    getAttribute: () => JSON.stringify({ label: "remote-x-1", gen: 1, reauth: ["approve_operation"] }),
    remove() {},
  };
  let visibilityChanged = () => {};
  const doc = {
    querySelector: (sel: string) => (sel === 'meta[name="aynx-remote"]' ? meta : null),
    documentElement: { lang: "ko", append: vi.fn() },
    body: { inert: false, style: { display: "" } },
    createElement: () => ({ style: {}, setAttribute() {} }),
    visibilityState: "visible",
    addEventListener(type: string, fn: () => void) {
      if (type === "visibilitychange") visibilityChanged = fn;
    },
  };
  const loc = { protocol: "https:", host: "mypc.example", origin: "https://mypc.example", reload: vi.fn() };
  const sent: (string | ArrayBuffer)[] = [];
  const socket = {
    readyState: 0,
    onopen() {},
    onmessage(_ev: { data: string | ArrayBuffer }) {},
    onclose() {},
    send(frame: string | ArrayBuffer) { sent.push(frame); },
    close() { this.readyState = 3; },
  };
  function FakeSocket() {
    return socket;
  }
  class FakeObserver {
    observe() {}
  }
  const bodies: unknown[] = [];
  const probe = vi.fn(async () => 200);
  const fetch = vi.fn(async (_url: string, init: { body: string }) => {
    if (_url === "/remote/gate.css") return { status: await probe() };
    bodies.push(JSON.parse(init.body));
    return { status: first.status, json: async () => first.data };
  });
  const calls: ReauthCall[] = [];
  win.__AYNX_REMOTE_UI__ = {
    message: () => "Ok",
    reauth: vi.fn(async (o: ReauthCall) => {
      calls.push(o);
      return o.hasMaster ? "from-modal" : undefined;
    }),
  };
  new Function("window", "document", "location", "WebSocket", "fetch", "MutationObserver", "performance", POLYFILL)(
    win,
    doc,
    loc,
    FakeSocket,
    fetch,
    FakeObserver,
    { now: () => performance.now(), getEntriesByType: (type: string) => entries[type] ?? [] },
  );
  const reauth = win.__AYNX_REMOTE_REAUTH__ as (what: string) => Promise<boolean>;
  const { mark } = win.__AYNX_TIMING__ as { mark(name: string): void };
  const { invoke } = win.__TAURI_INTERNALS__ as { invoke(cmd: string, args?: unknown): Promise<unknown> };
  const receive = (data: string | ArrayBuffer) => socket.onmessage({ data });
  const hello = () => {
    socket.readyState = 1;
    socket.onopen();
    receive(HELLO);
  };
  const visibility = (state: string) => {
    doc.visibilityState = state;
    visibilityChanged();
  };
  const reports = () => sent.flatMap((frame) => typeof frame === "string" ? [JSON.parse(frame)] : []).filter((f) => f.t === "timing");
  return { reauth, calls, bodies, mark, invoke, hello, receive, sent, reports, socket, visibility, reload: loc.reload,
    online: () => online.forEach(fn => fn()), probe, fetch, doc };
}

describe("원격 재확인 — 폴리필 reauthTicket", () => {
  it("200 + fresh 면 모달 없이 풀린다", async () => {
    const t = boot({ status: 200, data: { ticket: "T", fresh: true } });
    await expect(t.reauth("approve_operation")).resolves.toBe(true);
    expect(t.calls).toEqual([]);
    expect(t.bodies).toEqual([{ cmd: "approve_operation" }]);
  });

  it("200(fresh 없음)은 마스터 없음 — hasMaster:false 로 모달", async () => {
    const t = boot({ status: 200, data: { ticket: "T" } });
    await expect(t.reauth("approve_operation")).resolves.toBe(true);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ cmd: "approve_operation", hasMaster: false });
  });

  it("400 password 면 hasMaster:true 로 암호 모달", async () => {
    const t = boot({ status: 400, data: { error: "password" } });
    await expect(t.reauth("approve_operation")).resolves.toBe(true);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ cmd: "approve_operation", hasMaster: true });
    expect(typeof t.calls[0].submit).toBe("function");
  });
});

describe("원격 접속 계측", () => {
  const storage = new Map<string, string>();
  const key = "aynx-timing-resume";

  beforeEach(() => {
    vi.useFakeTimers({ now: 1000 });
    vi.spyOn(console, "info").mockImplementation(() => {});
    storage.clear();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => storage.get(k),
      setItem: (k: string, value: string) => storage.set(k, value),
      removeItem: (k: string) => storage.delete(k),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("hello 뒤 boot-done과 10초 뒤에 숫자만 보낸다 — 큐 대기와 텍스트 · 원시 invoke 왕복은 따로 잰다", async () => {
    const t = boot(undefined, {
      navigation: [{ name: "https://mypc.example/", responseStart: 4.6, transferSize: 100 }],
      resource: [
        { name: "https://mypc.example/_app/immutable/a.js?q=private", transferSize: 60, encodedBodySize: 50, decodedBodySize: 120, duration: 12.6, responseEnd: 20 },
        { name: "/_app/b.css", transferSize: 0, encodedBodySize: 9, decodedBodySize: 11, duration: 2, responseEnd: 34.2 },
        { name: "/remote/asset?path=/_app/private", transferSize: 900, decodedBodySize: 1000 },
      ],
    });
    const listen = t.invoke("plugin:event|listen", { event: "x", handler: 1 });
    vi.advanceTimersByTime(10);
    const text = t.invoke("load_settings");
    const raw = t.invoke("save", new Uint8Array([1]));
    vi.advanceTimersByTime(10);
    t.socket.readyState = 1;
    t.socket.onopen();
    vi.advanceTimersByTime(40);
    expect(t.sent).toEqual([]);
    t.receive(HELLO);
    expect(t.sent[2]).toBeInstanceOf(ArrayBuffer);
    const reply = '{"t":"res","id":1,"ok":true,"b":77}';
    t.receive(reply);
    vi.advanceTimersByTime(8);
    const result = '{"t":"res","id":2,"ok":true,"b":"private"}';
    t.receive(result);
    vi.advanceTimersByTime(12);
    t.receive(new Uint8Array([2, 3, 0, 0, 0, 42]).buffer);
    await expect(Promise.all([listen, text, raw])).resolves.toEqual([77, "private", new Uint8Array([42]).buffer]);
    t.mark("bad/key");
    t.mark("boot-done");
    t.mark("boot-done");
    const [report] = t.reports();
    expect(report).toMatchObject({
      t: "timing", v: 1, phase: "boot",
      data: {
        ipc: { count: 2, queueMaxMs: 50, p50: 8, p90: 20, max: 20 },
        rx: { textBytes: HELLO.length + reply.length + result.length, binaryBytes: 6 },
        nav: { responseStart: 5, transferSize: 100 },
        bundle: { count: 2, transferSize: 60, encodedBodySize: 59, decodedBodySize: 131, responseEnd: 34 },
        largest: { duration: 13, transferSize: 60, decodedBodySize: 120 },
      },
    });
    expect(report.data.marks).toEqual({ polyfill: 0, "ws-open": 20, hello: 60, "boot-done": 80 });
    for (const value of Object.values(report.data)) {
      if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
      else expect(Object.values(value as object).every(Number.isFinite)).toBe(true);
    }
    expect(console.info).toHaveBeenCalledWith("[aynx] timing", "boot", report.data);
    const later = t.invoke("tray_status");
    vi.advanceTimersByTime(30);
    const last = '{"t":"res","id":4,"ok":true,"b":null}';
    t.receive(last);
    await later;
    vi.advanceTimersByTime(9969);
    expect(t.reports()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.reports()[1]).toMatchObject({
      phase: "settle", data: { ipc: { count: 3, p50: 20, max: 30 }, rx: { textBytes: report.data.rx.textBytes + last.length } },
    });
  });

  it("hello 전에는 보고를 큐에 넣지 않고 닫힌 소켓으로도 보내지 않는다", () => {
    const early = boot();
    early.socket.readyState = 1;
    early.mark("boot-done");
    early.hello();
    const t = boot();
    t.hello();
    t.mark("boot-done");
    t.socket.close();
    vi.advanceTimersByTime(10000);
    expect(early.sent).toEqual([]);
    expect(t.reports().map((r) => r.phase)).toEqual(["boot"]);
  });

  it("표지는 64개까지, 저장소에서는 복귀에 쓰는 숫자만 가져온다", () => {
    storage.set(key, JSON.stringify({ aliveMs: 42, readyBefore: "private", unexpected: 123 }));
    const t = boot();
    t.hello();
    for (let i = 0; i < 80; i++) t.mark(`m${i}`);
    t.mark("boot-done");
    const { data } = t.reports()[0];
    expect(Object.keys(data.marks)).toHaveLength(64);
    expect(data.marks["boot-done"]).toBe(0);
    expect(data.resume).toEqual({ aliveMs: 42 });
    expect(storage.has(key)).toBe(false);
  });

  it("저장소가 막혀도 부팅 보고와 다시 읽기는 진행한다", async () => {
    const blocked = () => { throw new Error("blocked"); };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked });
    const t = boot();
    t.hello();
    t.mark("boot-done");
    expect(t.reports()).toHaveLength(1);
    t.socket.close();
    t.socket.onclose();
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.reload).toHaveBeenCalledOnce();
  });

  it("연결이 끊기면 기존 내용을 가리고 관문이 돌아올 때 한 번만 다시 읽는다", async () => {
    const t = boot();
    t.hello();
    const pending = t.invoke("remote_browser_watch").catch(() => "closed");
    t.probe.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(502);
    t.socket.close();
    t.socket.onclose();
    expect(await pending).toBe("closed");
    expect(t.doc.body.inert).toBe(true);
    expect(t.doc.body.style.display).toBe("none");
    await vi.advanceTimersByTimeAsync(2500);
    expect(t.probe).toHaveBeenCalledTimes(2);
    expect(t.reload).not.toHaveBeenCalled();
    t.online();
    t.online();
    await vi.advanceTimersByTimeAsync(9000);
    expect(t.probe).toHaveBeenCalledTimes(3);
    expect(t.fetch).toHaveBeenCalledWith("/remote/gate.css", expect.objectContaining({ credentials: "omit", cache: "no-store" }));
    expect(t.reload).toHaveBeenCalledOnce();
    expect(t.sent).toHaveLength(1);
  });

  it("온라인 복귀 시 응답 없는 기존 연결을 한 번만 검사한다", async () => {
    const t = boot();
    t.hello();
    t.online();
    t.online();
    expect(t.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2501);
    expect(t.reload).toHaveBeenCalledOnce();
  });

  it("10초 이상 숨어 있던 창만 복귀 때 연결을 확인한다", () => {
    const t = boot();
    t.hello();
    t.visibility("hidden");
    vi.advanceTimersByTime(9999);
    t.visibility("visible");
    expect(t.sent).toEqual([]);
    t.visibility("hidden");
    vi.advanceTimersByTime(10000);
    t.visibility("visible");
    expect(JSON.parse(String(t.sent[0]))).toMatchObject({ t: "invoke", cmd: "tray_status" });
  });

  it("복귀 확인에 답이 오면 곧바로 한 번 보내고 다시 읽지 않는다", async () => {
    const t = boot();
    t.hello();
    t.visibility("hidden");
    vi.advanceTimersByTime(11000);
    t.visibility("visible");
    vi.advanceTimersByTime(24);
    t.receive('{"t":"res","id":1,"ok":true,"b":null}');
    await Promise.resolve();
    expect(t.reports()).toEqual([{ t: "timing", v: 1, phase: "resume", data: { resume: { awayMs: 11000, probeMs: 24 } } }]);
    vi.advanceTimersByTime(2500);
    expect(t.reload).not.toHaveBeenCalled();
  });

  it("확인 시간 초과는 뒤이은 소켓 닫힘에 덮이지 않고 다음 boot에만 실린다", async () => {
    const t = boot();
    t.hello();
    t.visibility("hidden");
    vi.advanceTimersByTime(12000);
    t.visibility("visible");
    vi.advanceTimersByTime(2499);
    expect(t.socket.readyState).toBe(1);
    expect(t.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.socket.readyState).toBe(3);
    t.socket.onclose();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.reload).toHaveBeenCalledOnce();
    expect(t.reports()).toEqual([]);
    const next = boot();
    next.hello();
    next.mark("boot-done");
    expect(next.reports()[0].data.resume).toEqual({ awayMs: 12000, probeMs: 2500, reloaded: 1 });
    expect(storage.has(key)).toBe(false);
    vi.advanceTimersByTime(10000);
    expect(next.reports()[1].data.resume).toBeUndefined();
  });

  it.each([false, true])("소켓이 끊어지면 hello 여부와 수명을 남긴다 (ready=%s)", async (ready) => {
    const t = boot();
    if (ready) t.hello();
    vi.advanceTimersByTime(321);
    t.socket.close();
    t.socket.onclose();
    await vi.advanceTimersByTimeAsync(ready ? 1500 : 4000);
    expect(t.reload).toHaveBeenCalledOnce();
    expect(JSON.parse(storage.get(key)!)).toEqual({ closeReload: 1, readyBefore: Number(ready), aliveMs: 321 });
  });
});
