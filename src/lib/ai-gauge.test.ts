import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GAUGE_SEGMENTS, gaugeIconName, gaugeIndex, gaugeKeyStep, gaugeTone, segmentFilled, segmentShape, stageTone } from "./ai-gauge";
import { UI_ICONS } from "./ui-icons.generated";
import { AI_STAGES, AI_STAGE_NAME } from "./delegation";
import { DB_AI_LEVELS, DB_AI_NAME } from "./db-ai";
import { ko } from "./i18n/ko";
import { en } from "./i18n/en";

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("AI 권한 게이지 — 자리 · 칸(10-23)", () => {
  it("게이지 글리프 이름 — 자리마다 하나 · 생성 목록에 있다 · 고른 것이 없으면 끔", () => {
    for (let at = 0; at <= GAUGE_SEGMENTS; at++) {
      expect(gaugeIconName(at)).toBe(`ai-gauge-${at}`);
      expect(UI_ICONS).toHaveProperty(gaugeIconName(at));
      // 찬 막대 수 = 자리 (빈 막대는 옅은 칠)
      const body = UI_ICONS[gaugeIconName(at)]!.body;
      expect((body.match(/<rect /g) ?? []).length).toBe(GAUGE_SEGMENTS);
      expect((body.match(/fill-opacity/g) ?? []).length).toBe(GAUGE_SEGMENTS - at);
    }
    expect(gaugeIconName(-1)).toBe("ai-gauge-0");
  });

  it("호스트 · DB 단계는 둘 다 끔 + 칸 넷", () => {
    expect(AI_STAGES.length).toBe(GAUGE_SEGMENTS + 1);
    expect(DB_AI_LEVELS.length).toBe(GAUGE_SEGMENTS + 1);
    expect(gaugeIndex(AI_STAGES, "off")).toBe(0);
    expect(gaugeIndex(AI_STAGES, "all")).toBe(4);
    expect(gaugeIndex(DB_AI_LEVELS, "approve")).toBe(3);
    expect(gaugeIndex(DB_AI_LEVELS, null)).toBe(-1);
  });

  it("고른 자리까지 칸이 찬다 — 끔이면 하나도 · 모두 승인이면 넷 다", () => {
    const filled = (at: number) => [1, 2, 3, 4].filter((s) => segmentFilled(s, at));
    expect(filled(-1)).toEqual([]);
    expect(filled(0)).toEqual([]);
    expect(filled(2)).toEqual([1, 2]);
    expect(filled(4)).toEqual([1, 2, 3, 4]);
    expect(segmentFilled(0, 4)).toBe(false); // 자리 0 은 칸이 아니라 고리
  });

  it("색 자리 = 지금 자리(고른 것이 없으면 중성) · 첫 · 마지막 칸만 바깥 끝이 둥글다", () => {
    expect([-1, 0, 1, 2, 3, 4].map(gaugeTone)).toEqual([0, 0, 1, 2, 3, 4]);
    expect([1, 2, 3, 4].map(segmentShape)).toEqual(["start", "mid", "mid", "end"]);
  });

  it("단계 알약의 색 자리는 이름을 따른다 — 호스트와 DB 의 같은 이름은 같은 색", () => {
    expect(AI_STAGES.map(stageTone)).toEqual([0, 1, 2, 3, 4]);
    expect(DB_AI_LEVELS.map(stageTone)).toEqual([0, 1, 1, 2, 4]);
  });

  it("←→ 는 한 칸씩 · 끝에서 돌지 않는다(모두 승인 ↔ 끔 도약 없음) · 고른 것이 없으면 끔부터", () => {
    expect(gaugeKeyStep(2, "ArrowRight", 5)).toBe(3);
    expect(gaugeKeyStep(2, "ArrowLeft", 5)).toBe(1);
    expect(gaugeKeyStep(4, "ArrowRight", 5)).toBeNull();
    expect(gaugeKeyStep(0, "ArrowLeft", 5)).toBeNull();
    expect(gaugeKeyStep(-1, "ArrowLeft", 5)).toBe(0);
    expect(gaugeKeyStep(-1, "ArrowRight", 5)).toBe(0);
    expect(gaugeKeyStep(1, "ArrowUp", 5)).toBeNull();
    expect(gaugeKeyStep(1, "Home", 5)).toBeNull();
  });

  it("이름 — 모든 언어에서 같은 짧은 영어 낱말(10-23): Off · Read · Ask · Auto · YOLO / Off · Schema · Read · Ask · YOLO", () => {
    for (const dict of [ko, en]) {
      const k = (key: string) => (dict as Record<string, Record<string, string>>)[key.split(".")[0]][key.slice(key.indexOf(".") + 1)];
      expect(AI_STAGES.map((s) => k(AI_STAGE_NAME[s]))).toEqual(["Off", "Read", "Ask", "Auto", "YOLO"]);
      expect(DB_AI_LEVELS.map((s) => k(DB_AI_NAME[s]))).toEqual(["Off", "Schema", "Read", "Ask", "YOLO"]);
    }
    // 짧은 이름 표 · 키는 걷혔다(넓은 자리 · 좁은 자리가 같은 글자)
    expect(src("./AiGauge.svelte")).not.toContain("shortOf");
    expect(Object.keys(ko.app).filter((key) => /^(ai\.stage|dbai\.level)\.[a-z]+\.short$/.test(key))).toEqual([]);
  });
});

