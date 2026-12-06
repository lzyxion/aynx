import { describe, expect, it } from "vitest";
import {
  MAX_TEMPLATES,
  TAB_TEMPLATE_VERSION,
  TEMPLATE_CHAT_ID,
  chipCounts,
  cleanTemplateName,
  findByName,
  aiLeafForm,
  aiLeafTakes,
  firstAiLeaf,
  freshChatLeaves,
  hasRelativeFolders,
  leafChip,
  leafTarget,
  parseTemplates,
  rebaseTemplate,
  relativizeFolder,
  replaceMissing,
  resolveFolder,
  resolveTemplate,
  sameAiLeaf,
  serializeTemplates,
  templateCells,
  templateFromTree,
  templateLeaves,
  templatesForProject,
  withoutProjectTemplates,
  withTemplate,
  withoutTemplate,
  withFirstAi,
  type TabTemplate,
} from "$lib/tab-templates";
import { freshAgentAutorun } from "$lib/agent-sessions";
import { leafOf, newChatTilePane, newLocalPane, newProjectStartPane, newQueryPane, newRunPane, newSshPane, newWebPane, type PaneNode } from "$lib/session";
import { parseNode, type SavedLeaf, type SavedNode } from "$lib/tabs";
import type { ChatTileSpec } from "$lib/session/spec";

const split = (dir: "row" | "col", a: PaneNode, b: PaneNode, ratio = 0.5): PaneNode => ({ type: "split", dir, ratio, a, b });

describe("폴더 상대화 · 풀기", () => {
  it("로컬은 구분자 · 대소문자를 가리지 않고 프로젝트 폴더 아래만 상대로", () => {
    expect(relativizeFolder("C:\\work\\aynx", "C:\\work\\aynx", true)).toBe(".");
    expect(relativizeFolder("c:/Work/aynx/src/lib", "C:\\work\\aynx\\", true)).toBe("./src/lib");
    expect(relativizeFolder("C:\\work\\aynx-other", "C:\\work\\aynx", true)).toBeNull();
    expect(relativizeFolder("D:\\x", "C:\\work\\aynx", true)).toBeNull();
  });

  it("원격은 대소문자를 가린다", () => {
    expect(relativizeFolder("/home/u/proj/api", "/home/u/proj", false)).toBe("./api");
    expect(relativizeFolder("/home/u/Proj/api", "/home/u/proj", false)).toBeNull();
  });

  it("푼다 — 기준 폴더의 구분자로 잇는다 · 상대가 아니면 그대로", () => {
    expect(resolveFolder(".", "C:\\wt\\feat")).toBe("C:\\wt\\feat");
    expect(resolveFolder("./src/lib", "C:\\wt\\feat")).toBe("C:\\wt\\feat\\src\\lib");
    expect(resolveFolder("./api", "/srv/app/")).toBe("/srv/app/api");
    expect(resolveFolder("C:\\abs", "C:\\wt")).toBe("C:\\abs");
  });
});

