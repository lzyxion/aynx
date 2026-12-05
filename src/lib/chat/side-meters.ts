// 사이드 채팅의 계기 — 스냅숏 · 사건을 채팅 타일과 같은 판정 함수로 접는 순수 층.
// 칸 이름 · 꼴은 채팅 타일 스냅숏과 같다(서버 판 48). 옛 서버의 스냅숏에는 칸이 없다 — 모두 "모름"(표시 없음)으로 읽는다.

import type { ChatTileCompaction, ChatTileContext, ChatTileMcpStatus, ChatTileSpeed, ChatTileTiers } from "$lib/chat-tile/chat-tile-api";
import { mcpRowsInherit, mcpRowsOf, mcpStatusOf, type McpAsk } from "$lib/chat-tile/chat-tile-mcp";
import { speedOf } from "$lib/chat-tile/chat-tile-speed";
import { cliDefaultOf, tiersOf, tierWordOk, type ChatTileCliDefault } from "$lib/chat-tile/spec";
import type { SideChatEv, SideChatSnapshot } from "$lib/side-chat-api";

export interface SideMeters {
  context: ChatTileContext | null;
  speed: ChatTileSpeed | null;
  lastCompaction: ChatTileCompaction | null;
  mcpStatus: ChatTileMcpStatus | null;
  /** 사람이 연 MCP 상태 읽기의 진행 — 시한은 부르는 쪽 */
  mcpAsk: McpAsk | null;
  mcpError: string | null;
  /** 사람이 고른 속도 등급(서버 메모리뿐 — 채팅을 닫으면 잃는다) · null = CLI 기본 */
  tier: string | null;
  tiers: ChatTileTiers | null;
  /** CLI 가 마지막으로 알린 모델 — 고른 모델이 없을 때 등급 표의 열쇠 */
  cliModel: string | null;
  /** 모델을 고르지 않고 뜬 CLI 가 알린 실제 값 — 고르거나 프로세스가 끝나면 null */
  cliDefault: ChatTileCliDefault | null;
  /** 압축을 보내고 턴이 서기를 기다린다 */
  compactBusy: boolean;
}

export function emptyMeters(): SideMeters {
  return {
    context: null,
    speed: null,
    lastCompaction: null,
    mcpStatus: null,
    mcpAsk: null,
    mcpError: null,
    tier: null,
    tiers: null,
    cliModel: null,
    cliDefault: null,
    compactBusy: false,
  };
}

function contextOf(raw: unknown): ChatTileContext | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.used !== "number" || !Number.isFinite(r.used)) return null;
  return { used: r.used, window: typeof r.window === "number" ? r.window : null, source: typeof r.source === "string" ? r.source : "" };
}

function compactionOf(raw: unknown): ChatTileCompaction | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { trigger: typeof r.trigger === "string" ? r.trigger : null, preTokens: n(r.preTokens), postTokens: n(r.postTokens) };
}

/** `prev` 는 같은 CLI 의 사본일 때만 — 묻는 중 표시 · 이 창이 본 모델만 잇는다 */
export function metersOf(snap: SideChatSnapshot, prev: SideMeters | null): SideMeters {
  return {
    context: contextOf(snap.context),
    speed: speedOf(snap.speed),
    lastCompaction: compactionOf(snap.lastCompaction),
    mcpStatus: mcpStatusOf(snap.mcpStatus ?? null),
    mcpAsk: prev?.mcpAsk ?? null,
    mcpError: prev?.mcpError ?? null,
    tier: snap.cli === "codex" && tierWordOk(snap.tier) ? snap.tier : null,
    tiers: tiersOf(snap.tiers ?? null),
    cliModel: typeof snap.cliModel === "string" && snap.cliModel !== "" ? snap.cliModel : (prev?.cliModel ?? null),
    cliDefault: snap.model === "" ? cliDefaultOf(snap.cliDefault ?? null) : null,
    compactBusy: (prev?.compactBusy ?? false) && snap.status !== "running",
  };
}

/** `pick` = 사람이 고른 모델(`""` = CLI 기본) — 고른 동안 온 CLI 기본은 받지 않는다(서버도 지우지만 고른 직후의 사건이 남을 수 있다) */
export function foldMeters(m: SideMeters, ev: SideChatEv, pick: string): SideMeters {
  switch (ev.t) {
    case "turnStarted": {
      // 속도는 지우지 않는다 — 새 턴의 첫 속도 사건까지 지난 값을 둬 계기의 속도 칸이 빠졌다 붙지 않게 한다
      const speed = m.speed?.live ? { ...m.speed, live: false, paused: false } : m.speed;
      return m.compactBusy || speed !== m.speed ? { ...m, compactBusy: false, speed } : m;
    }
    case "contextUsage":
      return { ...m, context: contextOf(ev) };
    case "turnSpeed":
      return { ...m, speed: speedOf(ev) };
    case "turnEnded":
      return m.speed?.live ? { ...m, speed: { ...m.speed, live: false, paused: false } } : m;
    case "compaction":
      return ev.phase === "done" ? { ...m, lastCompaction: compactionOf(ev) } : m;
    case "mcpStatus": {
      // 사건에는 허용 칸 밖이 없어야 한다 — 와도 여기서 버린다
      const source = ev.source === "init" || ev.source === "startup" ? ev.source : "list";
      const mcpStatus = { servers: mcpRowsInherit(mcpRowsOf(ev.servers), m.mcpStatus?.servers ?? null), source, stale: false };
      return ev.source === "list" ? { ...m, mcpStatus, mcpAsk: null, mcpError: null } : { ...m, mcpStatus };
    }
    case "notice":
      return ev.code === "mcp-status-failed" && (m.mcpAsk === "asking" || m.mcpAsk === "slow") ? { ...m, mcpAsk: "failed" } : m;
    case "serviceTiers":
      return { ...m, tiers: tiersOf({ byModel: ev.byModel, thread: ev.thread }) };
    case "ready":
      return typeof ev.model === "string" && ev.model !== "" ? { ...m, cliModel: ev.model } : m;
    case "cliDefault":
      return { ...m, cliDefault: pick === "" ? cliDefaultOf(ev) : null };
    case "exited":
      return { ...m, cliDefault: null, compactBusy: false, speed: m.speed && { ...m.speed, live: false, paused: false } };
    default:
      return m;
  }
}

/** 등급 표의 열쇠 — 고른 모델 · 없으면 CLI 가 알린 실효 이름(채팅 타일 `chatTileModelNow` 와 같은 순서) */
export function sideModelNow(m: SideMeters, pick: string, stateModel: string): string {
  return pick || m.cliModel || stateModel || "";
}
