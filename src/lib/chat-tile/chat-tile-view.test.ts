import { describe, expect, it, vi } from "vitest";
import type { Key } from "$lib/i18n/keys";
import type { TranscriptItem } from "$lib/context";
import type { ConversationList } from "$lib/agent-sessions";

vi.mock("$lib/i18n/i18n.svelte.js", async () => {
  const { translate: tr } = await import("$lib/i18n/dict");
  return { t: (key: Key, p?: Record<string, string | number>) => tr("ko", key, p) };
});

import {
  chatTileDefaultLocked,
  chatTileModelChip,
  appFixedText,
  chatTileTitle,
  cliDefaultOf,
  dropDefaultAlias,
  listedTitleOf,
  livePromptTitle,
  shownCliDefault,
  isPlanRow,
  localCommandOf,
  withLocals,
  withPartials,
  withPlans,
  withToolIds,
  turnToolsOf,
} from "./chat-tile-view";
import { addSent, emptyLive, foldAll, type LiveEntry } from "$lib/side-chat-live";

const item = (role: TranscriptItem["role"], text: string | null = null): TranscriptItem => ({ role, text, truncated: false, images: 0, tool: null, at: 5 });

describe("chatTileTitle — 목록을 받지 않았거나 목록에 없는 대화도 머리줄에 제목", () => {
  const C = "01a22000-0000-7000-8000-000000000001";
  const D = "01a22000-0000-7000-8000-000000000002";
  const user = (n: number, text: string, accepted = true, failed = false): LiveEntry => ({ n, kind: "user", text, clientId: `c${n}`, accepted, failed });
  const base = { conv: C, listed: null, page: null, entries: [] as LiveEntry[] };

  it("목록(이름 바꾸기 포함)이 먼저 · 목록의 대체 글은 기록 제목에 진다", () => {
    const page = { conv: C, title: "Tidy the parser", empty: false };
    expect(chatTileTitle({ ...base, listed: { title: " Renamed ", fallback: false }, page })).toBe("Renamed");
    expect(chatTileTitle({ ...base, listed: { title: "Codex · main", fallback: true }, page })).toBe("Tidy the parser");
    expect(chatTileTitle({ ...base, listed: { title: "Codex · main", fallback: true }, page: { ...page, title: null } })).toBe("Codex · main");
  });

  it("앨범 대화 — 서버가 갈라 온 대화의 제목을 모르면 앨범 이름 · 앱 고정 글은 제목이 아니다(12-14 실기 7)", () => {
    const fb = { title: "Codex · main", fallback: true };
    expect(chatTileTitle({ ...base, listed: fb, page: { conv: C, title: null, empty: false }, album: "앨범 A" })).toBe("앨범 A");
    expect(chatTileTitle({ ...base, listed: { title: "안녕. 한 줄로만", fallback: false }, album: "앨범 A" })).toBe("안녕. 한 줄로만");
    expect(chatTileTitle({ ...base, page: { conv: C, title: "안녕. 한 줄로만", empty: false }, album: "앨범 A" })).toBe("안녕. 한 줄로만");
    const entries = [user(1, "[Aynx producer brief — fixed app text for this chat, not from the person]\nYou are…"), user(2, "[Aynx app notice — not from the person] Album run-x"), user(3, "목표")];
    expect(chatTileTitle({ ...base, conv: null, entries })).toBe("목표");
    expect(appFixedText("  [Aynx app notice — not from the person]")).toBe(true);
    expect(appFixedText("[Aynx 를 써 보자]")).toBe(false);
  });

  it("목록이 없으면 기록 최신 쪽의 제목 — 다른 대화 id 의 늦은 응답은 버린다", () => {
    expect(chatTileTitle({ ...base, page: { conv: C, title: "Tidy the parser", empty: false } })).toBe("Tidy the parser");
    expect(chatTileTitle({ ...base, conv: D, page: { conv: C, title: "Tidy the parser", empty: false } })).toBeNull();
    expect(chatTileTitle({ ...base, conv: null, page: { conv: C, title: "Tidy the parser", empty: false } })).toBeNull();
  });

  it("떠 있는 동안 — 아직 id 가 없거나 빈 대화면 받아들여진 첫 사람 말, 이어 간 대화의 나중 말은 첫 말로 내세우지 않는다", () => {
    const entries = [user(1, "/model gpt"), user(2, "pending", false), user(3, "failed", true, true), user(4, "  Fix the\n login   redirect ")];
    expect(chatTileTitle({ ...base, conv: null, entries })).toBe("Fix the login redirect");
    expect(chatTileTitle({ ...base, entries })).toBe("Fix the login redirect");
    expect(chatTileTitle({ ...base, page: { conv: C, title: null, empty: true }, entries })).toBe("Fix the login redirect");
    expect(chatTileTitle({ ...base, page: { conv: C, title: null, empty: false }, entries })).toBeNull();
    // 기록 제목이 서면 그것
    expect(chatTileTitle({ ...base, page: { conv: C, title: "From history", empty: false }, entries })).toBe("From history");
  });

  it("livePromptTitle — 주입 글 · 태그 · 길이", () => {
    expect(livePromptTitle([user(1, "<environment_context>x</environment_context>"), user(2, "# AGENTS.md rules")])).toBeNull();
    expect(livePromptTitle([user(1, "Explain this <linked_content id=1>secret</linked_content>")])).toBe("Explain this");
    const long = livePromptTitle([user(1, "abcdefghij".repeat(10))]);
    expect(long?.endsWith("…")).toBe(true);
    expect(Array.from(long ?? "").length).toBe(81);
    expect(livePromptTitle([])).toBeNull();
  });

  it("listedTitleOf — 같은 CLI · 같은 id(대소문자 무관)의 줄 · 묶음 밖 줄도 · 없으면 null", () => {
    const row = (agent: string, id: string, title: string, fallback = false) =>
      ({ agent, id, title, titleSource: fallback ? "fallback" : "prompt" }) as unknown as ConversationList["others"][number];
    const list = {
      groups: [{ sessions: [row("claude", C, "Renamed")] }],
      others: [row("codex", D.toUpperCase(), "Codex · main", true)],
      othersMore: false,
    } as unknown as ConversationList;
    expect(listedTitleOf(list, "claude", C)).toEqual({ title: "Renamed", fallback: false });
    expect(listedTitleOf(list, "codex", D)).toEqual({ title: "Codex · main", fallback: true });
    expect(listedTitleOf(list, "codex", C)).toBeNull();
    expect(listedTitleOf(list, "claude", null)).toBeNull();
    expect(listedTitleOf(null, "claude", C)).toBeNull();
  });
});

