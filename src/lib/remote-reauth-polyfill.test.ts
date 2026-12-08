import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

// 관문 폴리필(`src-tauri/src/remote/polyfill.js`)의 `reauthTicket` 갈래 — 브라우저 없이 가짜 전역으로 파일을 그대로 돌린다.
const POLYFILL = readFileSync(fileURLToPath(new URL("../../src-tauri/src/remote/polyfill.js", import.meta.url)), "utf8");

type Reply = { status: number; data: Record<string, unknown> };
type ReauthCall = { cmd: string; hasMaster: boolean; submit?: (pw: string) => Promise<unknown> };

function boot(first: Reply) {
  const win: Record<string, unknown> = { addEventListener() {} };
  const meta = {
    getAttribute: () => JSON.stringify({ label: "remote-x-1", gen: 1, reauth: ["approve_operation"] }),
    remove() {},
  };
  const doc = {
    querySelector: (sel: string) => (sel === 'meta[name="aynx-remote"]' ? meta : null),
    documentElement: { lang: "ko" },
    addEventListener() {},
  };
  const loc = { protocol: "https:", host: "mypc.example", origin: "https://mypc.example", reload() {} };
  // 열리지 않는 소켓 — 재확인 길은 ws 를 쓰지 않는다.
  class FakeSocket {
    readyState = 0;
    binaryType = "";
    onmessage: unknown = null;
    onclose: unknown = null;
    onerror: unknown = null;
    send() {}
    close() {}
  }
  class FakeObserver {
    observe() {}
  }
  const bodies: unknown[] = [];
  const fetch = vi.fn(async (_url: string, init: { body: string }) => {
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
  new Function("window", "document", "location", "WebSocket", "fetch", "MutationObserver", POLYFILL)(
    win,
    doc,
    loc,
    FakeSocket,
    fetch,
    FakeObserver,
  );
  const reauth = win.__AYNX_REMOTE_REAUTH__ as (what: string) => Promise<boolean>;
  return { reauth, calls, bodies };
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
