// 사이드 채팅의 Antigravity(agy) — 목록 문과 갈라 오기 문 · 권한(고정 허용 줄) · 가린 것 · 모델 차례 · 카드 몸 (계약 2026-12-02-agy-side-chat-contract.md §4 · §7)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { Key } from "$lib/i18n/keys";

vi.mock("$lib/i18n/i18n.svelte.js", async () => {
  const { translate: tr } = await import("$lib/i18n/dict");
  return { t: (key: Key, p?: Record<string, string | number>) => tr("ko", key, p) };
});

import { parseSideChats, sideChatCliOk, sideChatForkCliOk, sideChatForkSource, sideChatNewDefault, sideChatOfferedClis } from "$lib/side-chat";
import { PERM_AUTO_ICON, PERM_MANUAL_ICON, PERM_MODES, allowKeyLabel, policyResultIcon, policyResultKey } from "$lib/chat/perm-mode";
import { emptyLive, foldLive, pendingPermissions, policyResolved } from "$lib/side-chat-live";
import { sidePermView } from "$lib/chat/side-perm-view";
import { modelLabel, orderModels, orderModelsOf } from "$lib/model-order";
import { tierNowOf, tierRowsOf } from "$lib/chat-tile/spec";
import { cliSettingsWanted } from "$lib/chat/cli-settings-ask";
import type { AiCli } from "$lib/session";

const UUID = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const row = (id: string, name: string, installed = true): AiCli => ({ id, name, command: id, installed });
const DETECTED: AiCli[] = [row("claude", "Claude Code"), row("codex", "Codex"), row("gemini", "Gemini CLI"), row("agy", "Antigravity")];

describe("두 문 — 목록(agy 있음) · 갈라 오기(agy 없음)", () => {
  it("목록 문은 claude · codex · agy, 갈라 오기 문은 claude · codex", () => {
    expect(["claude", "codex", "agy", "gemini"].map(sideChatCliOk)).toEqual([true, true, true, false]);
    expect(["claude", "codex", "agy", "gemini"].map(sideChatForkCliOk)).toEqual([true, true, false, false]);
  });

  it("agy 타일의 대화는 사이드 채팅 · 오케스트레이션으로 갈라 오지 않는다", () => {
    expect(sideChatForkSource("local", true, { agent: "agy", id: UUID })).toBeNull();
    expect(sideChatForkSource("local", true, { agent: "codex", id: UUID })).toEqual({ agent: "codex", conv: UUID });
  });

  it("저장된 forkedFrom 의 agy 는 버린다 · agy 채팅 자체는 읽는다", () => {
    const f = parseSideChats(JSON.stringify({ chats: [{ id: "a1", cli: "agy", forkedFrom: { agent: "agy", conv: UUID } }] }));
    expect(f.chats[0].cli).toBe("agy");
    expect(f.chats[0].forkedFrom).toBeNull();
  });

  it("CLI 고르기는 설치 · 꺼 두지 않은 것만, list_ai_clis 차례(Claude · Codex 다음 Antigravity)", () => {
    expect(sideChatOfferedClis(DETECTED, []).map((c) => c.id)).toEqual(["claude", "codex", "agy"]);
    expect(sideChatOfferedClis(DETECTED, ["agy"]).map((c) => c.id)).toEqual(["claude", "codex"]);
    expect(sideChatOfferedClis([row("claude", "Claude Code"), row("agy", "Antigravity", false)], []).map((c) => c.id)).toEqual(["claude"]);
    expect(sideChatOfferedClis([row("agy", "Antigravity")], [])).toEqual([{ id: "agy", name: "Antigravity", command: "agy" }]);
  });

  it("새 채팅은 마지막 CLI 가 agy 면 agy 로 · 그 CLI 의 기억한 모델", () => {
    const offered = sideChatOfferedClis(DETECTED, []);
    const pick = sideChatNewDefault(offered, { cli: "agy", byCli: { agy: { model: "gemini-4-neon", effort: "high" } } });
    expect(pick).toMatchObject({ cli: { id: "agy" }, model: "gemini-4-neon", effort: "high" });
  });

  it("메인 PC 독 · 폰 · 첫 질문 채팅 만들기가 같은 문을 지난다 · 갈라 오기는 갈라 오기 문", () => {
    for (const f of ["./ChatDock.svelte", "./mobile/MobileChat.svelte", "./app/side-chat-ask.svelte.ts"]) {
      const s = src(f);
      expect(s, f).toContain("sideChatOfferedClis(");
      expect(s, f).not.toContain("offeredAiClis(");
    }
    expect(src("./app/side-chat-ask.svelte.ts")).toContain("sideChatForkSource(pane.kind");
    expect(src("./app/orchestration.svelte.ts")).toContain("sideChatForkSource(pane.kind");
    // 프로듀서 · 오케스트레이션의 CLI 타입은 넓히지 않는다
    expect(src("./side-chat-api.ts")).toContain('export type SideChatCli = "claude" | "codex";');
  });
});