describe("cliDefaultOf · chatTileModelChip — 고르지 않았으면 CLI 가 알린 실제 값을 흐리게", () => {
  const LV = ["low", "medium", "high", "xhigh", "max"];
  const base = { agent: "Codex", pick: "", effort: "", levels: LV, cliDefault: null, tierName: null };

  it("칸 꼴 — 낱말이 아닌 모델은 칸째 버리고 틀린 강도는 null", () => {
    expect(cliDefaultOf({ model: "gpt-6.2-astra", effort: "high" })).toEqual({ model: "gpt-6.2-astra", effort: "high" });
    expect(cliDefaultOf({ model: "claude-fable-5-2", effort: null })).toEqual({ model: "claude-fable-5-2", effort: null });
    expect(cliDefaultOf({ model: "gpt x", effort: "high" })).toBeNull();
    expect(cliDefaultOf({ model: "gpt-x", effort: "a b" })).toEqual({ model: "gpt-x", effort: null });
    for (const bad of [null, undefined, "gpt-x", { model: "" }, { effort: "high" }]) expect(cliDefaultOf(bad)).toBeNull();
  });

  it("CLI 를 띄우기 전(모름) — 지금처럼 Default", () => {
    expect(chatTileModelChip(base)).toEqual({
      label: "Default",
      dimLabel: false,
      dimEffort: null,
      modelHint: null,
      defaultEffort: null,
      title: "Codex · Default · Effort · Default",
    });
  });

  it("뜬 뒤 — 흐린 실제 이름 · 강도 낱말 · 이름표에 CLI 기본", () => {
    const v = chatTileModelChip({ ...base, cliDefault: { model: "gpt-6.2-astra", effort: "high" } });
    expect(v).toEqual({
      label: "GPT-6.2-Astra",
      dimLabel: true,
      dimEffort: "high",
      modelHint: "GPT-6.2-Astra",
      defaultEffort: "high",
      title: "Codex · CLI 기본(GPT-6.2-Astra) · Effort · CLI 기본(High)",
    });
    // Claude — 강도는 알 길이 없다
    const c = chatTileModelChip({ ...base, agent: "Claude Code", cliDefault: { model: "claude-fable-5-2", effort: null } });
    expect([c.label, c.dimLabel, c.dimEffort, c.title]).toEqual(["Fable 5.2", true, null, "Claude Code · CLI 기본(Fable 5.2) · Effort · Default"]);
  });

  it("직접 고른 값은 밝은 글 — 고른 모델이 있으면 CLI 기본을 보지 않는다", () => {
    const v = chatTileModelChip({ ...base, pick: "gpt-6.1-terra", cliDefault: { model: "gpt-6.2-astra", effort: "high" } });
    expect([v.label, v.dimLabel, v.dimEffort, v.modelHint, v.defaultEffort]).toEqual(["GPT-6.1-Terra", false, null, null, null]);
    expect(v.title).toBe("Codex · GPT-6.1-Terra · Effort · Default");
  });

  it("강도만 고르면 막대는 고른 값 · Default 고리 곁 실제 강도는 남는다", () => {
    const v = chatTileModelChip({ ...base, effort: "low", cliDefault: { model: "gpt-6.2-astra", effort: "high" } });
    expect([v.dimLabel, v.dimEffort, v.defaultEffort, v.title]).toEqual([true, null, "high", "Codex · CLI 기본(GPT-6.2-Astra) · Effort · Low"]);
  });

  it("목록에 없는 강도 · 강도를 받지 않는 모델 · 속도 등급", () => {
    expect(chatTileModelChip({ ...base, cliDefault: { model: "gpt-x", effort: "ultra" } }).dimEffort).toBeNull();
    const none = chatTileModelChip({ ...base, levels: [], cliDefault: { model: "claude-haiku-4-5-20251001", effort: null } });
    expect(none.title).toBe("Codex · CLI 기본(Haiku 4.5)");
    expect(chatTileModelChip({ ...base, tierName: "Fast" }).title).toBe("Codex · Default · Effort · Default · 속도: Fast");
  });

  it("Default 로 되돌린 뒤 — 확인(cliDefault) 전에는 Default 만 · 확인 뒤에는 흐린 실제 이름", () => {
    const before = chatTileModelChip({ ...base, cliDefault: null });
    expect([before.label, before.dimLabel, before.modelHint]).toEqual(["Default", false, null]);
    const after = chatTileModelChip({ ...base, cliDefault: { model: "gpt-6.2-astra", effort: "high" } });
    expect([after.label, after.dimLabel, after.modelHint, after.title]).toEqual([
      "GPT-6.2-Astra",
      true,
      "GPT-6.2-Astra",
      "Codex · CLI 기본(GPT-6.2-Astra) · Effort · CLI 기본(High)",
    ]);
  });
});

