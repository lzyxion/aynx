// 오케스트레이션 탭([크게 보기])은 걷었다 — 옛 저장본의 표지 탭은 읽을 때 버리고, 창 이관 짐 · 거울의 표지는 걷는다.
import { describe, expect, it } from "vitest";
import { newLocalPane, newProducerPane, newRunPane, type PaneSpec, type TabSpec } from "$lib/session";
import { deserialize, parseTabFile, serialize } from "$lib/tabs";
import { adoptTab } from "$lib/session";
import { buildSnapshot, parseSnapshot } from "$lib/mirror/snapshot";
import { orchEscapeAllowed, newProducerChatId } from "./orch-tab";

let seq = 0;

function tab(root: TabSpec["root"]): TabSpec {
  seq += 1;
  return { id: `t${seq}`, title: `탭 ${seq}`, root };
}
function chatLeaf(): PaneSpec {
  return newProducerPane({ chatId: newProducerChatId(), cli: "claude", model: "", effort: "", studio: "C:/repo", opened: true });
}
/** 프로듀서 채팅 옆 진행 칸 — 보통 탭이다 */
function albumTab(runId: string): TabSpec {
  return tab({ type: "split", dir: "row", ratio: 0.5, a: { type: "leaf", pane: chatLeaf() }, b: { type: "leaf", pane: newRunPane(runId) } });
}
const snapshotOf = (tabs: TabSpec[], active: string) =>
  buildSnapshot({ source: "home", workspace: { id: "w1", name: "W" }, tabs: tabs.map((t) => ({ ...t, workspaceId: "w1" })), activeTabId: active, focusOf: () => null });

describe("옛 오케스트레이션 탭 저장본", () => {
  it("진행 칸을 담은 보통 탭은 저장 · 창 이관 · 거울에서 그대로다", () => {
    const a = albumTab("r");
    const restored = deserialize(JSON.parse(JSON.stringify(serialize([a], a.id))));
    expect(restored.tabs).toHaveLength(1);
    expect(JSON.stringify(restored.tabs[0].root)).toContain('"runId":"r"');
    expect(Object.keys(restored.tabs[0])).not.toContain("orch");
  });

  it("표지(앨범 · 트랙 · 라이브러리 · 스튜디오 · 아티스트)가 있는 탭은 그 탭만 버리고 나머지와 활성 위치를 지킨다", () => {
    const plain = tab({ type: "leaf", pane: newLocalPane() });
    const a = albumTab("run-9");
    const file = serialize([plain, a, plain], a.id) as unknown as { activeIndex: number; workspaces: Record<string, unknown>[] };
    const album = { ...file.workspaces[1], orch: { view: "album", runId: "run-9" } };
    const track = { ...file.workspaces[0], orch: { view: "track", runId: "run-9", taskId: "t" } };
    const studio = { ...file.workspaces[0], orch: { view: "studio", repo: "C:/a" } };
    file.workspaces = [track, file.workspaces[0], album, studio, file.workspaces[1], { ...file.workspaces[2], orch: { view: "library" } }];
    file.activeIndex = 4;
    const parsed = parseTabFile(JSON.stringify(file))!;
    expect(parsed.workspaces).toHaveLength(2);
    expect(parsed.activeIndex).toBe(1);
    expect(parsed.workspaces.every((w) => (w as { orch?: unknown }).orch === undefined)).toBe(true);
    const back = deserialize(parsed);
    expect(back.tabs).toHaveLength(2);
  });

  it("워크스페이스 파일(parseTabFile 을 거치지 않음)도 표지 탭은 deserialize 가 버린다 · 활성이 버려지면 첫 탭", () => {
    const plain = tab({ type: "leaf", pane: newLocalPane() });
    const a = albumTab("run-9");
    const file = serialize([plain, a], a.id) as unknown as { activeIndex: number; workspaces: Record<string, unknown>[] };
    const old = { ...file.workspaces[1], orch: { view: "album", runId: "run-9" } };
    const back = deserialize({ version: 1, activeIndex: 0, workspaces: [old, ...file.workspaces] } as never);
    expect(back.tabs).toHaveLength(2);
    expect(back.activeId).toBe(back.tabs[0].id);
  });

  it("남은 것이 표지 탭뿐이면 파일을 읽지 않은 것과 같다(null) — 죽지 않는다", () => {
    const plain = tab({ type: "leaf", pane: newLocalPane() });
    const file = serialize([plain], plain.id) as unknown as { workspaces: Record<string, unknown>[] };
    file.workspaces[0].orch = { view: "album", runId: "r" };
    expect(parseTabFile(JSON.stringify(file))).toBeNull();
  });

  it("창 이관 짐 · 거울의 옛 표지는 표지만 걷는다(탭은 보통 탭)", () => {
    const a = albumTab("r");
    const raw = JSON.parse(JSON.stringify(a));
    raw.orch = { view: "album", runId: "r" };
    expect(Object.keys(adoptTab(raw, () => undefined))).not.toContain("orch");
    const snap = JSON.parse(JSON.stringify(snapshotOf([a], a.id)));
    snap.tabs[0].orch = { view: "album", runId: "r" };
    expect(Object.keys(parseSnapshot(snap)?.tabs[0] ?? {})).not.toContain("orch");
  });
});

describe("Esc", () => {
  it("입력 · 메뉴 · 모달 · 조합 · 수식키가 없을 때만 이동", () => {
    const esc = { key: "Escape", code: "Escape", defaultPrevented: false, isComposing: false, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
    expect(orchEscapeAllowed(esc, false)).toBe(true);
    expect(orchEscapeAllowed(esc, true)).toBe(false);
    expect(orchEscapeAllowed({ ...esc, key: "Process" }, false)).toBe(false);
    for (const key of ["defaultPrevented", "isComposing", "ctrlKey", "altKey", "shiftKey", "metaKey"] as const) expect(orchEscapeAllowed({ ...esc, [key]: true }, false)).toBe(false);
  });
});