describe("살아 있는 트리 → 템플릿 트리", () => {
  function sampleTree(): PaneNode {
    const ai = newLocalPane("pwsh");
    ai.autorun = "claude --resume 0f8fad5b-d9cb-469f-a165-70867728950e --model opus";
    ai.cwd = "C:\\work\\aynx";
    ai.injectMcpToken = true;
    ai.agentLink = { agent: "claude", id: "0f8fad5b-d9cb-469f-a165-70867728950e" };
    ai.tileKey = "tile-1";
    const shell = newLocalPane();
    shell.lastCwd = "C:\\work\\aynx\\src";
    const ssh = newSshPane("web-01", 5000);
    ssh.tmux = "aynx-3";
    const q = newQueryPane({ connId: "conn1", sql: "select 1" });
    return split("row", leafOf(ai), split("col", leafOf(shell), split("row", leafOf(ssh), leafOf(q))), 0.6);
  }

  it("세션 고유 값을 지우고 AI 는 새 대화 줄로 · 폴더는 상대로", () => {
    const { root, skipped } = templateFromTree(sampleTree(), { folder: "C:\\work\\aynx", remote: null });
    expect(skipped).toBe(0);
    expect(root).not.toBeNull();
    const leaves = templateLeaves(root as SavedNode);
    expect(leaves).toHaveLength(4);
    const [ai, shell, ssh, q] = leaves;
    expect(ai).toEqual({ kind: "local", shell: "pwsh", autorun: "claude --model opus", cwd: ".", injectMcpToken: true });
    expect(shell).toEqual({ kind: "local", cwd: "./src" });
    expect(ssh.kind).toBe("ssh");
    expect(ssh.alias).toBe("web-01");
    expect(ssh.tmux).toBeUndefined();
    expect(ssh.scrollback).toBeUndefined();
    expect(ssh.historyStreamId).toBeUndefined();
    expect(q).toEqual({ kind: "query", query: { connId: "conn1" } });
  });

  it("붙이지 않으면 경로 그대로", () => {
    const { root } = templateFromTree(sampleTree(), null);
    expect(templateLeaves(root as SavedNode)[0].cwd).toBe("C:\\work\\aynx");
  });

  it("시작 화면 · 오케스트레이션 타일은 빼고 센다 — 남는 것이 없으면 null", () => {
    const tree = split("row", leafOf(newProjectStartPane("p1", "C:\\w")), split("col", leafOf(newRunPane("r1")), leafOf(newLocalPane())));
    const out = templateFromTree(tree, null);
    expect(out.skipped).toBe(2);
    expect(out.root).toEqual({ kind: "local" });
    expect(templateFromTree(leafOf(newProjectStartPane("p1", "C:\\w")), null)).toEqual({ root: null, skipped: 1 });
  });

  it("원격 프로젝트는 그 호스트의 SSH 타일 폴더만 상대로", () => {
    const a = newSshPane("dev-01");
    a.cwd = "/home/u/proj/api";
    a.autorun = "codex";
    const b = newSshPane("other");
    b.cwd = "/home/u/proj";
    const { root } = templateFromTree(split("row", leafOf(a), leafOf(b)), { folder: "/home/u/proj", remote: "dev-01" });
    const [x, y] = templateLeaves(root as SavedNode);
    expect(x.cwd).toBe("./api");
    expect(x.autorun).toBe("codex");
    expect(y.cwd).toBe("/home/u/proj");
  });
});

describe("열 때", () => {
  const tpl: SavedNode = {
    dir: "row",
    ratio: 0.5,
    a: { kind: "local", autorun: "claude", cwd: "." },
    b: { kind: "localfs", path: "./docs" },
  };

  it("상대 폴더를 기준에 붙여 푼다 — 기준이 없으면 칸을 지운다", () => {
    expect(hasRelativeFolders(tpl)).toBe(true);
    const r = templateLeaves(resolveTemplate(tpl, { folder: "C:\\wt\\x", remote: null }));
    expect(r[0].cwd).toBe("C:\\wt\\x");
    expect(r[1].path).toBe("C:\\wt\\x\\docs");
    const none = templateLeaves(resolveTemplate(tpl, null));
    expect(none[0].cwd).toBeUndefined();
    expect(none[1].path).toBeUndefined();
  });

  it("사라진 대상은 빈 타일 — 이름은 한 번씩", () => {
    const tree: SavedNode = {
      dir: "row",
      ratio: 0.5,
      a: { kind: "ssh", alias: "gone" },
      b: { dir: "col", ratio: 0.5, a: { kind: "ssh", alias: "gone" }, b: { kind: "ssh", alias: "web" } },
    };
    const out = replaceMissing(tree, (l) => (l.alias === "gone" ? "gone" : null));
    expect(out.missing).toEqual(["gone"]);
    expect(templateLeaves(out.root).map((l) => l.kind)).toEqual(["start", "start", "ssh"]);
  });
});