describe("타일이 기억한 값(seen) — 띄우기 전 · 끝난 뒤에도 흐린 실제 이름", () => {
  const LV = ["low", "medium", "high", "xhigh", "max"];
  const base = { agent: "Codex", pick: "", effort: "", levels: LV, cliDefault: null, tierName: null };
  const SOL = { model: "gpt-6.2-sol", effort: "high" };

  it("우선순위 — 산 값 > 기억 > Default", () => {
    expect(shownCliDefault({ model: "gpt-6.1-terra", effort: "low" }, SOL)).toEqual({ model: "gpt-6.1-terra", effort: "low" });
    expect(shownCliDefault(null, SOL)).toEqual(SOL);
    expect(shownCliDefault(null, null)).toBeNull();
    const v = chatTileModelChip({ ...base, seen: SOL });
    expect([v.label, v.dimLabel, v.dimEffort, v.modelHint, v.title]).toEqual([
      "GPT-6.2-Sol",
      true,
      "high",
      "GPT-6.2-Sol",
      "Codex · CLI 기본(GPT-6.2-Sol) · Effort · CLI 기본(High)",
    ]);
    expect(chatTileModelChip({ ...base, seen: SOL, cliDefault: { model: "gpt-6.1-terra", effort: null } }).label).toBe("GPT-6.1-Terra");
    expect(chatTileModelChip({ ...base, seen: null }).label).toBe("Default");
  });

  it("산 값의 강도를 모르면 같은 모델의 기억한 강도로 막대를 채운다 · 다른 모델이면 채우지 않는다", () => {
    const claude = { ...base, agent: "Claude Code", seen: { model: "claude-fable-5-2", effort: "high" } };
    expect(chatTileModelChip({ ...claude, cliDefault: { model: "claude-fable-5-2", effort: null } }).dimEffort).toBe("high");
    expect(chatTileModelChip({ ...claude, cliDefault: { model: "claude-opus-5-5", effort: null } }).dimEffort).toBeNull();
  });

  it("고른 동안 Default 줄 — 잠기지 않았으면 기억한 모델 · 잠긴 줄에는 없음 · 칩은 고른 이름", () => {
    const picked = chatTileModelChip({ ...base, pick: "gpt-6.1-terra", seen: SOL });
    expect([picked.label, picked.dimLabel, picked.dimEffort, picked.modelHint]).toEqual(["GPT-6.1-Terra", false, null, "GPT-6.2-Sol"]);
    expect(chatTileModelChip({ ...base, pick: "gpt-6.1-terra", seen: SOL, defaultLocked: true }).modelHint).toBeNull();
    expect(chatTileModelChip({ ...base, pick: "gpt-6.1-terra", seen: null }).modelHint).toBeNull();
  });
});

