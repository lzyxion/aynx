import { untrack } from "svelte";
import { invoke, isRemote, listen } from "../ipc";
import { requestsByPane, type McpRequest } from "$lib/mcp-requests";
import { listPanes } from "$lib/session";
import { residentWindowTabs } from "$lib/app/tabs.svelte.js";

/**
 * 에이전트의 MCP 서버 등록 요청 — 창마다 한 번 건다. 이벤트(`mcp-request-state`)는 "바뀌었다" 신호로만 쓰고 목록을 다시 읽는다
 * (작업안 대기 `app/pending-plans` 와 같은 원칙). 원격 창은 이벤트가 오지 않을 수 있어 느린 폴링을 둔다.
 */

const POLL_MS = 30_000;

let list = $state<McpRequest[]>([]);
let byPane = $state<ReadonlyMap<string, McpRequest[]>>(new Map());
let started = false;
let inflight: Promise<void> | null = null;

const EMPTY: readonly McpRequest[] = [];

/** 그 타일이 낸 요청 — 오래된 것부터 */
export function tileMcpRequests(paneId: string): readonly McpRequest[] {
  return byPane.get(paneId) ?? EMPTY;
}

export function refreshMcpRequests(): Promise<void> {
  inflight ??= invoke<McpRequest[] | null>("mcp_requests_list")
    .then((r) => {
      list = Array.isArray(r) ? r : [];
    })
    .catch(() => {
      // 세션 서버가 아직 없거나 다시 뜨는 중 — 다음 신호 · 폴링에서 다시 읽는다
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** [등록] · [거절] 이 요청을 꺼낸다 — 만료됐거나 다른 창이 먼저 꺼냈으면 `null` */
export async function takeMcpRequest(requestId: string): Promise<McpRequest | null> {
  try {
    return (await invoke<McpRequest | null>("mcp_request_take", { requestId })) ?? null;
  } finally {
    void refreshMcpRequests();
  }
}

export function startMcpRequests(): void {
  if (started) return;
  started = true;
  void refreshMcpRequests();
  void listen("mcp-request-state", () => void refreshMcpRequests());
  window.addEventListener("focus", () => void refreshMcpRequests());
  if (isRemote) setInterval(() => void refreshMcpRequests(), POLL_MS);
  $effect.root(() => {
    $effect(() => {
      const pending = list;
      const panes = residentWindowTabs().flatMap((tab) => listPanes(tab.root));
      untrack(() => (byPane = requestsByPane(pending, panes)));
    });
  });
}
