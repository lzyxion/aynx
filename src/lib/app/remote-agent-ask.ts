import { askRemoteAgent } from "$lib/app/confirm-dialog.svelte.js";
import { hostCache, lookupHost, refreshHosts, setHostCache } from "$lib/app/hosts/list.svelte.js";
import { showNotice } from "$lib/app/notice";
import { stripReason } from "$lib/error-reason";
import { hostMeta, metaToPatch, readHostMeta, setHostMeta } from "$lib/hosts";
import { t } from "$lib/i18n/i18n.svelte.js";
import { aiIconName } from "$lib/pane-icons";
import type { PaneSpec } from "$lib/session/spec";

/**
 * 원격 호스트에서 AI 를 띄우기 직전, 그 호스트의 에이전트 활성화가 어느 계층에도 적히지 않았으면 한 번 묻는다.
 * 사람이 지금 띄우는 동작만 부른다(복원 · 재접속 · tmux 다시 붙기는 묻지 않는다). `false` 면 아무것도 띄우지 않는다.
 * 쓰기는 띄우기 전에 끝나야 한다. SSH 열기가 접속 순간의 값을 읽는다.
 */
export async function confirmRemoteAgentStart(alias: string): Promise<boolean> {
  const host = lookupHost(alias);
  // 설정에 없는 호스트(빠른 접속)는 Rust 가 스위치를 늘 끈다
  if (!host || hostMeta(host).agent != null) return true;
  const answer = await askRemoteAgent(alias);
  if (answer === "cancel") return false;
  const on = answer === "on";
  try {
    // 못 읽었으면 쓰지 않는다(빈 블록을 되쓰면 다른 칸이 지워진다)
    const own = await readHostMeta(alias);
    await setHostMeta(alias, { ...metaToPatch(own), agent: on });
    // 목록이 다시 읽히기 전에 다음 시작이 또 묻지 않게
    setHostCache(hostCache().map((h) => (h.name === alias ? { ...h, meta: { ...hostMeta(h), agent: on } } : h)));
    refreshHosts();
  } catch (e) {
    showNotice(t("app.remoteAgentAsk.failed", { alias, reason: stripReason(e instanceof Error ? e.message : String(e)) }));
  }
  return true;
}

/** 물어야 하는 원격 AI 타일이면 그 호스트 별칭. 동기라 분할처럼 묻지 않는 흔한 경우를 미루지 않는다 */
export function remoteAgentAskAlias(p: PaneSpec): string | null {
  if (p.kind !== "ssh" || p.adhoc || !p.alias || aiIconName(p.autorun ?? "") === null) return null;
  const host = lookupHost(p.alias);
  return host && hostMeta(host).agent == null ? p.alias : null;
}

/** 템플릿처럼 한 번에 여러 타일을 세우는 길 — 호스트마다 차례로 묻고 하나라도 취소면 `false`(아무것도 세우지 않는다) */
export async function confirmRemoteAgentPanes(panes: readonly PaneSpec[]): Promise<boolean> {
  const aliases = new Set<string>();
  for (const p of panes) {
    const alias = remoteAgentAskAlias(p);
    if (alias) aliases.add(alias);
  }
  for (const alias of aliases) if (!(await confirmRemoteAgentStart(alias))) return false;
  return true;
}
