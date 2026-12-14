/**
 * 폰 알림을 눌러 온 열 곳 — Android 앱이 `remote/polyfill.js` 의 `__AYNX_DEVICE__.takeOpen()` 으로 건넨다(순수 판정만 · 상태는 `app/device-open`).
 * 타일은 창마다 같은 이름으로만 가리킨다 — 스트림 id(`sessionStreamOf` · Rust `agent-signal` 의 `stream`) 또는 채팅 id(`chat.chatId`).
 * `pane.id` 는 창마다 새로 매겨져 메인 PC 의 값이 폰에서 맞지 않는다.
 */

import { findPaneByStream, listPanes, type TabSpec } from "$lib/session";

export interface DeviceOpen {
  stream: string | null;
  chat: string | null;
  /** 작업안 승인 대기 알림 — 폰의 작업안 화면을 연다 */
  plans: boolean;
}

/** polyfill 과 같은 상한 */
const ID_MAX = 128;

const id = (v: unknown): string | null => (typeof v === "string" && v !== "" && v.length <= ID_MAX ? v : null);

/** 모양이 어긋나면 `null` — 이음매 너머는 이 페이지가 고칠 수 없다 */
export function parseDeviceOpen(v: unknown): DeviceOpen | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const stream = id(o.stream);
  const chat = stream === null ? id(o.chat) : null;
  const plans = stream === null && chat === null && o.plans === true;
  return stream !== null || chat !== null || plans ? { stream, chat, plans } : null;
}

/** 이 창이 쥔 탭에서 그 타일을 찾는다. 없으면(닫혔다 · 거울이 아직 안 왔다) `null` */
export function findOpenTile(tabs: readonly TabSpec[], o: DeviceOpen): { tabId: string; paneId: string } | null {
  for (const tab of tabs) {
    const pane =
      o.stream !== null
        ? findPaneByStream(tab.root, o.stream)
        : o.chat !== null
          ? (listPanes(tab.root).find((p) => p.kind === "chat" && p.chat?.chatId === o.chat) ?? null)
          : null;
    if (pane) return { tabId: tab.id, paneId: pane.id };
  }
  return null;
}