describe("프로젝트 옮기기 — rebaseTemplate", () => {
  const P = { folder: "C:\\work\\aynx", remote: null };
  const Q = { folder: "D:\\proj\\q", remote: null };
  const abs: SavedNode = {
    dir: "row",
    ratio: 0.5,
    a: { kind: "local", autorun: "claude", cwd: "C:\\work\\aynx" },
    b: {
      dir: "col",
      ratio: 0.5,
      a: { kind: "localfs", path: "C:\\work\\aynx\\docs" },
      b: { kind: "local", cwd: "E:\\other" },
    },
  };

  it("없음 → P 는 P 기준으로 상대화 · 기준 밖은 절대 그대로 · P → 없음은 다시 절대로(왕복)", () => {
    const onP = rebaseTemplate(abs, null, P);
    expect(templateLeaves(onP).map((l) => l.cwd ?? l.path)).toEqual([".", "./docs", "E:\\other"]);
    expect(templateLeaves(onP)[0].autorun).toBe("claude");
    const back = rebaseTemplate(onP, P, null);
    expect(back).toEqual(abs);
    expect(hasRelativeFolders(back)).toBe(false);
  });

  it("P → Q — P 기준 상대는 P 폴더로 풀려 Q 밖이면 절대로 · Q 안의 절대 경로는 Q 기준 상대로", () => {
    const onP: SavedNode = {
      dir: "row",
      ratio: 0.5,
      a: { kind: "local", cwd: "./src" },
      b: { kind: "local", cwd: "D:\\proj\\q\\api" },
    };
    const onQ = rebaseTemplate(onP, P, Q);
    expect(templateLeaves(onQ).map((l) => l.cwd)).toEqual(["C:\\work\\aynx\\src", "./api"]);
  });

  it("원격 프로젝트 — 그 호스트의 SSH 타일만 상대화 · 다른 호스트 · 로컬 타일은 그대로", () => {
    const R = { folder: "/home/u/proj", remote: "dev-01" };
    const tree: SavedNode = {
      dir: "row",
      ratio: 0.5,
      a: { kind: "ssh", alias: "dev-01", cwd: "/home/u/proj/api" },
      b: {
        dir: "col",
        ratio: 0.5,
        a: { kind: "ssh", alias: "other", cwd: "/home/u/proj" },
        b: { kind: "local", cwd: "C:\\work\\aynx" },
      },
    };
    const onR = rebaseTemplate(tree, null, R);
    expect(templateLeaves(onR).map((l) => l.cwd)).toEqual(["./api", "/home/u/proj", "C:\\work\\aynx"]);
    // 원격 → 로컬 P: 원격 SSH 타일의 상대는 원격 폴더로 풀리고 P 를 따르지 않는다 · 로컬 셸은 P 기준 상대로
    const onP = rebaseTemplate(onR, R, P);
    expect(templateLeaves(onP).map((l) => l.cwd)).toEqual(["/home/u/proj/api", "/home/u/proj", "."]);
  });
});

describe("미리보기 · 요약", () => {
  const tree: SavedNode = {
    dir: "row",
    ratio: 0.25,
    a: { kind: "local", autorun: "claude" },
    b: { dir: "col", ratio: 0.5, a: { kind: "ssh", alias: "web" }, b: { kind: "query", query: { connId: "c" } } },
  };

  it("칸은 비율대로", () => {
    expect(templateCells(tree).map(({ leaf: _leaf, ...c }) => c)).toEqual([
      { x: 0, y: 0, w: 0.25, h: 1, chip: "ai" },
      { x: 0.25, y: 0, w: 0.75, h: 0.5, chip: "ssh" },
      { x: 0.25, y: 0.5, w: 0.75, h: 0.5, chip: "db" },
    ]);
  });

  it("칩 개수는 늘 같은 순서", () => {
    expect(chipCounts({ dir: "row", ratio: 0.5, a: tree, b: { kind: "local" } })).toEqual([
      { chip: "ai", n: 1 },
      { chip: "ssh", n: 1 },
      { chip: "shell", n: 1 },
      { chip: "db", n: 1 },
    ]);
    expect(leafChip({ kind: "ssh", alias: "x", autorun: "codex" })).toBe("ai");
  });

  it("브라우저 타일은 웹 칩 · 대상은 사이트", () => {
    const { root } = templateFromTree(leafOf(newWebPane("https://www.example.com/a", "Example")), null);
    expect(root).toEqual({ kind: "web", web: { url: "https://www.example.com/a", title: "Example" } });
    expect(leafChip(root as SavedLeaf)).toBe("web");
    expect(leafTarget(root as SavedLeaf)).toEqual({ site: "example.com" });
    expect(leafTarget({ kind: "web", web: { url: "" } })).toEqual({});
  });
});

