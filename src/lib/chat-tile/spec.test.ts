import { describe, expect, it } from "vitest";
import {
  chatSpecWithConv,
  chatTileIdOk,
  chatTileModesOf,
  lastModeOk,
  mergeSeen,
  newChatTileId,
  parseChatTileSpec,
  parseCliSeen,
  parseChatTileLast,
  sameSeen,
  saveChatTileSpec,
  seenSpecOf,
  tierOffered,
  tierOptions,
  tiersOf,
} from "./spec";
import type { ChatTileSpec } from "$lib/session/spec";
import { clonePane, leafOf, listPanes, newChatTilePane } from "$lib/session";
import { parseNode, restoreNode, saveNode } from "$lib/tabs";
import { sanitizePane } from "$lib/mirror/snapshot";

const ID = "ct-0f8fad5b-d9cb-469f-a165-70867728950e";
const CONV = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

describe("채팅 잎 id", () => {
  it("새 id 는 ct- + 소문자 uuid 이고 판정을 지난다", () => {
    const id = newChatTileId();
    expect(id).toMatch(/^ct-[0-9a-f-]{36}$/);
    expect(chatTileIdOk(id)).toBe(true);
    expect(newChatTileId()).not.toBe(id);
  });

  it("다른 종류 · 대문자 · 모양이 틀린 id 는 거절한다", () => {
    expect(chatTileIdOk(ID)).toBe(true);
    expect(chatTileIdOk("pc-0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(false);
    expect(chatTileIdOk("ct-0F8FAD5B-D9CB-469F-A165-70867728950E")).toBe(false);
    expect(chatTileIdOk("ct-abc")).toBe(false);
    expect(chatTileIdOk(42)).toBe(false);
  });
});

describe("parseChatTileSpec", () => {
  it("id · cli 가 틀리면 null", () => {
    expect(parseChatTileSpec(null)).toBeNull();
    expect(parseChatTileSpec([])).toBeNull();
    expect(parseChatTileSpec({ chatId: "ct-bad", cli: "claude" })).toBeNull();
    expect(parseChatTileSpec({ chatId: ID, cli: "gemini" })).toBeNull();
    expect(parseChatTileSpec({ chatId: ID })).toBeNull();
  });

  it("틀린 칸은 빈 값으로 떨어진다 · conv 는 모양이 맞을 때만", () => {
    expect(
      parseChatTileSpec({ chatId: ID, cli: "codex", model: "gpt 5; rm", effort: 3, cwd: "x".repeat(4097), conv: "../../etc", extra: 1 }),
    ).toEqual({ chatId: ID, cli: "codex", model: "", effort: "", cwd: "" });
    expect(parseChatTileSpec({ chatId: ID, cli: "claude", model: "opus", effort: "high", cwd: "C:/src/proj", conv: CONV })).toEqual({
      chatId: ID,
      cli: "claude",
      model: "opus",
      effort: "high",
      cwd: "C:/src/proj",
      conv: CONV,
    });
  });

  it("permMode — CLI 별로 받을 수 있는 값만 · 아니면 칸만 버리고 잎은 산다", () => {
    const base = { chatId: ID, model: "", effort: "", cwd: "" };
    expect(parseChatTileSpec({ ...base, cli: "claude", permMode: "acceptEdits" })?.permMode).toBe("acceptEdits");
    expect(parseChatTileSpec({ ...base, cli: "claude", permMode: "auto" })?.permMode).toBe("auto");
    for (const m of ["readOnly", "auto", "autoReview", "fullAccess"]) expect(parseChatTileSpec({ ...base, cli: "codex", permMode: m })?.permMode).toBe(m);
    for (const [cli, bad] of [
      ["claude", "bypassPermissions"],
      ["claude", "dontAsk"],
      ["claude", "readOnly"],
      ["claude", "fullAccess"],
      ["codex", "acceptEdits"],
      ["codex", "default"],
      ["codex", 3],
    ] as const) {
      const out = parseChatTileSpec({ ...base, cli, permMode: bad });
      expect(out).not.toBeNull();
      expect(out).not.toHaveProperty("permMode");
    }
  });

  it("Antigravity — 복원 · 권한 모드는 Claude 와 같은 넷 · 협업 모드와 속도 등급은 없다", () => {
    const base = { chatId: ID, model: "gemini-4-neon", effort: "high", cwd: "C:/w", conv: "0a000000-0000-4000-8000-000000000001" };
    expect(parseChatTileSpec({ ...base, cli: "agy" })).toEqual({ ...base, cli: "agy" });
    for (const m of ["default", "acceptEdits", "auto", "plan"]) expect(parseChatTileSpec({ ...base, cli: "agy", permMode: m })?.permMode).toBe(m);
    for (const bad of ["accept-edits", "readOnly", "fullAccess", "bypassPermissions"]) {
      expect(parseChatTileSpec({ ...base, cli: "agy", permMode: bad })).not.toHaveProperty("permMode");
    }
    const out = parseChatTileSpec({ ...base, cli: "agy", collabMode: "plan", tier: "priority" });
    expect(out).not.toHaveProperty("collabMode");
    expect(out).not.toHaveProperty("tier");
    expect(chatTileModesOf("agy", "plan", "plan")).toEqual({ permMode: "plan", collabMode: null });
  });

  it("옛 Codex permMode plan → readOnly + collabMode plan(넓은 권한으로 되살리지 않는다) · Claude plan 은 그대로", () => {
    const base = { chatId: ID, model: "", effort: "", cwd: "" };
    expect(parseChatTileSpec({ ...base, cli: "codex", permMode: "plan" })).toEqual({ ...base, cli: "codex", permMode: "readOnly", collabMode: "plan" });
    // 협업 칸이 따로 있으면 그것을 지킨다 — 권한은 여전히 readOnly
    expect(parseChatTileSpec({ ...base, cli: "codex", permMode: "plan", collabMode: "default" })).toMatchObject({ permMode: "readOnly", collabMode: "default" });
    const claude = parseChatTileSpec({ ...base, cli: "claude", permMode: "plan", collabMode: "plan" });
    expect(claude?.permMode).toBe("plan");
    expect(claude).not.toHaveProperty("collabMode");
  });

  it("collabMode — Codex 만 · default · plan 만 · 권한 모드와 따로", () => {
    const base = { chatId: ID, model: "", effort: "", cwd: "" };
    expect(parseChatTileSpec({ ...base, cli: "codex", collabMode: "plan" })).toEqual({ ...base, cli: "codex", collabMode: "plan" });
    expect(parseChatTileSpec({ ...base, cli: "codex", permMode: "fullAccess", collabMode: "default" })).toMatchObject({ permMode: "fullAccess", collabMode: "default" });
    for (const bad of ["Plan", "readOnly", "", 3, null]) expect(parseChatTileSpec({ ...base, cli: "codex", collabMode: bad })).not.toHaveProperty("collabMode");
  });

  it("chatTileModesOf — 서버 값도 같은 이주 · 틀린 값은 null", () => {
    expect(chatTileModesOf("codex", "plan", null)).toEqual({ permMode: "readOnly", collabMode: "plan" });
    expect(chatTileModesOf("codex", "auto", "plan")).toEqual({ permMode: "auto", collabMode: "plan" });
    expect(chatTileModesOf("codex", "bypass", "x")).toEqual({ permMode: null, collabMode: null });
    expect(chatTileModesOf("claude", "plan", "plan")).toEqual({ permMode: "plan", collabMode: null });
    expect(chatTileModesOf("gemini", "plan", "plan")).toEqual({ permMode: null, collabMode: null });
  });
});

describe("saveChatTileSpec", () => {
  it("permMode 는 conv 뒤 · collabMode 는 그 뒤 · 없으면 칸 없음", () => {
    const out = saveChatTileSpec({ permMode: "readOnly", conv: CONV, cwd: "", effort: "", model: "", cli: "codex", chatId: ID });
    expect(Object.keys(out)).toEqual(["chatId", "cli", "model", "effort", "cwd", "conv", "permMode"]);
    const both = saveChatTileSpec({ tier: "priority", collabMode: "plan", permMode: "readOnly", cwd: "", effort: "", model: "", cli: "codex", chatId: ID });
    expect(Object.keys(both)).toEqual(["chatId", "cli", "model", "effort", "cwd", "permMode", "collabMode", "tier"]);
    expect(Object.keys(saveChatTileSpec({ chatId: ID, cli: "codex", model: "", effort: "", cwd: "", permMode: "auto" }))).toEqual([
      "chatId",
      "cli",
      "model",
      "effort",
      "cwd",
      "permMode",
    ]);
  });

  it("키 순서가 chatId · cli · model · effort · cwd · conv 로 고정이다", () => {
    const messy = { conv: CONV, cwd: "C:/a", effort: "", model: "", cli: "claude", chatId: ID } as ChatTileSpec;
    const out = saveChatTileSpec(messy);
    expect(Object.keys(out)).toEqual(["chatId", "cli", "model", "effort", "cwd", "conv"]);
    expect(JSON.stringify(out)).toBe(JSON.stringify({ chatId: ID, cli: "claude", model: "", effort: "", cwd: "C:/a", conv: CONV }));
    expect(Object.keys(saveChatTileSpec({ ...messy, conv: undefined }))).toEqual(["chatId", "cli", "model", "effort", "cwd"]);
  });

  it("forkFrom — conv 없을 때 유지(agy 도) · 첫 턴 뒤 conv 승격 시 제거 · 복제는 버린다", () => {
    const base = { chatId: ID, cli: "claude" as const, model: "", effort: "", cwd: "C:/wt" };
    expect(parseChatTileSpec({ ...base, forkFrom: CONV })).toEqual({ ...base, forkFrom: CONV });
    expect(parseChatTileSpec({ ...base, cli: "codex", forkFrom: CONV })).toEqual({ ...base, cli: "codex", forkFrom: CONV });
    // conv 가 이미 있으면 forkFrom 은 버린다
    expect(parseChatTileSpec({ ...base, conv: CONV, forkFrom: "2c5e28ba-2fa1-11d2-883f-0016d3cca427" })).toEqual({ ...base, conv: CONV });
    // agy 도 대화 끝에서 분기한다(리로드해도 포크가 새 대화로 바뀌지 않게) · 틀린 id 는 버린다
    expect(parseChatTileSpec({ ...base, cli: "agy", forkFrom: CONV })).toEqual({ ...base, cli: "agy", forkFrom: CONV });
    expect(parseChatTileSpec({ ...base, forkFrom: "bad id" })).not.toHaveProperty("forkFrom");

    const saved = saveChatTileSpec({ ...base, forkFrom: CONV, tier: undefined });
    expect(Object.keys(saved)).toEqual(["chatId", "cli", "model", "effort", "cwd", "forkFrom"]);
    expect(saveChatTileSpec({ ...base, conv: CONV, forkFrom: CONV })).not.toHaveProperty("forkFrom");

    const promoted = chatSpecWithConv({ ...base, forkFrom: CONV }, "2c5e28ba-2fa1-11d2-883f-0016d3cca427", false);
    expect(promoted).toEqual({ ...base, conv: "2c5e28ba-2fa1-11d2-883f-0016d3cca427" });
    expect(promoted).not.toHaveProperty("forkFrom");
    expect(chatSpecWithConv({ ...base, conv: CONV, forkFrom: CONV }, CONV, false)).toEqual({ ...base, conv: CONV });

    const copy = clonePane(newChatTilePane({ ...base, forkFrom: CONV }));
    expect(copy.chat).not.toHaveProperty("forkFrom");
  });

  it("forkAt — [여기서 분기]의 기준점 · forkFrom 과 함께만 · uuid 꼴만 · 첫 턴 뒤 · 복제에서 함께 버린다", () => {
    const AT = "aaaaaaa1-0000-4000-8000-000000000001";
    const base = { chatId: ID, cli: "claude" as const, model: "", effort: "", cwd: "C:/wt" };
    expect(parseChatTileSpec({ ...base, forkFrom: CONV, forkAt: AT })).toEqual({ ...base, forkFrom: CONV, forkAt: AT });
    expect(parseChatTileSpec({ ...base, cli: "codex", forkFrom: CONV, forkAt: AT })).toEqual({ ...base, cli: "codex", forkFrom: CONV, forkAt: AT });
    expect(parseChatTileSpec({ ...base, forkAt: AT }), "포크가 아니면 버린다").not.toHaveProperty("forkAt");
    expect(parseChatTileSpec({ ...base, conv: CONV, forkFrom: CONV, forkAt: AT })).toEqual({ ...base, conv: CONV });
    expect(parseChatTileSpec({ ...base, forkFrom: CONV, forkAt: "../x" })).not.toHaveProperty("forkAt");
    expect(parseChatTileSpec({ ...base, cli: "agy", forkFrom: CONV, forkAt: AT })).toEqual({ ...base, cli: "agy", forkFrom: CONV });
    expect(saveChatTileSpec({ ...base, cli: "agy", forkFrom: CONV, forkAt: AT })).not.toHaveProperty("forkAt");

    expect(Object.keys(saveChatTileSpec({ ...base, forkFrom: CONV, forkAt: AT }))).toEqual(["chatId", "cli", "model", "effort", "cwd", "forkFrom", "forkAt"]);
    expect(saveChatTileSpec({ ...base, conv: CONV, forkFrom: CONV, forkAt: AT })).not.toHaveProperty("forkAt");
    expect(saveChatTileSpec({ ...base, forkAt: AT })).not.toHaveProperty("forkAt");

    const promoted = chatSpecWithConv({ ...base, forkFrom: CONV, forkAt: AT }, "2c5e28ba-2fa1-11d2-883f-0016d3cca427", false);
    expect(promoted).toEqual({ ...base, conv: "2c5e28ba-2fa1-11d2-883f-0016d3cca427" });

    const copy = clonePane(newChatTilePane({ ...base, forkFrom: CONV, forkAt: AT }));
    expect(copy.chat).not.toHaveProperty("forkAt");
  });

  it("history — 스웜 뒤 채팅 타일의 앞 대화 사슬 · conv 가 서도 남는다 · 원격 · 복제는 버린다", () => {
    const P = "2c5e28ba-2fa1-11d2-883f-0016d3cca427";
    const base = { chatId: ID, cli: "agy" as const, model: "", effort: "", cwd: "C:/wt" };
    expect(parseChatTileSpec({ ...base, history: [P, CONV, "bad id", 3, P] })?.history).toEqual([P, CONV]);
    expect(parseChatTileSpec({ ...base, history: [] })).not.toHaveProperty("history");
    expect(parseChatTileSpec({ ...base, history: "x" })).not.toHaveProperty("history");
    expect(parseChatTileSpec({ ...base, cli: "claude", host: { alias: "dev-01" }, history: [P] })).not.toHaveProperty("history");
    expect(Object.keys(saveChatTileSpec({ ...base, forkFrom: P, history: [P, CONV] }))).toEqual(["chatId", "cli", "model", "effort", "cwd", "forkFrom", "history"]);
    // 첫 턴 뒤 forkFrom 은 지우고 사슬은 남긴다 — 새 턴 뒤에도 화면이 앞 대화를 잇는다
    expect(chatSpecWithConv({ ...base, forkFrom: P, history: [P, CONV] }, "3c5e28ba-2fa1-11d2-883f-0016d3cca427", false)).toEqual({
      ...base,
      conv: "3c5e28ba-2fa1-11d2-883f-0016d3cca427",
      history: [P, CONV],
    });
    expect(clonePane(newChatTilePane({ ...base, history: [P] })).chat).not.toHaveProperty("history");
  });

  it("albums — history 와 같은 규칙(conv 가 서도 남는다 · 원격 · 복제는 버린다)", () => {
    const P = "2c5e28ba-2fa1-11d2-883f-0016d3cca427";
    const base = { chatId: ID, cli: "claude" as const, model: "", effort: "", cwd: "C:/wt" };
    const seg = { runId: "run-a86ba3b7", chat: "pc-0f1e2d3c-4b5a-4697-8877-aabbccddeeff", conv: P, from: 1000, until: 2000 };
    expect(parseChatTileSpec({ ...base, albums: [seg, { runId: "bad id" }] })?.albums).toEqual([seg]);
    expect(parseChatTileSpec({ ...base, albums: [] })).not.toHaveProperty("albums");
    expect(parseChatTileSpec({ ...base, host: { alias: "dev-01" }, albums: [seg] })).not.toHaveProperty("albums");
    expect(saveChatTileSpec({ ...base, history: [P], albums: [seg] }).albums).toEqual([seg]);
    expect(chatSpecWithConv({ ...base, conv: P, albums: [seg] }, "3c5e28ba-2fa1-11d2-883f-0016d3cca427", false)?.albums).toEqual([seg]);
    expect(clonePane(newChatTilePane({ ...base, albums: [seg] })).chat).not.toHaveProperty("albums");
  });

  it("host — 원격 채팅 타일(Claude · Codex 만) · cwd 뒤 · 틀린 호스트 · agy 면 잎을 버린다 · 포크는 버린다", () => {
    const base = { chatId: ID, cli: "claude" as const, model: "", effort: "", cwd: "/srv/api" };
    const remote = { ...base, host: { alias: "dev-01" } };
    expect(parseChatTileSpec(remote)).toEqual(remote);
    expect(parseChatTileSpec({ ...remote, cli: "codex" })).toEqual({ ...remote, cli: "codex" });
    const adhoc = { ...base, host: { alias: "me@box:2222", adhoc: { host: "box", user: "me", port: 2222 } } };
    expect(parseChatTileSpec(adhoc)).toEqual(adhoc);
    expect(parseChatTileSpec({ ...base, host: { alias: "  dev-01 " } })?.host).toEqual({ alias: "dev-01" });
    for (const host of [null, "dev-01", { alias: "" }, { alias: "a\tb" }, { alias: "x".repeat(256) }, { alias: "dev", adhoc: { host: " " } }]) {
      expect(parseChatTileSpec({ ...base, host }), JSON.stringify(host)).toBeNull();
    }
    expect(parseChatTileSpec({ ...remote, cli: "agy" })).toBeNull();
    expect(parseChatTileSpec({ ...remote, forkFrom: CONV })).not.toHaveProperty("forkFrom");

    const saved = saveChatTileSpec({ ...remote, conv: CONV, host: { alias: "dev-01", token: "no" } as unknown as { alias: string } });
    expect(Object.keys(saved)).toEqual(["chatId", "cli", "model", "effort", "cwd", "host", "conv"]);
    expect(saved.host).toEqual({ alias: "dev-01" });
    expect(Object.keys(saveChatTileSpec(adhoc).host ?? {})).toEqual(["alias", "adhoc"]);

    // 탭 저장 ↔ 복원 · 원격 거울 · 분할 복제(같은 호스트의 새 대화)가 호스트를 잇는다
    const pane = newChatTilePane({ ...remote, conv: CONV });
    const back = listPanes(restoreNode(parseNode(JSON.parse(JSON.stringify(saveNode(leafOf(pane)))))!))[0];
    expect(back.chat?.host).toEqual({ alias: "dev-01" });
    expect(sanitizePane(pane).chat?.host).toEqual({ alias: "dev-01" });
    const copy = clonePane(pane);
    expect(copy.chat?.host).toEqual({ alias: "dev-01" });
    expect(copy.chat).not.toHaveProperty("conv");
  });
});

describe("seen — 타일이 기억한 CLI 기본(표시 전용)", () => {
  const base = { chatId: ID, cli: "codex" as const, model: "", effort: "", cwd: "" };

  it("낱말만 싣는다 — 틀린 모델은 칸째 · 틀린 강도는 강도만 버린다", () => {
    expect(parseChatTileSpec({ ...base, seen: { model: "gpt-6.2-sol", effort: "high" } })?.seen).toEqual({ model: "gpt-6.2-sol", effort: "high" });
    expect(parseChatTileSpec({ ...base, seen: { model: "gpt-6.2-sol", effort: "a b" } })?.seen).toEqual({ model: "gpt-6.2-sol" });
    for (const bad of [{ model: "gpt x" }, { model: "" }, "gpt-x", { effort: "high" }, null]) {
      const out = parseChatTileSpec({ ...base, seen: bad });
      expect(out).not.toBeNull();
      expect(out).not.toHaveProperty("seen");
    }
  });

  it("저장 꼴 — tier 뒤 맨 끝 · 안은 model · effort 순서 · 모르는 강도는 칸 없음 · 왕복", () => {
    const out = saveChatTileSpec({ seen: { effort: "high", model: "gpt-6.2-sol" }, tier: "priority", permMode: "auto", conv: CONV, ...base });
    expect(Object.keys(out)).toEqual(["chatId", "cli", "model", "effort", "cwd", "conv", "permMode", "tier", "seen"]);
    expect(JSON.stringify(out.seen)).toBe('{"model":"gpt-6.2-sol","effort":"high"}');
    expect(parseChatTileSpec(JSON.parse(JSON.stringify(out)))).toEqual(out);
    expect(saveChatTileSpec({ ...base, seen: { model: "claude-fable-5-2" } }).seen).toEqual({ model: "claude-fable-5-2" });
    expect(saveChatTileSpec({ ...base, seen: { model: "bad model" } })).not.toHaveProperty("seen");
  });

  it("mergeSeen — 같은 모델에 강도 모름이면 기억한 강도를 지키고 · 모델이 다르면 통째로", () => {
    const prev = { model: "claude-fable-5-2", effort: "high" };
    expect(mergeSeen(prev, { model: "claude-fable-5-2", effort: null })).toEqual(prev);
    expect(mergeSeen(prev, { model: "claude-fable-5-2", effort: "low" })).toEqual({ model: "claude-fable-5-2", effort: "low" });
    expect(mergeSeen(prev, { model: "opus", effort: null })).toEqual({ model: "opus", effort: null });
    expect(mergeSeen(null, { model: "opus", effort: null })).toEqual({ model: "opus", effort: null });
    expect([sameSeen(prev, { ...prev }), sameSeen(prev, null), sameSeen(null, null)]).toEqual([true, false, true]);
    expect(seenSpecOf({ model: "opus", effort: null })).toEqual({ model: "opus" });
  });

  it("parseCliSeen — CLI 별 기억 · 틀린 줄 · 깨진 글은 버린다", () => {
    expect(parseCliSeen(JSON.stringify({ claude: { model: "claude-fable-5-2", effort: null }, codex: { model: "gpt x" }, gemini: { model: "g" } }))).toEqual({
      claude: { model: "claude-fable-5-2", effort: null },
    });
    for (const bad of [null, "", "{", "[]", "3"]) expect(parseCliSeen(bad)).toEqual({});
  });

  it("parseChatTileLast — 서버 표 · 사건 몸 · CLI 별 모델 · 강도(Default 도) · 낱말이 틀린 줄은 버리고 계획 · 칩 밖 모드는 칸만", () => {
    expect(
      parseChatTileLast({
        claude: { model: "opus", effort: "high", permMode: "auto" },
        codex: { model: "", effort: "", permMode: "readOnly" },
        gemini: { model: "g", effort: "" },
      }),
    ).toEqual({ claude: { model: "opus", effort: "high", permMode: "auto" }, codex: { model: "", effort: "", permMode: "readOnly" } });
    for (const bad of ["plan", "bypassPermissions", "dontAsk", "readOnly", "custom", 3]) {
      expect(parseChatTileLast({ claude: { model: "", effort: "", permMode: bad } })).toEqual({ claude: { model: "", effort: "" } });
    }
    // Codex — 계획은 권한 모드가 아니다 · 칩 넷은 다 기억한다(전체 접근도)
    for (const bad of ["acceptEdits", "plan", "default", "dangerFullAccess"]) {
      expect(parseChatTileLast({ codex: { model: "", effort: "", permMode: bad } })).toEqual({ codex: { model: "", effort: "" } });
    }
    for (const ok of ["auto", "autoReview", "readOnly", "fullAccess"]) {
      expect(parseChatTileLast({ codex: { model: "", effort: "", permMode: ok } })).toEqual({ codex: { model: "", effort: "", permMode: ok } });
    }
    expect(parseChatTileLast({ claude: { model: "a b", effort: "" }, codex: { model: "gpt" } })).toEqual({});
    expect(parseChatTileLast({ claude: { model: "x".repeat(65), effort: "" }, codex: ["gpt", "high"] })).toEqual({});
    for (const bad of [null, undefined, "", "{}", [], 3]) expect(parseChatTileLast(bad)).toEqual({});
    expect([lastModeOk("claude", "acceptEdits"), lastModeOk("claude", "plan"), lastModeOk("codex", "auto"), lastModeOk("claude", "dontAsk")]).toEqual([true, false, true, false]);
    expect([lastModeOk("claude", "auto"), lastModeOk("codex", "fullAccess"), lastModeOk("codex", "plan"), lastModeOk("codex", "autoReview")]).toEqual([true, true, false, true]);
  });

  it("parseChatTileLast — 자동 압축 기준은 5..=95 정수만 · 틀리면 칸만 버리고 줄은 남긴다", () => {
    expect(parseChatTileLast({ codex: { model: "", effort: "", compactAt: 55 } })).toEqual({ codex: { model: "", effort: "", compactAt: 55 } });
    expect(parseChatTileLast({ claude: { model: "", effort: "", compactAt: 5 }, codex: { model: "", effort: "", compactAt: 95 } })).toEqual({
      claude: { model: "", effort: "", compactAt: 5 },
      codex: { model: "", effort: "", compactAt: 95 },
    });
    for (const bad of [4, 96, 55.5, "55", null, -1, Number.NaN]) {
      expect(parseChatTileLast({ claude: { model: "", effort: "", compactAt: bad } })).toEqual({ claude: { model: "", effort: "" } });
    }
  });

  it("Antigravity 행 — 기억(`chat_tile_last` · CLI 별 기본)에 산다 · 계획은 기억하지 않는다", () => {
    expect(parseChatTileLast({ agy: { model: "gemini-4-neon", effort: "high", permMode: "acceptEdits" } })).toEqual({
      agy: { model: "gemini-4-neon", effort: "high", permMode: "acceptEdits" },
    });
    expect(parseChatTileLast({ agy: { model: "", effort: "", permMode: "plan" } })).toEqual({ agy: { model: "", effort: "" } });
    expect([lastModeOk("agy", "auto"), lastModeOk("agy", "default"), lastModeOk("agy", "plan"), lastModeOk("agy", "readOnly")]).toEqual([true, true, false, false]);
    expect(parseCliSeen(JSON.stringify({ agy: { model: "gemini-4-neon", effort: "high" } }))).toEqual({ agy: { model: "gemini-4-neon", effort: "high" } });
  });
});

describe("tier — Codex 속도 등급(명세에는 이 칸 하나)", () => {
  const base = { chatId: ID, model: "", effort: "", cwd: "" };

  it("Codex 만 · word 꼴 · 1–32 자 · 아니면 칸만 버린다", () => {
    expect(parseChatTileSpec({ ...base, cli: "codex", tier: "priority" })?.tier).toBe("priority");
    expect(parseChatTileSpec({ ...base, cli: "codex", tier: "x".repeat(32) })?.tier).toBe("x".repeat(32));
    for (const bad of ["", "x".repeat(33), "pri ority", "a;b", 3, null]) {
      const out = parseChatTileSpec({ ...base, cli: "codex", tier: bad });
      expect(out).not.toBeNull();
      expect(out).not.toHaveProperty("tier");
    }
    expect(parseChatTileSpec({ ...base, cli: "claude", tier: "priority" })).not.toHaveProperty("tier");
  });

  it("저장 키 순서 — permMode 뒤 · 없으면 칸 없음", () => {
    const out = saveChatTileSpec({ tier: "priority", permMode: "readOnly", conv: CONV, cwd: "", effort: "", model: "", cli: "codex", chatId: ID });
    expect(Object.keys(out)).toEqual(["chatId", "cli", "model", "effort", "cwd", "conv", "permMode", "tier"]);
    expect(Object.keys(saveChatTileSpec({ chatId: ID, cli: "codex", model: "", effort: "", cwd: "", tier: "priority" }))).toEqual(["chatId", "cli", "model", "effort", "cwd", "tier"]);
    expect(saveChatTileSpec({ chatId: ID, cli: "codex", model: "", effort: "", cwd: "" })).not.toHaveProperty("tier");
  });

  it("탭 저장 ↔ 복원 · 원격 거울 · 분할 복제가 칸을 잇는다(권한 모드와 달리 복제도 물려받는다)", () => {
    const chat: ChatTileSpec = { chatId: ID, cli: "codex", model: "gpt-6.2-sol", effort: "", cwd: "C:/w", permMode: "readOnly", collabMode: "plan", tier: "priority" };
    const pane = newChatTilePane(chat);
    const saved = JSON.parse(JSON.stringify(saveNode(leafOf(pane))));
    const back = listPanes(restoreNode(parseNode(saved)!))[0];
    expect(back.chat).toEqual(chat);
    expect(sanitizePane(pane).chat).toEqual(chat);
    const copy = clonePane(pane);
    expect(copy.chat?.tier).toBe("priority");
    expect(copy.chat?.permMode).toBeUndefined();
    expect(copy.chat?.collabMode).toBeUndefined();
  });

  it("옛 배치 파일의 Codex plan 은 복원하며 readOnly + 협업 plan 이 된다", () => {
    const saved = JSON.parse(
      JSON.stringify(saveNode(leafOf(newChatTilePane({ chatId: ID, cli: "codex", model: "", effort: "", cwd: "C:/w", permMode: "plan" })))),
    );
    const back = listPanes(restoreNode(parseNode(saved)!))[0];
    expect(back.chat).toEqual({ chatId: ID, cli: "codex", model: "", effort: "", cwd: "C:/w", permMode: "readOnly", collabMode: "plan" });
  });

  it("tiersOf · tierOptions · tierOffered — 목록에 있는 id 만 · 모르면 거짓", () => {
    const tiers = tiersOf({
      byModel: {
        "gpt-6.2-sol": [{ id: "priority", name: "Fast", description: "2x speed, increased usage", extra: "x" }, { id: "bad id", name: "x", description: "" }],
        "gpt-mini": [],
        broken: "nope",
      },
      thread: "default",
      other: 1,
    });
    expect(tiers).toEqual({ byModel: { "gpt-6.2-sol": [{ id: "priority", name: "Fast", description: "2x speed, increased usage" }], "gpt-mini": [] }, thread: "default" });
    expect(tierOptions(tiers, "gpt-6.2-sol").map((x) => x.id)).toEqual(["priority"]);
    expect(tierOptions(tiers, "gpt-mini")).toEqual([]);
    expect(tierOptions(null, "gpt-6.2-sol")).toEqual([]);
    expect(tierOffered(tiers, "gpt-6.2-sol", "priority")).toBe(true);
    expect(tierOffered(tiers, "gpt-6.2-sol", "flex")).toBe(false);
    expect(tierOffered(tiers, "gpt-mini", "priority")).toBe(false);
    expect(tierOffered(null, "gpt-6.2-sol", "priority")).toBe(false);
    expect(tiersOf(null)).toBeNull();
    expect(tiersOf({ byModel: {}, thread: "a b" })).toEqual({ byModel: {}, thread: null });
  });
});