describe("agy 채팅의 권한 — Claude · Codex 와 같은 칩 · 메뉴 · 카드 (계약 §7)", () => {
  it("고정 허용(`fixed`)은 고정 허용 낱말 · 방패 그림 · 끝난 한 줄로 · auto · remembered 는 기존 글 그대로", () => {
    expect(policyResultKey("fixed")).toBe("app.chatDock.perm.byFixed");
    expect(policyResultIcon("fixed")).toBe(PERM_MANUAL_ICON);
    expect(policyResolved("fixed")).toBe(true);
    expect(policyResultKey("auto")).toBe("app.chatDock.perm.byAuto");
    expect(policyResultIcon("auto")).toBe(PERM_AUTO_ICON);
    expect(policyResultKey("remembered")).toBe("app.chatDock.perm.byRemembered");
    expect(policyResultIcon("remembered")).toBe(PERM_MANUAL_ICON);
    expect(policyResultKey("human")).toBeNull();
  });

  it("허용 목록의 command 는 agy 에서 '셸 명령'(샌드박스가 없다) · 다른 열쇠와 다른 CLI 는 그대로", () => {
    const tr = (k: Key) => k;
    expect(allowKeyLabel("command", tr, "agy")).toBe("app.chatDock.permMode.kind.command.agy");
    expect(allowKeyLabel("command", tr, "codex")).toBe("app.chatDock.permMode.kind.command");
    expect(allowKeyLabel("fileChange", tr, "agy")).toBe("app.chatDock.permMode.kind.fileChange");
    expect(src("./chat/ChatPermMenu.svelte")).toContain("allowKeyLabel(kind, t, ctl.chat?.cli)");
  });

  it("permissionAuto{by:fixed} 는 허용된 끝난 줄로 접힌다", () => {
    const s = foldLive(emptyLive("running"), {
      t: "permissionAuto",
      requestId: "r1",
      kind: "mcpTool",
      title: "list_sessions",
      toolName: "mcp_aynx-sessions_list_sessions",
      by: "fixed",
    });
    const e = s.entries.find((x) => x.kind === "permission");
    expect(e && e.kind === "permission" ? e.resolved : null).toEqual({ decision: "allow", by: "fixed" });
    expect(pendingPermissions(s)).toEqual([]);
  });

  it("CLI 로 가르는 권한 가지가 없다 — 메뉴는 두 줄 · 칩은 서버 값 · 카드 단추 셋", () => {
    expect(PERM_MODES).toEqual(["manual", "auto"]);
    expect(src("./chat/ChatPermMenu.svelte")).toContain("{#each PERM_MODES as m (m)}");
    const ctl = src("./chat/side-chat-controls.svelte.ts");
    expect(ctl).toContain('readonly permMode = $derived<PermMode>(this.#live?.state.perm.mode ?? "manual");');
    expect(ctl).toContain("readonly permAllow = $derived<readonly string[]>(this.#live?.state.perm.allow ?? []);");
    const face = src("./SideChatFace.svelte");
    expect(face).toContain("const PERM_BUTTONS = 3;");
    expect(face).not.toMatch(/\{#if [^}]*\}\s*<button[^>]*?\s+data-side-chat-allow-chat/);
    expect(face).toContain("policyResultKey(r.by)");
  });
});

describe("agy 채팅에서 가린 것", () => {
  it("압축 · MCP 상태 줄 — 컨텍스트 풍선에 넘기지 않는다", () => {
    const face = src("./SideChatFace.svelte");
    expect(face).toContain("oncompact={ctl.agy ? undefined : (x) => ctl.compactFromPopover(x)}");
    expect(face).toContain("mcp={ctl.agy ? null : ctl.mcpSum}");
    expect(src("./chat/side-chat-controls.svelte.ts")).toContain("return !this.agy && !!l && l.attached");
  });

  it("속도 등급 · CLI 설정 읽기는 그 CLI 가 아니면 없다", () => {
    expect(tierNowOf("agy", "fast", { byModel: { m: [{ id: "fast", name: "Fast", description: "" }] }, thread: null }, "m")).toBeNull();
    expect(tierRowsOf("agy", null, { byModel: { m: [{ id: "fast", name: "Fast", description: "" }] }, thread: null }, "m")).toEqual([]);
    expect(cliSettingsWanted("agy", "", "ready")).toBe(false);
  });
});

describe("agy 모델 목록 — CLI 가 알린 차례 · 표시 이름", () => {
  it("agy 는 차례를 바꾸지 않고 다른 CLI 는 orderModels", () => {
    const list = ["gemini-4-neon", "claude-sonnet-5-1", "gemini-pro-orchestrator"];
    expect(orderModelsOf("agy", list)).toEqual(list);
    expect(orderModelsOf("claude", list)).toEqual(orderModels(list));
    expect(orderModelsOf("agy", list)).not.toBe(list);
  });

  it("이름은 채팅 타일과 같은 표시 함수", () => {
    expect(modelLabel("gemini-4-neon")).not.toBe("gemini-4-neon");
    expect(src("./chat/side-chat-controls.svelte.ts")).toContain("orderModelsOf(c.cli, sideChatModelChoices(");
  });
});

describe("agy 카드의 몸 — 서버의 제목 · 설명 글만으로", () => {
  const perm = (permKind: "command" | "fileChange" | "mcpTool" | "tool", toolName: string, title: string, detail: string) => ({ permKind, toolName, title, detail });

  it("셸 명령: 명령 = 설명 글(제목은 CLI 가 지은 한 줄)", () => {
    const v = sidePermView(perm("command", "run_command", "Run ls", "ls -la src"), "agy");
    expect(v.kind).toBe("command");
    expect(v.command).toEqual({ text: "ls -la src", cwd: null, truncated: false });
    expect(v.text).toBeNull();
  });

  it("파일 편집: 앞 줄들 = 파일 · 첫 @@ 부터 diff", () => {
    const v = sidePermView(perm("fileChange", "replace_file_content", "Edit a.ts", "src/a.ts\n@@ -1,1 +1,1 @@\n-old\n+new\n"), "agy");
    expect(v.kind).toBe("patch");
    expect(v.patch?.files).toEqual(["src/a.ts"]);
    expect(v.patch?.rows.map((r) => r.op + r.text)).toEqual(["hunk@@ -1,1 +1,1 @@", "-old", "+new"]);
  });

  it("파일 여럿: diff --git 머리부터", () => {
    const d = "a.ts\nb.ts\ndiff --git a/a.ts b/a.ts\n@@ -0,0 +1,1 @@\n+x\ndiff --git a/b.ts b/b.ts\n@@ -0,0 +1,1 @@\n+y\n";
    const v = sidePermView(perm("fileChange", "write_to_file", "Write files", d), "agy");
    expect(v.patch?.files).toEqual(["a.ts", "b.ts"]);
    expect(v.patch?.rows.filter((r) => r.op === "+").map((r) => r.text)).toEqual(["x", "y"]);
  });

  it("폴더 밖 읽기: 한 줄 경로는 read 대상, JSON 은 설명 글 그대로 · diff 없는 편집 · 외부 MCP 도구는 공통 길", () => {
    const r = sidePermView(perm("tool", "read_file", "File ../proj/package.json", "C:/proj/package.json"), "agy");
    expect([r.kind, r.target, r.text]).toEqual(["read", "C:/proj/package.json", null]);
    expect(sidePermView(perm("tool", "grep_search", "Search", '{\n  "q": "x"\n}'), "agy").text).toBe('{\n  "q": "x"\n}');
    expect(sidePermView(perm("fileChange", "edit", "Edit", '{\n  "path": "a"\n}'), "agy").text).toBe('{\n  "path": "a"\n}');
    const m = sidePermView(perm("mcpTool", "mcp__tavily__search", "search", '{"q":"x"}'), "agy");
    expect(m.kind).toBe("mcp");
    expect(m.mcp?.server).toBe("tavily");
  });

  it("같은 글이 Codex 면 Codex 꼴 그대로(제목 = 명령)", () => {
    expect(sidePermView(perm("command", "commandExecution", "ls -la src", "C:\\repo")).command?.text).toBe("ls -la src");
  });
});