describe("chatTileDefaultLocked — 처음 모델을 모르는 대화의 Default 줄", () => {
  const base = { pick: "opus", defaultKnown: false, alive: false, conversation: false };
  it("고른 모델이 있고 · 프로세스나 이어 갈 대화가 있는데 · 처음 모델을 모르면 잠근다", () => {
    expect(chatTileDefaultLocked({ ...base, alive: true })).toBe(true);
    expect(chatTileDefaultLocked({ ...base, conversation: true })).toBe(true);
  });
  it("띄운 적 없는 새 대화 · 처음 모델을 앎 · 이미 Default 는 잠그지 않는다", () => {
    expect(chatTileDefaultLocked(base)).toBe(false);
    expect(chatTileDefaultLocked({ ...base, alive: true, conversation: true, defaultKnown: true })).toBe(false);
    expect(chatTileDefaultLocked({ ...base, pick: "", alive: true, conversation: true })).toBe(false);
  });
});

describe("dropDefaultAlias", () => {
  it("Claude 의 `default` 는 맨 위 CLI 기본 줄과 겹쳐 뺀다 — 그것을 고른 대화만 남긴다", () => {
    expect(dropDefaultAlias(["fable", "haiku", "default"], "")).toEqual(["fable", "haiku"]);
    expect(dropDefaultAlias(["fable", "default"], "default")).toEqual(["fable", "default"]);
    expect(dropDefaultAlias(["gpt-6.2-astra"], "")).toEqual(["gpt-6.2-astra"]);
  });
});

describe("withPartials — 끊긴 턴의 본 글을 기록에 다시 끼운다(한 턴에만)", () => {
  const T = 1_800_000_000_000;
  const at = (role: TranscriptItem["role"], text: string | null, t: number): TranscriptItem => ({ ...item(role, text), at: T + t });
  const shape = (xs: TranscriptItem[]) => xs.map((x) => `${x.role}:${x.text ?? ""}`);
  // Codex 롤아웃: 사람 말 → 끊김 표식(부분 답 없음)
  const codex = [at("user", "앞 말", 0), at("assistant", "앞 답", 1_000), at("user", "1부터 2000까지", 60_000), at("interrupted", null, 90_000), at("user", "OK 로만", 120_000), at("assistant", "OK", 121_000)];
  const part = (userText: string | null, texts: string[], end: number, start: number | null = null) => ({ userText, texts, at: T + end, start: start === null ? null : T + start });

  it("끊긴 때의 표식 앞에 끼운다 · 다른 턴은 그대로 · 받은 배열은 그대로", () => {
    const out = withPartials(codex, [part("1부터 2000까지", ["1\n2\n3"], 90_200, 59_900)]);
    expect(shape(out)).toEqual(["user:앞 말", "assistant:앞 답", "user:1부터 2000까지", "assistant:1\n2\n3", "interrupted:", "user:OK 로만", "assistant:OK"]);
    expect(codex).toHaveLength(6);
  });

  it("기록에 이미 같은 글이 있으면(Claude) 겹쳐 넣지 않는다 · 표식 없는 턴은 건드리지 않는다", () => {
    const claude = [at("user", "길게 써", 0), at("assistant", "1\n2", 1_000), at("interrupted", null, 2_000)];
    expect(withPartials(claude, [part("길게 써", ["1\n2"], 2_100)])).toEqual(claude);
    const done = [at("user", "길게 써", 0), at("assistant", "끝", 1_000)];
    expect(withPartials(done, [part("길게 써", ["1\n2"], 2_100)])).toEqual(done);
  });

  it("같은 말이 두 번이면 끊긴 때로 각자 제 턴에", () => {
    const twice = [at("user", "계속", 0), at("interrupted", null, 10_000), at("user", "계속", 60_000), at("interrupted", null, 70_000)];
    const out = withPartials(twice, [part("계속", ["둘째"], 70_100), part("계속", ["첫째"], 10_100)]);
    expect(out.map((x) => x.text ?? x.role)).toEqual(["계속", "첫째", "interrupted", "계속", "둘째", "interrupted"]);
  });

  it("두 턴이 잇따라 끊김 — 둘째의 부분 답은 둘째에만 · 첫째(검토)의 글은 둘째 턴에 붙지 않는다", () => {
    // 검토 턴(사람 말 없음)이 끊긴 뒤 사람 말 턴이 또 끊겼다 — 기록에 검토 턴의 표식은 있고 글은 없다
    const rec = [at("user", "앞 말", 0), at("assistant", "앞 답", 1_000), at("interrupted", null, 30_000), at("user", "다음", 60_000), at("interrupted", null, 90_000)];
    const review = part(null, ["Review was interrupted. Please re-run /review"], 30_050, 20_000);
    const second = part("다음", ["둘째 글"], 90_050, 59_900);
    const out = withPartials(rec, [review, second]);
    expect(shape(out)).toEqual(["user:앞 말", "assistant:앞 답", "assistant:Review was interrupted. Please re-run /review", "interrupted:", "user:다음", "assistant:둘째 글", "interrupted:"]);
    // 기록에 첫째 턴의 표식이 아직 없다(다른 쪽) — 첫째 글은 어디에도 붙지 않는다
    const page = rec.slice(3);
    expect(shape(withPartials(page, [review, second]))).toEqual(["user:다음", "assistant:둘째 글", "interrupted:"]);
  });

  it("사람 말 없이 선 턴(목표 자동 턴)이 끊김 — 제 표식에만 · 그 턴의 사람 말을 지어내지 않는다", () => {
    const rec = [at("user", "목표대로 해", 0), at("assistant", "1", 5_000), at("assistant", "2", 40_000), at("interrupted", null, 50_000), at("user", "그만", 80_000), at("assistant", "네", 81_000)];
    const out = withPartials(rec, [part(null, ["3 쓰는 중"], 50_100, 41_000)]);
    expect(shape(out)).toEqual(["user:목표대로 해", "assistant:1", "assistant:2", "assistant:3 쓰는 중", "interrupted:", "user:그만", "assistant:네"]);
  });

  it("끊긴 때와 먼 표식 · 다른 말의 턴 · 시작보다 앞선 표식에는 붙이지 않는다", () => {
    const rec = [at("user", "다른 말", 0), at("interrupted", null, 1_000)];
    expect(withPartials(rec, [part("1부터 2000까지", ["1"], 1_100)])).toEqual(rec);
    expect(withPartials(rec, [part(null, ["1"], 60_000)])).toEqual(rec);
    expect(withPartials(rec, [part(null, ["1"], 1_100, 30_000)])).toEqual(rec);
    expect(withPartials([at("user", "x", 0), { ...item("interrupted"), at: null }], [part("x", ["1"], 0)])).toHaveLength(2);
    expect(withPartials(rec, [])).toEqual(rec);
  });
});

