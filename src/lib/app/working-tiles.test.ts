import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ask = vi.fn();
vi.mock("$lib/app/confirm-dialog.svelte.js", () => ({ askConfirm: (...a: unknown[]) => ask(...a) }));
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string, v?: { count?: number }) => (v?.count !== undefined ? `${key}:${v.count}` : key) }));

import { chatTileBusy, setChatTileBusy } from "./chat-tile-busy";
import { confirmWorkingClose, setTileWorkProbe, workingTiles } from "./working-tiles";

beforeEach(() => {
  for (const id of ["a", "b", "c"]) setChatTileBusy(id, false);
  ask.mockReset();
});
afterEach(() => setTileWorkProbe(chatTileBusy));

describe("일하는 타일 고르기", () => {
  it("부팅 전에는 채팅 바쁨만 · 고른 타일 중 일하는 것만 한 번씩", () => {
    setChatTileBusy("a", true);
    setChatTileBusy("b", true);
    expect(workingTiles(["a", "c", "b", "a"])).toEqual(["a", "b"]);
    setChatTileBusy("a", false);
    expect(workingTiles(["a"])).toEqual([]);
  });
  it("단 판정을 따른다", () => {
    setTileWorkProbe((id) => id === "c");
    expect(workingTiles(["a", "b", "c"])).toEqual(["c"]);
  });
});

describe("닫기 전 물음", () => {
  it("쉬면 묻지 않고 닫는다", async () => {
    expect(await confirmWorkingClose(["a", "c"], () => "x")).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
  it("하나면 타일 하나 문구 · 이름 줄", async () => {
    setChatTileBusy("a", true);
    ask.mockResolvedValue(true);
    expect(await confirmWorkingClose(["a", "c"], (id) => `name-${id}`)).toBe(true);
    const [body, opts] = ask.mock.calls[0] as [string, { title: string; okLabel: string; kind: string }];
    expect(body).toBe("pane.closeWorking.body\n\n· name-a");
    expect(opts).toMatchObject({ title: "pane.closeWorking.title", okLabel: "pane.closeWorking.ok", kind: "warning" });
  });
  it("종류가 섞여도 한 번 — 여럿 문구에 수 · 이름이 줄마다", async () => {
    const working = new Set(["chat", "agent", "shell"]);
    setTileWorkProbe((id) => working.has(id));
    ask.mockResolvedValue(true);
    expect(await confirmWorkingClose(["chat", "idle", "agent", "shell"], (id) => `name-${id}`)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    const [body, opts] = ask.mock.calls[0] as [string, { title: string }];
    expect(body).toBe("pane.closeWorkingMany.body:3\n\n· name-chat\n· name-agent\n· name-shell");
    expect(opts.title).toBe("pane.closeWorkingMany.title");
  });
  it("모두 원격 채팅 타일의 턴이면 원격에서 이어 간다는 문구 · 하나라도 아니면 멈춘다는 문구", async () => {
    setChatTileBusy("a", true, true);
    setChatTileBusy("b", true, true);
    ask.mockResolvedValue(true);
    await confirmWorkingClose(["a"], () => "");
    expect(ask.mock.calls[0][0]).toBe("pane.closeWorking.remoteBody");
    await confirmWorkingClose(["a", "b"], () => "");
    expect(ask.mock.calls[1][0]).toBe("pane.closeWorkingMany.remoteBody:2");
    setChatTileBusy("b", true);
    await confirmWorkingClose(["a", "b"], () => "");
    expect(ask.mock.calls[2][0]).toBe("pane.closeWorkingMany.body:2");
    setChatTileBusy("a", false, true);
    setChatTileBusy("a", true);
    await confirmWorkingClose(["a"], () => "");
    expect(ask.mock.calls[3][0]).toBe("pane.closeWorking.body");
  });
  it("취소 · 대화를 못 띄우면 닫지 않는다", async () => {
    setChatTileBusy("b", true);
    ask.mockResolvedValue(false);
    expect(await confirmWorkingClose(["b"], () => "")).toBe(false);
    ask.mockRejectedValue(new Error("no dialog"));
    expect(await confirmWorkingClose(["b"], () => "")).toBe(false);
  });
});
