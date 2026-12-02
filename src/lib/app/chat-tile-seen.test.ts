// 띄우기 전 모델 · 강도 메뉴의 CLI 별 기억 — `ready` 가 알린 목록 · 강도 표 (계약 docs/log/2026-12-02-cli-model-list-memory.md)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
import { cliListsOf, nextCliLists, parseCliLists, sideChatEffortChoices, sideChatModelChoices, type CliLists } from "$lib/side-chat";
import { orderModelsOf } from "$lib/model-order";
import { dropDefaultAlias } from "$lib/chat-tile/chat-tile-view";
import { EFFORTS, MODEL_SUGGESTIONS } from "$lib/orchestration/config";
import { cliListsFor, rememberCliLists, rememberSideCliLists, sideCliListsFor } from "./chat-tile-seen";

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

type Ready = { models: string[]; efforts: Record<string, string[]> };
const READY: Record<"claude" | "codex" | "agy", Ready> = {
  claude: { models: ["default", "opus", "sonnet", "claude-haiku-4-5-20251001"], efforts: { "": ["low", "max"], default: ["low", "max"], opus: ["low", "high", "max"], sonnet: ["low", "high"], "claude-haiku-4-5-20251001": [] } },
  codex: { models: ["gpt-6.1-sol", "gpt-6-astra"], efforts: { "": ["low", "medium", "high"], "gpt-6.1-sol": ["low", "medium", "high"], "gpt-6-astra": ["minimal", "low"] } },
  agy: { models: ["gemini-4-neon", "gemini-4-flash"], efforts: { "": ["low", "high"], "gemini-4-neon": ["low", "high"], "gemini-4-flash": [] } },
};
const BUILTIN_MODELS = { claude: MODEL_SUGGESTIONS.claude, codex: MODEL_SUGGESTIONS.codex, agy: [] as readonly string[] };
const BUILTIN_EFFORTS = { claude: EFFORTS.claude, codex: EFFORTS.codex, agy: [] as readonly string[] };

/** 채팅 타일 메뉴(`ChatTileFace`)와 같은 사슬 — `known` = `ready ?? 기억` */
function tileMenu(cli: "claude" | "codex" | "agy", known: Ready | CliLists | null, model: string) {
  const suggestions = known && known.models.length > 0 ? known.models : BUILTIN_MODELS[cli];
  const models = dropDefaultAlias(orderModelsOf(cli, sideChatModelChoices(model, null, suggestions)), model);
  const efforts = sideChatEffortChoices(known?.efforts ?? null, model, BUILTIN_EFFORTS[cli]);
  return { models, efforts };
}

describe("기억 한 줄 — 모양 검사 · 통째로 바꾸기", () => {
  it("ready 를 그대로 옮긴다 · 다시 읽어도 같다", () => {
    const v = nextCliLists(READY.codex, null, true);
    expect(v).toEqual(READY.codex);
    expect(cliListsOf(JSON.parse(JSON.stringify(v)))).toEqual(v);
  });

  it("빈 모델 목록은 기억하지 않는다(null — 부르는 쪽이 앞 기억을 둔다)", () => {
    expect(nextCliLists({ models: [], efforts: { "": ["low"] } }, READY.claude, true)).toBeNull();
  });

  it("통째로 바꾼다 — CLI 가 뺀 모델 · 강도 줄이 남지 않는다", () => {
    const prev = nextCliLists(READY.claude, null, true)!;
    const next = nextCliLists({ models: ["opus"], efforts: { "": ["low"], opus: ["high"] } }, prev, true)!;
    expect(next).toEqual({ models: ["opus"], efforts: { "": ["low"], opus: ["high"] } });
  });

  it("Default 강도(`\"\"`)는 믿을 때만 새 값 · 아니면 앞 기억의 것을 잇는다(없으면 칸 없음)", () => {
    const prev = nextCliLists(READY.codex, null, true)!;
    const picked = { models: READY.codex.models, efforts: { ...READY.codex.efforts, "": ["minimal", "low"] } };
    expect(nextCliLists(picked, prev, false)!.efforts[""]).toEqual(["low", "medium", "high"]);
    expect(Object.keys(nextCliLists(picked, null, false)!.efforts)).not.toContain("");
    expect(nextCliLists(picked, prev, true)!.efforts[""]).toEqual(["minimal", "low"]);
  });

  it("깨진 값 · 틀린 낱말 · 상한을 넘는 줄은 없는 것으로", () => {
    for (const bad of [null, "", "{", "[]", "3"]) expect(parseCliLists(bad)).toEqual({});
    const many = Array.from({ length: 65 }, (_, i) => `m${i}`);
    const levels = Array.from({ length: 17 }, (_, i) => `e${i}`);
    const text = JSON.stringify({
      claude: { models: ["opus"], efforts: { opus: ["high"] } },
      codex: { models: ["gpt x"], efforts: {} },
      agy: { models: [], efforts: {} },
      "Bad Cli": { models: ["m"], efforts: {} },
      "x-many": { models: many, efforts: {} },
      "x-levels": { models: ["m"], efforts: { m: levels } },
      "x-empty-level": { models: ["m"], efforts: { m: [""] } },
      "x-no-efforts": { models: ["m"] },
    });
    expect(parseCliLists(text)).toEqual({ claude: { models: ["opus"], efforts: { opus: ["high"] } } });
  });

  it("쓰기는 상한까지 자르고 틀린 낱말을 걸러 — 늘 다시 읽힌다", () => {
    const many = Array.from({ length: 70 }, (_, i) => `m${i}`);
    const v = nextCliLists({ models: ["bad word", ...many], efforts: { m0: ["low", "bad level", ...Array.from({ length: 20 }, (_, i) => `e${i}`)] } }, null, true)!;
    expect(v.models).toHaveLength(64);
    expect(v.efforts.m0).toHaveLength(16);
    expect(cliListsOf(v)).toEqual(v);
  });
});