describe("목록 · 파일", () => {
  const mk = (id: string, name: string, projectId?: string): TabTemplate => ({
    id,
    name,
    ...(projectId ? { projectId } : {}),
    root: { kind: "local" },
    savedAt: 1,
  });

  it("이름 다듬기 · 같은 이름은 대소문자 무시", () => {
    expect(cleanTemplateName("  백엔드   작업 ")).toBe("백엔드 작업");
    const list = [mk("a", "Backend"), mk("b", "front")];
    expect(findByName(list, "backend")?.id).toBe("a");
    expect(findByName(list, "backend", "a")).toBeUndefined();
  });

  it("넣으면 맨 앞 · 같은 id 는 갈아 끼운다 · 상한", () => {
    let list = [mk("a", "A"), mk("b", "B")];
    list = withTemplate(list, mk("b", "B2"));
    expect(list.map((x) => x.name)).toEqual(["B2", "A"]);
    expect(withoutTemplate(list, "a").map((x) => x.id)).toEqual(["b"]);
    const many = Array.from({ length: MAX_TEMPLATES + 5 }, (_, i) => mk(`t${i}`, `n${i}`));
    expect(withTemplate(many, mk("new", "new"))).toHaveLength(MAX_TEMPLATES);
  });

  it("프로젝트에 붙인 것만", () => {
    expect(templatesForProject([mk("a", "A", "p1"), mk("b", "B"), mk("c", "C", "p1")], "p1").map((x) => x.id)).toEqual(["a", "c"]);
  });

  it("프로젝트를 지우면 그 프로젝트 템플릿만 빠진다", () => {
    const list = [mk("a", "A", "p1"), mk("b", "B"), mk("c", "C", "p2"), mk("d", "D", "p1")];
    expect(withoutProjectTemplates(list, "p1").map((x) => x.id)).toEqual(["b", "c"]);
    expect(withoutProjectTemplates(list, "zz")).toHaveLength(4);
  });

  it("왕복 — 같은 목록은 같은 글자", () => {
    const list = [mk("a", "A", "p1"), mk("b", "B")];
    const json = JSON.stringify(serializeTemplates(list));
    expect(parseTemplates(json)).toEqual(list);
    expect(JSON.stringify(serializeTemplates(parseTemplates(json) ?? []))).toBe(json);
    expect(JSON.parse(json).version).toBe(TAB_TEMPLATE_VERSION);
  });

  it("없는 파일은 빈 목록 · 깨진 파일과 모르는 버전은 null(덮어쓰지 않게) · 틀린 항목만 버린다", () => {
    expect(parseTemplates(null)).toEqual([]);
    expect(parseTemplates("{")).toBeNull();
    expect(parseTemplates(JSON.stringify({ version: 99, templates: [] }))).toBeNull();
    const json = JSON.stringify({
      version: TAB_TEMPLATE_VERSION,
      templates: [
        { id: "ok", name: "좋음", root: { kind: "local" }, savedAt: 2 },
        { id: "bad", name: "모르는 종류", root: { kind: "hosts" }, savedAt: 2 },
        { id: "", name: "id 없음", root: { kind: "local" } },
        { id: "ok", name: "같은 id", root: { kind: "local" } },
      ],
    });
    expect(parseTemplates(json)?.map((x) => x.id)).toEqual(["ok"]);
  });
});

describe("freshAgentAutorun", () => {
  it("재개 줄을 새 대화 줄로 — 추가 인자는 남긴다", () => {
    expect(freshAgentAutorun("claude --resume 0f8fad5b-d9cb-469f-a165-70867728950e --model opus")).toBe("claude --model opus");
    expect(freshAgentAutorun("codex resume -m o3 0198b5e2-7c3a-7d4e-9f00-1234567890ab")).toBe("codex -m o3");
    expect(freshAgentAutorun("claude")).toBe("claude");
    expect(freshAgentAutorun("npm run dev")).toBe("npm run dev");
  });
});