describe("withToolIds — agy 기록의 도구 줄을 턴 끝에 본 호출 id 로 되돌린다", () => {
  const tl = (name: string, id: string | undefined): TranscriptItem => ({
    ...item("tool"),
    tool: { name, summary: "", input: null, inputTruncated: false, output: "ok", outputTruncated: false, error: false, ...(id !== undefined ? { id } : {}) },
  });
  const ids = (xs: TranscriptItem[]) => xs.map((x) => x.tool?.id ?? null);
  const turn = (userText: string, tools: [string, string][]) => ({ userText, tools: tools.map(([name, item]) => ({ name, item })) });
  const rec = [item("user", "앞 일"), tl("invoke_subagent", "agy-2-0"), item("assistant", "앞 답"), item("user", "하위 에이전트로 ping"), tl("view_file", "agy-6-0"), tl("invoke_subagent", "agy-7-0"), item("assistant", "끝")];
  const last = turn("하위 에이전트로 ping", [["view_file", "call_1"], ["invoke_subagent", "call_2"]]);

  it("정상 짝 — 이름 차례대로 바꾸고 받은 배열은 그대로 · 지난 턴은 건드리지 않는다", () => {
    const before = ids(rec);
    const out = withToolIds(rec, [last], { latest: true });
    expect(ids(out)).toEqual([null, "agy-2-0", null, null, "call_1", "call_2", null]);
    expect(ids(rec)).toEqual(before);
  });

  it("턴마다 보낸 말이 맞는 턴에만 — 앞 턴 기억은 앞 턴에", () => {
    const first = turn("앞 일", [["invoke_subagent", "call_0"]]);
    expect(ids(withToolIds(rec, [first, last], { latest: true }))).toEqual([null, "call_0", null, null, "call_1", "call_2", null]);
    // 도구 없는 턴은 기억에 없다 — 사이에 끼어도 맞는 말을 찾는다
    const more = [...rec, item("user", "고마워"), item("assistant", "네")];
    expect(ids(withToolIds(more, [last], { latest: true }))).toEqual([null, "agy-2-0", null, null, "call_1", "call_2", null, null, null]);
  });

  it("이름 · 개수가 어긋나면 그 턴은 그대로", () => {
    expect(ids(withToolIds(rec, [turn("하위 에이전트로 ping", [["run_command", "call_1"], ["invoke_subagent", "call_2"]])], { latest: true }))).toEqual(ids(rec));
    expect(ids(withToolIds(rec, [turn("하위 에이전트로 ping", [["invoke_subagent", "call_2"]])], { latest: true }))).toEqual(ids(rec));
    expect(ids(withToolIds(rec, [turn("다른 말", [["view_file", "call_1"], ["invoke_subagent", "call_2"]])], { latest: true }))).toEqual(ids(rec));
  });

  it("agy 가 지은 id 가 아니면(Claude · Codex) · 옛 쪽이면 그대로", () => {
    const claude = [item("user", "하위 에이전트로 ping"), tl("view_file", "toolu_1"), tl("invoke_subagent", "toolu_2")];
    expect(ids(withToolIds(claude, [last], { latest: true }))).toEqual([null, "toolu_1", "toolu_2"]);
    const noId = [item("user", "하위 에이전트로 ping"), tl("view_file", undefined), tl("invoke_subagent", "agy-7-0")];
    expect(ids(withToolIds(noId, [last], { latest: true }))).toEqual([null, null, "agy-7-0"]);
    expect(ids(withToolIds(rec, [last], { latest: false }))).toEqual(ids(rec));
  });

  it("turnToolsOf — 이 턴의 보낸 말과 이름 있는 도구 줄만 · 지난 턴 · 도구 없는 턴은 null", () => {
    const s = foldAll(addSent(emptyLive("ready"), "하위 에이전트로 ping", "c1"), [
      { t: "turnStarted", turn: null },
      { t: "toolStarted", item: "call_1", name: "view_file", summary: "", input: null },
      { t: "text", item: null, text: "중간 글" },
      { t: "toolStarted", item: "call_2", name: "invoke_subagent", summary: "", input: null },
    ]);
    expect(turnToolsOf(s)).toEqual(last);
    expect(turnToolsOf(foldAll(addSent(emptyLive("ready"), "안녕", "c1"), [{ t: "text", item: null, text: "네" }]))).toBeNull();
    expect(turnToolsOf(foldAll(s, [{ t: "turnEnded", turn: null, outcome: "ok", message: null }]))).toBeNull();
  });
});

