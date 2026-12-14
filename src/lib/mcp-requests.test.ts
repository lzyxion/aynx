import { describe, expect, it } from "vitest";
import type { AiMcpServer } from "$lib/settings/model/schema";
import type { PlanTilePane } from "$lib/plan-tiles";
import {
  launchLine,
  mcpRequestNotes,
  notesWarn,
  registeredServer,
  requestsByPane,
  secretNames,
  type McpRequest,
} from "$lib/mcp-requests";

const stdio = (command: string, args: string[] = []): AiMcpServer => ({ name: "s", enabled: true, transport: "stdio", command, args });
const http = (url: string, headers: string[] = []): AiMcpServer => ({
  name: "h",
  enabled: true,
  transport: "http",
  url,
  headers: headers.map((name) => ({ name, secret_ref: "" })),
});

function req(id: string, origin: McpRequest["origin"], createdMs = 0): McpRequest {
  return { requestId: id, server: stdio("npx"), summary: "x", requestedBy: null, origin, createdMs, expiresMs: createdMs + 1000 };
}

describe("requestsByPane", () => {
  it("짝짓기는 작업안 카드와 같다 — 터미널은 세션 스트림 · 채팅 타일은 chatId · 짝 없는 요청은 빠진다", () => {
    const panes: PlanTilePane[] = [
      { id: "p1", kind: "local", historyStreamId: "s-1" } as PlanTilePane,
      { id: "p2", kind: "chat", chat: { chatId: "c-1" } } as PlanTilePane,
    ];
    const map = requestsByPane(
      [
        req("b", { kind: "tile", stream: "s-1" }, 20),
        req("a", { kind: "tile", stream: "s-1" }, 10),
        req("c", { kind: "chatTile", chat: "c-1" }),
        req("gone", { kind: "tile", stream: "nope" }),
      ],
      panes,
    );
    expect(map.get("p1")?.map((r) => r.requestId)).toEqual(["a", "b"]);
    expect(map.get("p2")?.map((r) => r.requestId)).toEqual(["c"]);
    expect(map.size).toBe(2);
  });
});

describe("mcpRequestNotes", () => {
  it("판을 고정하지 않은 패키지 실행기", () => {
    expect(mcpRequestNotes(stdio("npx", ["-y", "@scope/pkg"]))).toContain("unpinned");
    expect(mcpRequestNotes(stdio("npx", ["-y", "pkg@latest"]))).toContain("unpinned");
    expect(mcpRequestNotes(stdio("npx", ["-y", "@scope/pkg@1.2.3"]))).not.toContain("unpinned");
    expect(mcpRequestNotes(stdio("C:/x/npx.cmd", ["pkg@0.4.0"]))).toEqual([]);
    expect(mcpRequestNotes(stdio("uvx", ["mcp-server-git"]))).toContain("unpinned");
    expect(mcpRequestNotes(stdio("uvx", ["mcp-server-git==0.6.2"]))).not.toContain("unpinned");
    expect(mcpRequestNotes(stdio("uvx", ["--from", "git+https://x", "srv"]))).toContain("unpinned");
    expect(mcpRequestNotes(stdio("pnpm", ["dlx", "pkg"]))).toContain("unpinned");
    expect(mcpRequestNotes(stdio("node", ["server.js"]))).toEqual([]);
  });

  it("셸 해석기", () => {
    expect(mcpRequestNotes(stdio("cmd", ["/c", "x"]))).toEqual(["shell"]);
    expect(mcpRequestNotes(stdio("powershell.exe"))).toEqual(["shell"]);
    expect(mcpRequestNotes(stdio("/bin/bash", ["-c", "x"]))).toEqual(["shell"]);
  });

  it("HTTP — 바깥 · 평문 · 머리글 없으면 로그인이 필요할 수 있음 · 루프백은 이 PC", () => {
    expect(mcpRequestNotes(http("https://mcp.example.com/mcp"))).toEqual(["external", "mayNeedLogin"]);
    expect(mcpRequestNotes(http("https://mcp.example.com/mcp", ["Authorization"]))).toEqual(["external"]);
    expect(mcpRequestNotes(http("http://mcp.example.com/mcp", ["X"]))).toEqual(["external", "plainHttp"]);
    expect(mcpRequestNotes(http("http://127.0.0.1:3000/mcp"))).toEqual(["local"]);
    expect(mcpRequestNotes(http("http://[::1]:3000/mcp"))).toEqual(["local"]);
    expect(mcpRequestNotes(http("not a url"))).toEqual([]);
  });

  it("경고 쪽은 고정 안 됨 · 셸 · 평문뿐", () => {
    expect(notesWarn(["external", "mayNeedLogin", "local"])).toBe(false);
    expect(notesWarn(["external", "plainHttp"])).toBe(true);
  });
});

describe("모양", () => {
  it("실행 줄 전문 · 비밀 칸 이름", () => {
    expect(launchLine(stdio("npx", ["-y", "a b"]))).toBe("npx -y a b");
    expect(launchLine(http("https://x/mcp"))).toBe("https://x/mcp");
    expect(secretNames(http("https://x", ["Authorization"]))).toEqual(["Authorization"]);
    expect(secretNames({ ...stdio("npx"), env: [{ name: "KEY", secret_ref: "" }] })).toEqual(["KEY"]);
  });

  it("등록할 서버 — 켬 · 고른 대상 · 볼트 참조만 바꾼다", () => {
    const s = { ...http("https://x/mcp", ["Authorization"]), agents: ["claude"] };
    expect(registeredServer(s, undefined, [{ name: "Authorization", secret_ref: "r1" }])).toEqual({
      name: "h",
      enabled: true,
      transport: "http",
      url: "https://x/mcp",
      headers: [{ name: "Authorization", secret_ref: "r1" }],
    });
    expect(registeredServer(stdio("npx"), ["codex"], [])).toEqual({ ...stdio("npx"), agents: ["codex"] });
  });

  it("OAuth client 칸은 등록할 서버에 그대로 실린다", () => {
    const s: AiMcpServer = { ...http("https://x/mcp"), headers: undefined, oauth: { client_id: "client-123", callback_port: 8765 } };
    expect(registeredServer(s, undefined, []).oauth).toEqual({ client_id: "client-123", callback_port: 8765 });
  });
});