describe("첫 AI 잎 — firstAiLeaf · withFirstAi", () => {
  const tree: SavedNode = {
    dir: "row",
    ratio: 0.5,
    a: { kind: "local", shell: "pwsh", cwd: "." },
    b: {
      dir: "col",
      ratio: 0.5,
      a: { kind: "local", autorun: "claude --model opus", cwd: "." },
      b: { kind: "local", autorun: "codex", cwd: "./api" },
    },
  };

  it("화면 순서로 첫 AI 잎 — 없으면 null", () => {
    expect(firstAiLeaf(tree)?.autorun).toBe("claude --model opus");
    expect(firstAiLeaf({ kind: "local", shell: "pwsh" })).toBeNull();
  });

  it("첫 AI 잎만 바꾼다 — 실행 줄 · 시작 폴더 · MCP 표식, 둘째 AI 잎과 셸은 그대로", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const out = withFirstAi(tree, { form: "terminal", autorun: `codex resume ${id}`, cwd: "C:\\work\\other" });
    const leaves = templateLeaves(out);
    expect(leaves[0]).toEqual({ kind: "local", shell: "pwsh", cwd: "." });
    expect(leaves[1]).toEqual({ kind: "local", autorun: `codex resume ${id}`, cwd: "C:\\work\\other", injectMcpToken: true });
    expect(leaves[2]).toEqual({ kind: "local", autorun: "codex", cwd: "./api" });
    // 원본은 건드리지 않는다
    expect(templateLeaves(tree)[1]).toEqual({ kind: "local", autorun: "claude --model opus", cwd: "." });
  });

  it("폴더를 주지 않으면 잎의 폴더 그대로 · SSH 잎은 MCP 표식을 켜지 않는다", () => {
    const ssh: SavedNode = { kind: "ssh", alias: "web-01", autorun: "claude", cwd: "./api" };
    expect(withFirstAi(ssh, { form: "terminal", autorun: "codex" })).toEqual({ kind: "ssh", alias: "web-01", autorun: "codex", cwd: "./api" });
  });

  it("agy 로 바꾸면 MCP 표식을 싣지 않는다 — 앞 CLI 의 표식도 걷는다", () => {
    const leaf: SavedNode = { kind: "local", autorun: "claude", cwd: ".", injectMcpToken: true };
    expect(withFirstAi(leaf, { form: "terminal", autorun: "agy" })).toEqual({ kind: "local", autorun: "agy", cwd: "." });
    const chat: SavedNode = { kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "agy", model: "", effort: "", cwd: "./api" } };
    expect(withFirstAi(chat, { form: "terminal", autorun: "agy" })).toEqual({ kind: "local", autorun: "agy", cwd: "./api" });
  });

  it("AI 잎이 없으면 트리 그대로", () => {
    const plain: SavedNode = { kind: "query", query: { connId: "c1" } };
    expect(withFirstAi(plain, { form: "terminal", autorun: "claude" })).toEqual(plain);
  });
});