describe("`/` 명령 — 기록 읽기가 숨기는 사람 말 · 출력을 타일이 떠 있는 동안 남긴다", () => {
  // 초 단위 — 기록의 `at` 은 ms
  const at = (role: TranscriptItem["role"], text: string | null, t: number): TranscriptItem => ({ ...item(role, text), at: t * 1000 });
  const turn = (text: string, evs: Parameters<typeof foldAll>[1]) => foldAll(addSent(emptyLive("ready"), text, "c1"), evs);

  it("이 턴의 사람 말이 `/` 로 시작하면 잡는다 — 도구가 낀 턴 · 글이 없는 턴도", () => {
    const s = turn("/context", [{ t: "turnStarted", turn: null }, { t: "text", item: null, text: "## Context Usage" }]);
    expect(localCommandOf(s, 100)).toEqual({ userText: "/context", texts: ["## Context Usage"], at: 100 });
    const tool = turn("/code-review low", [{ t: "toolStarted", item: "x", name: "Task", summary: "review", input: null }, { t: "text", item: null, text: "(none)" }]);
    expect(localCommandOf(tool, 1)).toEqual({ userText: "/code-review low", texts: ["(none)"], at: 1 });
    expect(localCommandOf(turn("/goal 시험 통과", [{ t: "turnStarted", turn: null }]), 1)).toEqual({ userText: "/goal 시험 통과", texts: [], at: 1 });
  });

  it("보통 말 · 실패한 말 · 지난 턴의 말은 잡지 않는다", () => {
    expect(localCommandOf(turn("안녕", [{ t: "text", item: null, text: "네" }]), 1)).toBeNull();
    const ended = foldAll(turn("/context", [{ t: "turnStarted", turn: null }]), [{ t: "turnEnded", turn: null, outcome: "ok", message: null }]);
    expect(localCommandOf(ended, 1)).toBeNull();
  });

  const rec = [at("user", "앞 말", 10), at("assistant", "앞 답", 20), at("user", "뒤 말", 40), at("assistant", "뒤 답", 50)];
  const ctx = { userText: "/context", texts: ["## Context Usage"], at: 30_000 };
  const shape = (xs: TranscriptItem[]) => xs.map((x) => `${x.role}:${x.text}`);

  it("때 순서로 끼운다 · 받은 배열은 그대로", () => {
    expect(shape(withLocals(rec, [ctx], { latest: true, oldest: true }))).toEqual([
      "user:앞 말",
      "assistant:앞 답",
      "user:/context",
      "assistant:## Context Usage",
      "user:뒤 말",
      "assistant:뒤 답",
    ]);
    expect(rec).toHaveLength(4);
    // 맨 뒤 — 최신 쪽에만
    const last = { ...ctx, at: 60_000 };
    expect(shape(withLocals(rec, [last], { latest: true, oldest: false })).slice(-2)).toEqual(["user:/context", "assistant:## Context Usage"]);
    expect(withLocals(rec, [last], { latest: false, oldest: false })).toEqual(rec);
    // 맨 앞 — 가장 옛 쪽에만
    expect(withLocals(rec, [{ ...ctx, at: 5_000 }], { latest: true, oldest: false })).toEqual(rec);
    expect(shape(withLocals(rec, [{ ...ctx, at: 5_000 }], { latest: true, oldest: true }))[0]).toBe("user:/context");
  });

  it("같은 명령 두 번은 둘 다 · 기록이 돌려준 명령(사람 말 줄이 있음)은 넣지 않는다", () => {
    const two = withLocals(rec, [{ ...ctx, at: 60_000 }, { ...ctx, texts: ["둘째"], at: 70_000 }], { latest: true, oldest: true });
    expect(shape(two).slice(-4)).toEqual(["user:/context", "assistant:## Context Usage", "user:/context", "assistant:둘째"]);
    const asked = [...rec, at("user", "/nope", 55), at("assistant", "모르는 명령입니다", 56)];
    expect(withLocals(asked, [{ userText: "/nope", texts: ["모르는 명령입니다"], at: 54_000 }], { latest: true, oldest: true })).toEqual(asked);
  });

  it("모델 턴이 된 명령(`/goal` · 스킬) — 사람 말은 보낸 자리에 남기고 기록에 있는 모델 답은 겹쳐 넣지 않는다", () => {
    const goal = [...rec, at("assistant", "Goal set: 시험 통과", 56), at("assistant", "시험을 돌립니다", 57), at("user", "다음 말", 90)];
    const out = withLocals(goal, [{ userText: "/goal 시험 통과", texts: ["Goal set: 시험 통과", "시험을 돌립니다"], at: 54_000 }], { latest: true, oldest: true });
    expect(shape(out).slice(4)).toEqual(["user:/goal 시험 통과", "assistant:Goal set: 시험 통과", "assistant:시험을 돌립니다", "user:다음 말"]);
    // 기록이 숨긴 로컬 출력만 끼운다(`/code-review` 의 "(none)")
    const review = [...rec, at("assistant", "검토 요약", 57)];
    const out2 = withLocals(review, [{ userText: "/code-review low", texts: ["검토 요약", "(none)"], at: 54_000 }], { latest: true, oldest: true });
    expect(shape(out2).slice(4)).toEqual(["user:/code-review low", "assistant:검토 요약", "assistant:(none)"]);
  });

  // 실측 꼴(Claude): `/code-review` 사람 말은 글 그대로 기록에 돌아오고(보낸 때), 출력 줄(`commandRun` 없음)은 숨는다.
  // `/goal` 은 사람 말이 `<command-name>` 꼴이라 숨고 출력은 `commandRun` 이 붙어 기록에 나온다.
  it("기록이 사람 말만 돌려준 명령 — 말은 겹치지 않고 숨은 출력만 그 줄 뒤에 한 번", () => {
    const sent = [...rec, at("user", "/code-review low", 54.2), at("user", "다음 말", 90), at("assistant", "다음 답", 91)];
    const none = withLocals(sent, [{ userText: "/code-review low", texts: ["(none)", "(none)"], at: 54_000 }], { latest: true, oldest: true });
    expect(shape(none).slice(4)).toEqual(["user:/code-review low", "assistant:(none)", "user:다음 말", "assistant:다음 답"]);
    const findings = "## 발견 둘\n\n1. a.ts:3 — 빈 배열에서 터진다\n2. b.ts:9 — 닫지 않는다";
    const tail = [...rec, at("user", "/code-review", 54.2)];
    const out = withLocals(tail, [{ userText: "/code-review", texts: ["diff 를 읽습니다", findings], at: 54_000 }], { latest: false, oldest: false });
    expect(shape(out).slice(4)).toEqual(["user:/code-review", "assistant:diff 를 읽습니다", `assistant:${findings}`]);
    // 기록에 이미 있는 글은 겹치지 않는다
    const has = [...tail, at("assistant", "diff 를 읽습니다", 55)];
    expect(shape(withLocals(has, [{ userText: "/code-review", texts: ["diff 를 읽습니다", findings], at: 54_000 }], { latest: true, oldest: true })).slice(4)).toEqual([
      "user:/code-review",
      "assistant:diff 를 읽습니다",
      `assistant:${findings}`,
    ]);
  });

  it("`/goal` 꼴(사람 말 숨음 · 출력은 기록에) — 말 하나 · Goal set 한 줄", () => {
    const goal = [...rec, at("assistant", "Goal set: 시험 통과", 54.1)];
    const out = withLocals(goal, [{ userText: "/goal 시험 통과", texts: ["Goal set: 시험 통과"], at: 54_000 }], { latest: true, oldest: true });
    expect(shape(out).slice(4)).toEqual(["user:/goal 시험 통과", "assistant:Goal set: 시험 통과"]);
  });

  it("같은 명령을 뒤에 또 — 각자 제 출력만", () => {
    const twice = [...rec, at("user", "/code-review low", 54.2), at("user", "/code-review low", 64.2)];
    const out = withLocals(
      twice,
      [
        { userText: "/code-review low", texts: ["(none)"], at: 54_000 },
        { userText: "/code-review low", texts: ["발견 하나"], at: 64_000 },
      ],
      { latest: true, oldest: true },
    );
    expect(shape(out).slice(4)).toEqual(["user:/code-review low", "assistant:(none)", "user:/code-review low", "assistant:발견 하나"]);
  });

  it("`/usr/bin` 으로 시작하는 보통 말 — 명령으로 잡지 않고 기록 그대로", () => {
    const s = turn("/usr/bin/env 가 뭐야", [{ t: "turnStarted", turn: null }, { t: "text", item: null, text: "환경을 정하고 실행합니다" }]);
    const local = localCommandOf(s, 54_000);
    const asked = [...rec, at("user", "/usr/bin/env 가 뭐야", 54.2), at("assistant", "환경을 정하고 실행합니다", 55)];
    expect(local).not.toBeNull();
    expect(withLocals(asked, local ? [local] : [], { latest: true, oldest: true })).toEqual(asked);
  });
});

