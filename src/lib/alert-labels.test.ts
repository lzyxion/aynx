import { describe, expect, it } from "vitest";
import type { PaneNode, PaneSpec, TabSpec } from "$lib/session";
import { buildAlertLabels, namesText, tileNameOf, whereOf } from "./alert-labels";

const tr = (key: string, vars?: Record<string, unknown>) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
const leaf = (pane: Record<string, unknown> & { id: string; kind: string }): PaneNode => ({ type: "leaf", pane: pane as unknown as PaneSpec });
const split = (a: PaneNode, b: PaneNode): PaneNode => ({ type: "split", dir: "row", ratio: 0.5, a, b }) as PaneNode;
const tab = (root: PaneNode, extra: Record<string, unknown> = {}) => ({ id: "t", title: "탭 1", root, ...extra }) as unknown as TabSpec;
const chat = (id: string, chatId: string, cli: string) => leaf({ id, kind: "chat", chat: { chatId, cli, model: "", effort: "", cwd: "" } });
const pane = (node: PaneNode) => (node as Extract<PaneNode, { type: "leaf" }>).pane;
const noAi = () => null;

const shell = leaf({ id: "p1", kind: "local", shell: "pwsh" });
const claude = leaf({ id: "p2", kind: "local", shell: "pwsh" });
const ssh = leaf({ id: "p3", kind: "ssh", alias: "dev-01" });
const ct = chat("p4", "ct-1", "codex");
const agentOf = (p: PaneSpec) => ({ p2: "claude", p3: "codex" })[p.id as "p2" | "p3"] ?? null;

describe("whereOf — 어디", () => {
  it("프로젝트 범위가 먼저 · / 로 잇는다", () => {
    expect(whereOf(tab(claude, { pinnedTitle: "고정" }), "proj · wt", tr)).toBe("proj / wt");
  });

  it("범위가 없으면 사람이 붙인 이름 → 고정 제목(화면과 같은 순서) — 타일 수와 관계없이", () => {
    expect(whereOf(tab(split(shell, claude), { name: "배포", pinnedTitle: " 고정 " }), null, tr)).toBe("배포");
    expect(whereOf(tab(split(shell, claude), { pinnedTitle: " 고정 " }), null, tr)).toBe("고정");
    expect(whereOf(tab(split(shell, claude), { name: "  배포 " }), null, tr)).toBe("배포");
  });

  it("타일 하나 · 번호 아닌 탭 제목", () => {
    expect(whereOf(tab(claude, { title: "api 서버" }), null, tr)).toBe("api 서버");
  });

  it("타일이 여럿 · 기본 번호 제목 · 탭 없음이면 없다", () => {
    expect(whereOf(tab(split(shell, claude), { title: "합친 제목" }), null, tr)).toBeNull();
    expect(whereOf(tab(claude, { title: "탭 3" }), null, tr)).toBeNull();
    expect(whereOf(tab(leaf({ id: "s", kind: "start" }), { title: "시작" }), null, tr)).toBeNull();
    expect(whereOf(null, null, tr)).toBeNull();
  });
});

describe("tileNameOf — 그 타일 자신의 이름", () => {
  it("local AI = AI 표시 이름 · ssh = AI · 별칭 · chat = CLI 이름", () => {
    expect(tileNameOf(pane(claude), tr, agentOf)).toBe("Claude Code");
    expect(tileNameOf(pane(ssh), tr, agentOf)).toBe("Codex · dev-01");
    expect(tileNameOf(pane(ssh), tr, noAi)).toBe("dev-01");
    expect(tileNameOf(pane(ct), tr, agentOf)).toBe("Codex");
  });

  it("AI 를 모르는 셸은 셸 이름 — OSC 제목을 쓰지 않는다(신호를 받지 않는다)", () => {
    expect(tileNameOf(pane(shell), tr, noAi)).toBe("PowerShell 7");
  });
});

describe("namesText — 메신저 이름", () => {
  it("어디가 있으면 어디 · 타일 · 없으면 타일", () => {
    expect(namesText({ where: "proj", tile: "Claude Code" })).toBe("proj · Claude Code");
    expect(namesText({ where: null, tile: "Claude Code" })).toBe("Claude Code");
  });
});

describe("buildAlertLabels", () => {
  const tabs = [
    tab(split(leaf({ id: "p1", kind: "local", shell: "pwsh" }), leaf({ id: "p2", kind: "ssh", alias: "dev-01", historyStreamId: "s-old" }))),
    tab(split(chat("p3", "ct-9", "codex"), leaf({ id: "p4", kind: "doc", path: "C:/x.md" })), { name: "proj" }),
  ];
  const names = (p: PaneSpec) =>
    ({ p1: { where: null, tile: "앞" }, p2: { where: " ", tile: "뒤" }, p3: { where: "proj", tile: "Codex" } })[p.id as "p1"] ?? { where: null, tile: "문서" };

  const noTitle = () => null;

  it("열쇠는 세션 스트림(historyStreamId → 타일 id) · 채팅 id · 대화 제목이 없으면 where · tile 뿐 · 빈 어디는 뺀다 · 문서는 싣지 않는다", () => {
    expect(buildAlertLabels(tabs, names, noTitle)).toEqual({
      streams: {
        p1: { tile: "앞" },
        "s-old": { tile: "뒤" },
      },
      chats: { "ct-9": { where: "proj", tile: "Codex" } },
    });
  });

  it("대화 제목은 title 칸에 · 빈 제목은 뺀다", () => {
    const titles = (p: PaneSpec) => ({ p1: "  로그인 고치기 ", p2: "  ", p3: "API 설계" })[p.id as "p1"] ?? null;
    expect(buildAlertLabels(tabs, names, titles)).toEqual({
      streams: { p1: { tile: "앞", title: "로그인 고치기" }, "s-old": { tile: "뒤" } },
      chats: { "ct-9": { where: "proj", tile: "Codex", title: "API 설계" } },
    });
  });

  it("타일 이름이 비면 싣지 않는다", () => {
    expect(buildAlertLabels(tabs, (p) => ({ where: "w", tile: p.id === "p1" ? "  " : "x" }), noTitle).streams).toEqual({ "s-old": { where: "w", tile: "x" } });
  });

  it("__proto__ 열쇠도 제 칸이 된다", () => {
    const body = buildAlertLabels([tab(leaf({ id: "__proto__", kind: "local" }))], () => ({ where: null, tile: "x" }), noTitle);
    expect(Object.hasOwn(body.streams, "__proto__")).toBe(true);
    expect(JSON.parse(JSON.stringify(body)).streams.__proto__).toEqual({ tile: "x" });
  });

  it("탭이 없으면 빈 몸", () => {
    expect(buildAlertLabels([], () => ({ where: null, tile: "x" }), noTitle)).toEqual({ streams: {}, chats: {} });
  });
});