describe("첫 AI 칸의 모양 — 터미널 ↔ 채팅", () => {
  const CHAT_ID = "ct-0f8fad5b-d9cb-469f-a165-70867728950e";
  const CONV = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
  const chatLeaf: SavedNode = {
    kind: "chat",
    chat: { chatId: TEMPLATE_CHAT_ID, cli: "codex", model: "gpt-5", effort: "high", cwd: "./api", permMode: "auto", tier: "fast" },
  };
  const termLeaf: SavedNode = { kind: "local", shell: "pwsh", autorun: "claude --model opus", cwd: "./web", injectMcpToken: true, scrollback: 5000 };
  const chatPatch = (over: Partial<ChatTileSpec> = {}) => ({
    form: "chat" as const,
    chat: { chatId: CHAT_ID, cli: "claude" as const, model: "", effort: "", ...over },
  });
  /** 파일로 쓰고 다시 읽어도 같은 꼴이어야 한다 */
  const roundTrips = (root: SavedNode) => expect(parseNode(JSON.parse(JSON.stringify(root)))).toEqual(root);

  it("모양 무관 — 화면 순서로 첫 AI 칸", () => {
    const tree: SavedNode = { dir: "row", ratio: 0.5, a: { kind: "local", shell: "pwsh" }, b: { dir: "col", ratio: 0.5, a: chatLeaf, b: termLeaf } };
    expect(firstAiLeaf(tree)).toEqual(chatLeaf);
    expect(aiLeafForm(chatLeaf as SavedLeaf)).toBe("chat");
    expect(aiLeafForm(termLeaf as SavedLeaf)).toBe("terminal");
    expect(aiLeafForm({ kind: "ssh", alias: "web-01", autorun: "claude" })).toBe("terminal");
  });

  it("터미널 → 채팅 — 셸 · 실행 줄 · 표식 칸은 버리고 상대 폴더는 옮긴다", () => {
    const out = withFirstAi(termLeaf, chatPatch());
    expect(out).toEqual({ kind: "chat", chat: { chatId: CHAT_ID, cli: "claude", model: "", effort: "", cwd: "./web" } });
    roundTrips(out);
    // 폴더를 주면 그 폴더 · 폴더 없는 칸은 홈("")
    expect(withFirstAi(termLeaf, chatPatch({ cwd: "C:\\x", conv: CONV }))).toEqual({
      kind: "chat",
      chat: { chatId: CHAT_ID, cli: "claude", model: "", effort: "", cwd: "C:\\x", conv: CONV },
    });
    expect(withFirstAi({ kind: "local", autorun: "codex" }, chatPatch())).toMatchObject({ chat: { cwd: "" } });
  });

  it("채팅 → 터미널 — 모델 · 강도 · 권한 · 속도는 버리고 폴더 · 셸 · MCP 표식", () => {
    const out = withFirstAi(chatLeaf, { form: "terminal", autorun: "claude", shell: "pwsh" });
    expect(out).toEqual({ kind: "local", shell: "pwsh", autorun: "claude", cwd: "./api", injectMcpToken: true });
    roundTrips(out);
    // 재개 — 대화의 폴더 · 셸을 모르면 칸 없이(기본 셸)
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(withFirstAi(chatLeaf, { form: "terminal", autorun: `codex resume ${id}`, cwd: "C:\\w" })).toEqual({
      kind: "local",
      autorun: `codex resume ${id}`,
      cwd: "C:\\w",
      injectMcpToken: true,
    });
    // 폴더가 홈("")이면 폴더 칸 없이
    const home: SavedNode = { kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "claude", model: "", effort: "", cwd: "" } };
    expect(withFirstAi(home, { form: "terminal", autorun: "claude" })).toEqual({ kind: "local", autorun: "claude", injectMcpToken: true });
  });

  it("채팅 → 채팅 — 조각의 명세로 갈고 폴더는 칸의 것", () => {
    expect(withFirstAi(chatLeaf, chatPatch())).toEqual({ kind: "chat", chat: { chatId: CHAT_ID, cli: "claude", model: "", effort: "", cwd: "./api" } });
  });

  it("상대 폴더는 바꾼 뒤에도 프로젝트 기준으로 풀린다", () => {
    const base = { folder: "C:\\wt\\feat", remote: null };
    expect(resolveTemplate(withFirstAi(termLeaf, chatPatch()), base)).toMatchObject({ chat: { cwd: "C:\\wt\\feat\\web" } });
    expect(resolveTemplate(withFirstAi(chatLeaf, { form: "terminal", autorun: "claude" }), base)).toMatchObject({ cwd: "C:\\wt\\feat\\api" });
  });

  it("SSH 칸은 채팅으로 바꾸지 않는다 — 트리 그대로 · 부르는 쪽은 aiLeafTakes 로 안다", () => {
    const ssh: SavedLeaf = { kind: "ssh", alias: "web-01", autorun: "claude", cwd: "./api" };
    expect(aiLeafTakes(ssh, "chat")).toBe(false);
    expect(aiLeafTakes(ssh, "terminal")).toBe(true);
    expect(aiLeafTakes(termLeaf as SavedLeaf, "chat")).toBe(true);
    expect(withFirstAi(ssh, chatPatch())).toEqual(ssh);
    // 첫 AI 칸이 SSH 면 둘째 AI 칸을 대신 바꾸지 않는다
    const tree: SavedNode = { dir: "row", ratio: 0.5, a: ssh, b: termLeaf };
    expect(withFirstAi(tree, chatPatch())).toEqual(tree);
  });

  it("첫 AI 칸만 — 둘째 AI 칸 · 다른 칸은 그대로", () => {
    const tree: SavedNode = { dir: "row", ratio: 0.5, a: { kind: "query", query: { connId: "c1" } }, b: { dir: "col", ratio: 0.5, a: chatLeaf, b: termLeaf } };
    const out = templateLeaves(withFirstAi(tree, { form: "terminal", autorun: "codex" }));
    expect(out[0]).toEqual({ kind: "query", query: { connId: "c1" } });
    expect(out[1]).toMatchObject({ kind: "local", autorun: "codex" });
    expect(out[2]).toEqual(termLeaf);
  });

  it("저장된 그대로 판정 — 모양도 CLI 도 같을 때만", () => {
    const term = termLeaf as SavedLeaf;
    const chat = chatLeaf as SavedLeaf;
    expect(sameAiLeaf(term, "terminal", "claude")).toBe(true);
    expect(sameAiLeaf(term, "terminal", "codex")).toBe(false);
    expect(sameAiLeaf(term, "chat", "claude")).toBe(false);
    expect(sameAiLeaf(chat, "chat", "codex")).toBe(true);
    expect(sameAiLeaf(chat, "chat", "claude")).toBe(false);
    expect(sameAiLeaf(chat, "terminal", "codex")).toBe(false);
    expect(sameAiLeaf({ kind: "local", autorun: "npx some-agent" }, "terminal", "claude")).toBe(false);
    const agy: SavedLeaf = { kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "agy", model: "", effort: "", cwd: "./api" } };
    expect(sameAiLeaf(agy, "chat", "agy")).toBe(true);
    expect(sameAiLeaf(agy, "chat", "claude")).toBe(false);
    expect(sameAiLeaf(chat, "chat", "agy")).toBe(false);
  });

  it("Antigravity 채팅 칸 — 첫 AI 칸으로 갈고 · 저장은 계획 모드를 걷는다", () => {
    expect(withFirstAi(termLeaf, chatPatch({ cli: "agy" }))).toEqual({ kind: "chat", chat: { chatId: CHAT_ID, cli: "agy", model: "", effort: "", cwd: "./web" } });
    const tree = leafOf(newChatTilePane({ chatId: CHAT_ID, cli: "agy", model: "gemini-4-neon", effort: "", cwd: "D:/w", permMode: "plan" }));
    expect(templateFromTree(tree, null).root).toEqual({ kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "agy", model: "gemini-4-neon", effort: "", cwd: "D:/w" } });
    const auto = leafOf(newChatTilePane({ chatId: CHAT_ID, cli: "agy", model: "", effort: "", cwd: "D:/w", permMode: "auto" }));
    expect(templateFromTree(auto, null).root).toMatchObject({ chat: { cli: "agy", permMode: "auto" } });
  });
});

