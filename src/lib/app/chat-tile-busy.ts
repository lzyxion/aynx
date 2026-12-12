// 채팅 잎이 보낸 말을 처리하는 중(띄우는 중 · 턴이 서기 전 포함)이거나 권한을 기다리는가 — 닫기 물음(`app/working-tiles`)의 재료.
// 잎 모듈이다 — store 값을 부르면 tabs → store → agent-sessions → tabs 순환이 된다.

const busy = new Set<string>();
/** 원격 채팅 타일의 도는 턴 · 권한 대기 — 닫아도 원격에서 이어 간다(세션 서버가 남긴다) */
const kept = new Set<string>();

export function setChatTileBusy(paneId: string, on: boolean, keeps = false): void {
  if (on) busy.add(paneId);
  else busy.delete(paneId);
  if (on && keeps) kept.add(paneId);
  else kept.delete(paneId);
}

export function chatTileBusy(paneId: string): boolean {
  return busy.has(paneId);
}

export function chatTileKeeps(paneId: string): boolean {
  return kept.has(paneId);
}