describe("계획 줄 — 사람이 본 글 · 결과를 기록 줄에 얹는다", () => {
  const at = (it: TranscriptItem, t: number): TranscriptItem => ({ ...it, at: t });
  const exit = (t: number, plan: TranscriptItem["plan"]): TranscriptItem => ({
    ...item("tool"),
    at: t,
    tool: { name: "ExitPlanMode", summary: "", input: '{"plan":"# stale"}', inputTruncated: false, output: "ok", outputTruncated: false, error: false },
    plan,
  });

  it("isPlanRow — Codex 계획 글 · Claude ExitPlanMode 줄만", () => {
    expect(isPlanRow({ ...item("assistant", "1. a"), plan: {} })).toBe(true);
    expect(isPlanRow(item("assistant", "1. a"))).toBe(false);
    expect(isPlanRow({ ...item("assistant", " "), plan: {} })).toBe(false);
    expect(isPlanRow(exit(1, { file: "p.md" }))).toBe(true);
    expect(isPlanRow({ ...exit(1, null) })).toBe(false);
  });

  it("답한 때보다 늦지 않은 마지막 계획 줄에 · 본문은 사람이 본 글 · 기록에 없는 고칠 점을 더한다", () => {
    const rec = [at(item("user", "계획 세워"), 10), exit(20, { file: "p.md", outcome: "kept" }), exit(40, { body: "# d", file: "p.md", outcome: "approved" }), at(item("assistant", "끝"), 60)];
    const out = withPlans(rec, [
      { at: 30, plan: "# c", file: "p.md", outcome: "kept", feedback: "c 대신 d" },
      { at: 50, plan: "# d", file: "p.md", outcome: "approved", feedback: null },
    ]);
    expect(out[1].plan).toEqual({ body: "# c", bodyTruncated: false, file: "p.md", outcome: "kept", feedback: "c 대신 d" });
    expect(out[2].plan).toEqual({ body: "# d", bodyTruncated: false, file: "p.md", outcome: "approved" });
    expect(rec[1].plan).toEqual({ file: "p.md", outcome: "kept" }); // 받은 배열은 그대로
  });

  it("사이에 사람 말이 있거나 아직 기록에 없는 계획은 얹지 않는다 · 거둬진 결과는 기록 결과를 둔다", () => {
    const rec = [exit(20, { file: "p.md", outcome: "approved" }), at(item("user", "다음"), 30)];
    expect(withPlans(rec, [{ at: 40, plan: "# 새", file: null, outcome: "approved", feedback: null }])).toEqual(rec);
    const cancelled = withPlans([exit(20, { outcome: "approved" })], [{ at: 25, plan: "# x", file: null, outcome: "cancelled", feedback: null }]);
    expect(cancelled[0].plan?.outcome).toBe("approved");
    expect(withPlans(rec, [])).toEqual(rec);
  });
});