describe("채팅 모양 AI 타일", () => {
  const LIVE_ID = "ct-0f8fad5b-d9cb-469f-a165-70867728950e";
  const CONV = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
  const base = { folder: "C:\\work\\aynx", remote: null };

  function liveChat(over: Partial<ChatTileSpec> = {}): PaneNode {
    return leafOf(
      newChatTilePane({
        chatId: LIVE_ID,
        cli: "codex",
        model: "gpt-5",
        effort: "high",
        cwd: "C:\\work\\aynx\\api",
        conv: CONV,
        permMode: "auto",
        collabMode: "plan",
        tier: "fast",
        seen: { model: "gpt-5", effort: "high" },
        ...over,
      }),
    );
  }

  it("저장 — CLI · 모델 · 강도 · 권한 · 속도 · 폴더만 남고 대화 · 협업 모드 · 실제 id 는 걷힌다", () => {
    const out = templateFromTree(split("row", liveChat(), leafOf(newLocalPane())), base);
    expect(out.skipped).toBe(0);
    expect(templateLeaves(out.root!)[0]).toEqual({
      kind: "chat",
      chat: { chatId: TEMPLATE_CHAT_ID, cli: "codex", model: "gpt-5", effort: "high", cwd: "./api", permMode: "auto", tier: "fast" },
    });
    expect(chipCounts(out.root!)).toEqual([
      { chip: "ai", n: 1 },
      { chip: "shell", n: 1 },
    ]);
  });

  it("저장 — Claude 계획 모드는 걷는다 · Default 모델은 빈 값 그대로", () => {
    const tree = leafOf(newChatTilePane({ chatId: LIVE_ID, cli: "claude", model: "", effort: "", cwd: "D:\\x", permMode: "plan" }));
    expect(templateFromTree(tree, base).root).toEqual({ kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "claude", model: "", effort: "", cwd: "D:\\x" } });
  });

  it("폴더 — 원격 프로젝트 기준은 따르지 않는다 · 상대 폴더는 로컬 기준으로만 푼다", () => {
    expect(templateFromTree(liveChat({ cwd: "/srv/app" }), { folder: "/srv/app", remote: "web-01" }).root).toMatchObject({ chat: { cwd: "/srv/app" } });
    const rel: SavedNode = { kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "claude", model: "", effort: "", cwd: "./api" } };
    expect(hasRelativeFolders(rel)).toBe(true);
    expect(resolveTemplate(rel, { folder: "C:\\wt\\feat", remote: null })).toMatchObject({ chat: { cwd: "C:\\wt\\feat\\api" } });
    expect(resolveTemplate(rel, { folder: "/srv/app", remote: "web-01" })).toMatchObject({ chat: { cwd: "" } });
    expect(resolveTemplate(rel, null)).toMatchObject({ chat: { cwd: "" } });
    expect(rebaseTemplate(rel, { folder: "C:\\a", remote: null }, { folder: "C:\\a\\api", remote: null })).toMatchObject({ chat: { cwd: "." } });
  });

  it("열 때 — 늘 새 id · 대화 없음, 두 번 열면 서로 다르다", () => {
    let n = 0;
    const newId = () => `ct-00000000-0000-0000-0000-00000000000${++n}`;
    const stale: SavedNode = {
      dir: "row",
      ratio: 0.5,
      a: { kind: "chat", chat: { chatId: LIVE_ID, cli: "codex", model: "gpt-5", effort: "high", cwd: "C:\\w", conv: CONV, collabMode: "plan", permMode: "auto" } },
      b: { kind: "local" },
    };
    const one = templateLeaves(freshChatLeaves(stale, newId, () => ({ seen: { model: "gpt-5" } })))[0].chat!;
    const two = templateLeaves(freshChatLeaves(stale, newId))[0].chat!;
    expect(one).toEqual({ chatId: "ct-00000000-0000-0000-0000-000000000001", cli: "codex", model: "gpt-5", effort: "high", cwd: "C:\\w", permMode: "auto", seen: { model: "gpt-5" } });
    expect(two.chatId).toBe("ct-00000000-0000-0000-0000-000000000002");
    expect(two.conv).toBeUndefined();
    // 템플릿 값이 먼저 — 씨앗은 빈 칸만 채운다
    const fill = (root: SavedNode) => templateLeaves(freshChatLeaves(root, newId, () => ({ permMode: "acceptEdits" })))[0].chat!;
    expect(fill(stale).permMode).toBe("auto");
    expect(fill({ kind: "chat", chat: { chatId: LIVE_ID, cli: "claude", model: "", effort: "", cwd: "" } }).permMode).toBe("acceptEdits");
    // 원본은 건드리지 않는다
    expect(templateLeaves(stale)[0].chat?.chatId).toBe(LIVE_ID);
  });

  it("첫 AI 칸으로 뽑힌다 — 화면 순서가 앞이면 터미널 AI 잎보다 먼저", () => {
    const a: SavedNode = { kind: "chat", chat: { chatId: TEMPLATE_CHAT_ID, cli: "claude", model: "", effort: "", cwd: "" } };
    const b: SavedNode = { kind: "local", autorun: "codex" };
    const tree: SavedNode = { dir: "row", ratio: 0.5, a, b };
    expect(firstAiLeaf(tree)).toEqual(a);
    const out = templateLeaves(withFirstAi(tree, { form: "terminal", autorun: "claude" }));
    expect(out[0]).toEqual({ kind: "local", autorun: "claude", injectMcpToken: true });
    expect(out[1]).toEqual(b);
  });

  it("파일로 쓰고 다시 읽어도 같다", () => {
    const root = templateFromTree(liveChat(), base).root!;
    const tpl: TabTemplate = { id: "t-1", name: "chat", root, savedAt: 1 };
    expect(parseTemplates(JSON.stringify(serializeTemplates([tpl])))).toEqual([tpl]);
  });

  it("명세를 못 읽은 채팅 잎은 건너뛴 수로 센다", () => {
    const out = templateFromTree(split("row", leafOf({ id: "p-x", kind: "chat" }), leafOf(newLocalPane())), null);
    expect(out.skipped).toBe(1);
    expect(out.root).toEqual({ kind: "local" });
  });
});
