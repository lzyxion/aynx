import type { TranscriptItem, TranscriptTool } from "$lib/context";
import { mcpToolParts, toolFlag } from "$lib/transcript";
import { toolRole, type ToolRole } from "$lib/tool-roles";

/**
 * 기록 보기의 도구 줄 묶기(순수) — 연달아 있는 도구 줄(run) 안에서 끝난 도구를 문장 한 줄로(글은 `tool-fold-text.ts`).
 * 하위 에이전트 · 도는 도구 · 턴이 도는 동안 맨 끝 run 의 마지막 도구는 제 줄로 남는다. 그리기는 `TranscriptBody`.
 */

/** `item` 이 없는 줄(부르는 쪽 카드)은 run 을 끊지 않는다 */
export interface FoldEntry {
  id: string;
  item: TranscriptItem | null;
  running: boolean;
}

/** 문장의 한 조각 — 같은 역할끼리 */
export interface FoldPart {
  role: ToolRole;
  /** 조각 첫 도구의 원래 이름 — MCP 는 서버마다, 그 밖(과 서버를 못 가른 MCP 이름)은 이름마다 따로 */
  name: string;
  ids: string[];
  tools: TranscriptTool[];
  failed: number;
  denied: number;
}

/** run 하나의 문장 줄 */
export interface ToolFold {
  /** 펼침 상태의 열쇠 — run 첫 도구의 id */
  key: string;
  /** 접힌 도구 전부 — 부른 차례 */
  ids: string[];
  /** 처음 나온 차례 */
  parts: FoldPart[];
}

export interface FoldLayout {
  /** 묶음 줄은 접힌 첫 도구의 자리에 선다 */
  at: Map<string, ToolFold>;
  /** 제 자리에 그리지 않는 도구 줄 */
  hidden: Set<string>;
  /** 접힌 도구에 걸린 말 복사 → 그 run 의 마지막 보이는 자리(줄 id 또는 `fold:<묶음 자리 id>`) */
  copyAt: Map<string, string>;
}

export const foldUnit = (anchor: string) => `fold:${anchor}`;

export function foldTools(
  flat: readonly FoldEntry[],
  o: { cards: ReadonlySet<string>; busy: boolean; copies: ReadonlySet<string> },
): FoldLayout {
  const at = new Map<string, ToolFold>();
  const hidden = new Set<string>();
  const copyAt = new Map<string, string>();
  const runs: { id: string; tool: TranscriptTool; running: boolean }[][] = [];
  let cur: { id: string; tool: TranscriptTool; running: boolean }[] = [];
  for (const f of flat) {
    if (f.item === null) continue;
    if (f.item.role === "tool" && f.item.tool && !o.cards.has(f.id)) {
      cur.push({ id: f.id, tool: f.item.tool, running: f.running });
      continue;
    }
    if (cur.length > 0) runs.push(cur);
    cur = [];
  }
  const trailing = cur.length > 0 ? cur : null;
  if (trailing) runs.push(trailing);
  const recent = o.busy && trailing ? trailing[trailing.length - 1].id : null;

  for (const run of runs) {
    const groups = new Map<string, FoldPart>();
    let fold: ToolFold | null = null;
    const units: string[] = [];
    for (const e of run) {
      const role = toolRole(e.tool.name, e.tool.summary);
      if (role === "agent" || e.running || e.id === recent) {
        units.push(e.id);
        continue;
      }
      const server = role === "mcp" ? mcpToolParts(e.tool.name)?.server : undefined;
      const gk = server !== undefined ? `mcp:${server}` : role === "mcp" || role === "other" || role === "page" ? `${role}:${e.tool.name}` : role;
      if (!fold) {
        fold = { key: run[0].id, ids: [], parts: [] };
        at.set(e.id, fold);
        units.push(foldUnit(e.id));
      }
      fold.ids.push(e.id);
      let g = groups.get(gk);
      if (!g) {
        g = { role, name: e.tool.name, ids: [], tools: [], failed: 0, denied: 0 };
        groups.set(gk, g);
        fold.parts.push(g);
      }
      g.ids.push(e.id);
      g.tools.push(e.tool);
      const flag = toolFlag(e.tool);
      if (flag === "error") g.failed++;
      else if (flag === "denied") g.denied++;
      hidden.add(e.id);
    }
    const last = units[units.length - 1];
    for (const e of run) if (hidden.has(e.id) && o.copies.has(e.id)) copyAt.set(last, e.id);
  }
  return { at, hidden, copyAt };
}
