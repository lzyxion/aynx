import { describe, expect, it } from "vitest";
import {
  forgetOpen,
  parseRecentOpens,
  projectOpenedAt,
  recordOpen,
  RECENT_OPENS_CAP,
  type RecentOpen,
} from "$lib/recent-worktrees";

const open = (projectId: string, worktree: string | null, at: number, label: string | null = null): RecentOpen => ({
  projectId,
  worktree,
  label,
  at,
});

describe("기록 — 적기 · 읽기 · 지우기", () => {
  it("같은 자리는 늦은 하나만 · 늦은 순 · 상한", () => {
    let list: RecentOpen[] = [];
    list = recordOpen(list, open("L", "C:\\src\\proj-wt\\feat", 1, "feat"));
    list = recordOpen(list, open("L", null, 2));
    list = recordOpen(list, open("L", "c:/src/proj-wt/feat", 3, "feat")); // 같은 자리(구분자·대소문자)
    expect(list.map((e) => [e.worktree, e.at])).toEqual([
      ["c:/src/proj-wt/feat", 3],
      [null, 2],
    ]);
    for (let i = 0; i < RECENT_OPENS_CAP + 5; i++) list = recordOpen(list, open("L", `C:\\w\\${i}`, 10 + i));
    expect(list).toHaveLength(RECENT_OPENS_CAP);
    expect(list[0].worktree).toBe(`C:\\w\\${RECENT_OPENS_CAP + 4}`);
  });

  it("원격은 부르는 쪽의 열쇠(홈을 편 것)로 같은 자리를 안다", () => {
    const keyOf = (_id: string, p: string) => p.replace(/^~/, "/root");
    let list = recordOpen([], open("R", "~/api-wt/fix", 1, "fix"), keyOf);
    list = recordOpen(list, open("R", "/root/api-wt/fix", 2, "fix"), keyOf);
    expect(list).toHaveLength(1);
    expect(forgetOpen(list, "R", "~/api-wt/fix", keyOf)).toEqual([]);
  });

  it("parse 는 던지지 않고 어긋난 줄을 버린다", () => {
    expect(parseRecentOpens(null)).toEqual([]);
    expect(parseRecentOpens("{bad")).toEqual([]);
    expect(parseRecentOpens(JSON.stringify({}))).toEqual([]);
    const raw = JSON.stringify([
      { projectId: "L", worktree: "C:\\a", label: "a", at: 5 },
      { projectId: "", worktree: null, at: 1 },
      { projectId: "L", worktree: null, label: "x", at: 7 },
      { projectId: "L", at: "nope" },
    ]);
    expect(parseRecentOpens(raw)).toEqual([open("L", null, 7), open("L", "C:\\a", 5, "a")]);
  });

  it("projectOpenedAt = 주 폴더를 연 시각만", () => {
    const list = [open("L", "C:\\a", 9, "a"), open("L", null, 4)];
    expect(projectOpenedAt(list, "L")).toBe(4);
    expect(projectOpenedAt(list, "R")).toBeNull();
  });
});
