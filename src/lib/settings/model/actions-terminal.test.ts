import { beforeEach, describe, expect, it, vi } from "vitest";

// 스토어의 `$derived` 두 개(`rightClick` · `copyOnSelect`)를 게터로 흉내 낸다 — 판정식은 `store.svelte.ts` 와 같아야 한다.
vi.mock("./store.svelte.js", async () => {
  const { emptySettings } = await import("./normalize");
  const settings = {
    current: emptySettings(),
    get rightClick() {
      return settings.current.terminal.right_click ?? "menu";
    },
    get copyOnSelect() {
      return settings.current.terminal.copy_on_select ?? settings.rightClick === "paste";
    },
  };
  return { settings, applySettings: vi.fn() };
});

import { emptySettings } from "./normalize";
import { settings } from "./store.svelte.js";
import { setCopyOnSelect, setRightClick } from "./actions-terminal";

describe("우클릭 붙여넣기 · 선택하면 바로 복사는 따로 움직인다", () => {
  beforeEach(() => {
    settings.current = emptySettings();
  });

  it("새로 깐 사용자는 둘 다 꺼짐이고 파일에 아무것도 남지 않는다", () => {
    expect(settings.rightClick).toBe("menu");
    expect(settings.copyOnSelect).toBe(false);
  });

  it("0.1.16 의 `right_click = paste` 는 두 스위치를 모두 켠 것으로 잇는다", () => {
    settings.current.terminal.right_click = "paste";
    expect(settings.copyOnSelect).toBe(true);
  });

  it("우클릭만 켜도 선택 복사는 꺼진 채다", () => {
    setRightClick("paste");
    expect(settings.rightClick).toBe("paste");
    expect(settings.copyOnSelect).toBe(false);
    expect(settings.current.terminal.copy_on_select).toBe(false);
  });

  it("0.1.16 에서 넘어온 사용자가 우클릭을 꺼도 선택 복사는 켜진 채다", () => {
    settings.current.terminal.right_click = "paste";
    setRightClick("menu");
    expect(settings.current.terminal.right_click).toBeUndefined();
    expect(settings.copyOnSelect).toBe(true);
    expect(settings.current.terminal.copy_on_select).toBe(true);
  });

  it("우클릭과 같은 값이면 비운다 — 파일에 군말이 남지 않는다", () => {
    setCopyOnSelect(true);
    setCopyOnSelect(false);
    expect(settings.current.terminal.copy_on_select).toBeUndefined();
    setRightClick("paste");
    setCopyOnSelect(true);
    expect(settings.current.terminal.copy_on_select).toBeUndefined();
    expect(settings.copyOnSelect).toBe(true);
  });
});
