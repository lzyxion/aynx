import { beforeEach, describe, expect, it, vi } from "vitest";

const ask = vi.fn();
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: (...a: unknown[]) => ask(...a) }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}${JSON.stringify(p)}` : key) }));

import { confirmDbEditsClose, dbEditPanes, hasDbEdits, noteDbEdits } from "./db-edits";
import { showNotice } from "$lib/app/notice";

beforeEach(() => {
  for (const id of ["a", "b", "c"]) noteDbEdits(id, null);
  ask.mockReset();
  vi.mocked(showNotice).mockClear();
});

describe("적용하지 않은 셀 변경의 표", () => {
  it("0 · null 이면 지운다 · 고른 타일 중 있는 것만", () => {
    noteDbEdits("a", 3);
    noteDbEdits("b", 0);
    expect(hasDbEdits("a")).toBe(true);
    expect(hasDbEdits("b")).toBe(false);
    expect(dbEditPanes(["a", "b", "c", "a"])).toEqual(["a"]);
    noteDbEdits("a", null);
    expect(hasDbEdits("a")).toBe(false);
  });
});

describe("닫기 전 물음 — 버리고 닫기 / 취소", () => {
  it("없으면 묻지 않고 닫는다", async () => {
    expect(await confirmDbEditsClose(["c"], () => "x")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
  it("칸 수를 더하고 타일 이름을 줄마다", async () => {
    noteDbEdits("a", 2);
    noteDbEdits("b", 3);
    ask.mockResolvedValue(true);
    expect(await confirmDbEditsClose(["a", "b", "c"], (id) => `name-${id}`)).toBe(true);
    const [body, opts] = ask.mock.calls[0] as [string, { okLabel: string; danger: boolean }];
    expect(body).toContain('app.dbEdits.close.body{"cells":5}');
    expect(body).toContain("· name-a");
    expect(body).not.toContain("name-c");
    expect(opts).toMatchObject({ okLabel: "app.dbEdits.close.ok", danger: true });
  });
  it("[취소] · 대화 실패면 닫지 않는다", async () => {
    noteDbEdits("b", 1);
    ask.mockResolvedValueOnce(false);
    expect(await confirmDbEditsClose(["b"], () => "")).toBe(false);
    ask.mockRejectedValueOnce(new Error("no dialog"));
    expect(await confirmDbEditsClose(["b"], () => "")).toBe(false);
    expect(showNotice).toHaveBeenCalledWith("app.dbEdits.close.noDialog");
  });
});