describe("게이지 하나로 — 네 자리가 같은 고르개(10-23)", () => {
  it("호스트 폼 · DB 연결 폼 · 칩 팝오버가 `AiGauge` 를 쓰고 예전 세그먼트 · 단계 줄은 없다", () => {
    for (const rel of ["./HostForm.svelte", "./dialogs/DbPickerDialog.svelte", "./pane/AiPermMenu.svelte"]) {
      const s = src(rel);
      expect(s, rel).toContain("<AiGauge");
      expect(s, rel).not.toContain("ai-seg-btn");
      expect(s, rel).not.toContain('role="menuitemradio"');
    }
    // 고르는 규칙은 그대로 — 확인 상자는 부르는 쪽(폼 · 사본)에 남는다
    expect(src("./HostForm.svelte")).toContain("onpick={(s) => void pickAiStage(s)}");
    expect(src("./dialogs/DbPickerDialog.svelte")).toContain("onpick={(l) => void setConnAi(l)}");
    expect(src("./AiGauge.svelte")).not.toContain("confirmApproveAll");
  });

  it("고르개는 radiogroup · 단추마다 radio + aria-label · ←→ 만 받는다", () => {
    const g = src("./AiGauge.svelte");
    expect(g).toContain('role="radiogroup"');
    expect(g).toContain('role="radio"');
    expect(g).toContain("aria-label={nameOf(lv)}");
    // 잠긴 자리(10-23 로컬 팝오버 전용)는 11-18 에 팝오버와 함께 걷혔다
    expect(g).not.toContain("lockedFrom");
    expect(src("./pane/AiPermMenu.svelte")).not.toContain("lockedFrom");
    expect(ko.app).not.toHaveProperty(["ai.gauge.locked"]);
    expect(en.app).not.toHaveProperty(["ai.gauge.locked"]);
    expect(g).toContain("gaugeKeyStep(");
  });

  it("머리줄 칩 · 설정 › 보안 표 · 런처 독은 게이지 없이 단계 이름 알약이다", () => {
    // 원격 · 쿼리 둘 + 권한을 줄 수 없는 타일의 흐린 Off 칩 하나
    const chips = src("./pane/HeaderChips.svelte");
    expect(chips.match(/class="hchip ai-chip/g)?.length).toBe(3);
    expect(chips).toContain("data-ai-tone={stageTone(aiStage)}");
    expect(chips).toContain("data-ai-tone={stageTone(dbAi.level)}");
    expect(chips).toContain("--c: var(--ai-chip-c);");
    // 10-23 사용자 결정 — 끔이어도 칩이 선다(Off · 흐린 색). 숨기는 길은 설정의 'ai' 칩 하나
    expect(chips).not.toContain('aiStage !== "off"');
    expect(chips).not.toContain("dbAi.shown");
    expect(src("./theme.css")).toContain("--ai-chip-c: var(--chip-ai-off);");
    expect(src("./theme.css")).toContain("--chip-ai-off: var(--ai-lv0);");
    expect(chips).not.toContain("data-ai-read-chip");
    // 별칭 없는 원격 · 목록에 없는 DB 연결 — 팝오버가 없으니 흐린 Off 칩이 ⋯ 메뉴와 같은 이유를 말한다
    expect(chips).toContain("data-ai-chip-disabled");
    expect(chips).toContain('t("app.ai.adhoc")');
    expect(chips).toContain('t("pane.menu.dbaiperm.missing")');
    expect(src("./settings/DelegationHostsView.svelte")).toContain("data-ai-tone={stageTone(stage)}");
    expect(src("./settings/DbAiTargetsView.svelte")).toContain("data-ai-tone={orphan || broken ? 0 : stageTone(v.level)}");
    expect(src("./settings/credentials.css")).toContain("color: var(--ai-chip-c);");
    const chipsSetting = src("./settings/HeaderChipsSetting.svelte");
    for (const rel of ["./pane/HeaderChips.svelte", "./settings/DelegationHostsView.svelte", "./settings/DbAiTargetsView.svelte", "./settings/HeaderChipsSetting.svelte"]) {
      expect(src(rel), rel).not.toContain("AiGaugeMini");
    }
    // 11-18 — 터미널 바탕 위의 두 자리(머리줄 · 설정 막대)는 단계 색을 터미널 밝기 기준 토큰으로 바꿔 입는다(Off · Read 는 그대로)
    expect(chipsSetting).toContain("--chip-ai-approve: var(--ai-term-lv2);");
    const head = src("./pane/PaneHeader.svelte");
    expect(head).toContain("--chip-ai-approve: var(--ai-term-lv2);");
    const css = src("./theme.css");
    expect(css).toContain("--ai-term-lv2: var(--ai-lv2);");
    expect(css).toContain(':root[data-theme="light"][data-term-tone="dark"] {');
    expect(css).toContain(':root:not([data-theme="light"])[data-term-tone="light"] {');
  });

  it("단계 그림 표는 걷혔다 — 단계는 이름 알약과 게이지(고르개 · 메뉴 글리프)가 말한다", () => {
    expect(src("./delegation.ts")).not.toContain("AI_STAGE_ICON");
    expect(src("./db-ai.ts")).not.toContain("DB_AI_ICON");
    expect(src("./browser/HostList.svelte")).toContain("data-ai-tone={stageTone(stage)}");
    expect(src("./browser/HostList.svelte")).toContain("AI_STAGE_NAME[stage]");
  });

  it("모두 승인 색은 실패색이 아니라 주황(`--ai-lv4`) — 칩 토큰도 그 별칭", () => {
    const css = src("./theme.css");
    expect(css).toContain("--chip-ai-all: var(--ai-lv4);");
    expect(css).not.toMatch(/--chip-ai-all:[^;]*--err/);
    expect(css).toContain("--chip-ai-auto: var(--ai-lv3);");
  });
});
