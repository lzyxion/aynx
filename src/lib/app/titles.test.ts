import { describe, expect, it, vi } from "vitest";

vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));

import { displayName, displayTabTitle, reportRemoteWebPage } from "./titles.svelte.js";
import type { PaneSpec, TabSpec } from "$lib/session";

describe("원격 창 브라우저 타일 이름", () => {
  const pane: PaneSpec = { id: "w1", kind: "web", web: { url: "https://main.example/", title: "Main" } };
  const tab = { id: "t1", title: "Tab 1", root: { type: "leaf", pane } } as unknown as TabSpec;

  it("이 기기에서 고른 탭을 따르고, 내려놓으면 메인 PC 가 고른 탭으로 돌아간다", () => {
    expect(displayName(pane)).toBe("Main");
    reportRemoteWebPage("w1", { title: "Picked", url: "https://picked.example/" });
    expect(displayName(pane)).toBe("Picked");
    expect(displayTabTitle(tab)).toBe("Picked");
    reportRemoteWebPage("w1", { title: "", url: "https://host.example/x" });
    expect(displayName(pane)).toBe("host.example");
    reportRemoteWebPage("w1", null);
    expect(displayName(pane)).toBe("Main");
  });

  it("사람이 지은 탭 이름은 덮지 않는다", () => {
    reportRemoteWebPage("w1", { title: "Picked", url: "https://picked.example/" });
    expect(displayTabTitle({ ...tab, name: "내 탭" } as TabSpec)).toBe("내 탭");
    reportRemoteWebPage("w1", null);
  });
});