describe("localStorage — 면마다 · CLI 마다", () => {
  it("쓰고 읽는다 · 면 사이에 섞이지 않는다", () => {
    rememberCliLists("agy", READY.agy, true);
    expect(cliListsFor("agy")).toEqual(READY.agy);
    expect(sideCliListsFor("agy")).toBeNull();
    expect(cliListsFor("claude")).toBeNull();
    rememberSideCliLists("claude", READY.claude, true);
    expect(sideCliListsFor("claude")).toEqual(READY.claude);
    expect(cliListsFor("claude")).toBeNull();
    expect([...store.keys()].sort()).toEqual(["aynx.chatTile.cliLists", "aynx.sideChat.cliLists"]);
  });

  it("빈 목록의 ready 는 기억을 지우지 않는다 · 다른 CLI 줄은 그대로", () => {
    rememberCliLists("codex", READY.codex, true);
    rememberCliLists("agy", READY.agy, true);
    rememberCliLists("codex", { models: [], efforts: {} }, true);
    expect(cliListsFor("codex")).toEqual(READY.codex);
    rememberCliLists("codex", { models: ["gpt-7"], efforts: { "gpt-7": ["high"] } }, true);
    expect(cliListsFor("codex")).toEqual({ models: ["gpt-7"], efforts: { "gpt-7": ["high"] } });
    expect(cliListsFor("agy")).toEqual(READY.agy);
  });

  it("깨진 저장 값은 없는 것으로 · 막힌 저장소는 조용히 넘어간다", () => {
    store.set("aynx.chatTile.cliLists", "{");
    expect(cliListsFor("claude")).toBeNull();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => rememberCliLists("claude", READY.claude, true)).not.toThrow();
    expect(cliListsFor("claude")).toBeNull();
  });
});

describe("차례 — ready > 기억 > 내장 표 · 기억 메뉴 = ready 를 받았을 때의 메뉴", () => {
  for (const cli of ["claude", "codex", "agy"] as const) {
    it(`${cli} — 기억이 있으면 ready 를 받은 것과 같은 모델 · 강도(Default 모델 포함)`, () => {
      rememberCliLists(cli, READY[cli], true);
      const mem = cliListsFor(cli);
      for (const model of ["", ...READY[cli].models, "custom-1"]) {
        expect(tileMenu(cli, mem, model)).toEqual(tileMenu(cli, READY[cli], model));
      }
    });

    it(`${cli} — 기억이 없으면 지금과 같은 내장 표`, () => {
      expect(tileMenu(cli, cliListsFor(cli), "")).toEqual(tileMenu(cli, null, ""));
    });
  }

  it("agy 는 기억이 없으면 빈 메뉴(Default 줄만 · 강도 없음)", () => {
    expect(tileMenu("agy", cliListsFor("agy"), "")).toEqual({ models: [], efforts: [] });
  });

  it("두 면 모두 `ready` 를 먼저 · 없을 때만 기억을 같은 함수에 넣는다", () => {
    const face = src("../chat-tile/ChatTileFace.svelte");
    expect(face).toContain("const known = $derived(st?.ready ?? cliListsFor(target.cli));");
    expect(face).toContain("sideChatEffortChoices(known?.efforts ?? null, model, TILE_EFFORTS[target.cli])");
    const side = src("../chat/side-chat-controls.svelte.ts");
    expect(side).toContain("return this.#live?.state.ready ?? sideCliListsFor(c.cli);");
    expect(side).toContain("sideChatEffortChoices(this.#known?.efforts ?? null, c.model,");
  });
});
