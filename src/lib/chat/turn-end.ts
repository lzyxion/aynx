/** 완료 확인 공유(`app/agent-seen`)의 재료 — 마지막 턴 끝의 프로세스 세대 · 번호(채팅 타일 · 사이드 채팅) */
export interface TurnEnd {
  epoch: number;
  seq: number;
}

/**
 * 스냅숏으로 붙을 때의 턴 끝 — 턴이 끝난 뒤에 붙은 창(폰 · 새로 고친 원격 창)도 "본 것" 을 알리게 스냅숏 번호로 세운다.
 * 스냅숏에는 "이 세대에 끝난 턴" 표지가 없어 돌지 않는 띄운 프로세스면 세운다 — 받는 창은 자기 턴 끝 번호 이하만 거두니 헛 확인은 아무것도 걷지 않는다.
 * 사건으로 받은 끝이 같은 세대 · 같은 `tag` 에 있고 그 뒤 새 끝이 없으면(`newEnd` 거짓) 그대로 둔다 — 번호를 올리면 다른 창이 진짜 턴 끝 번호로 보낸 확인이 이 창에서 떨어진다.
 * `tag` = 끝에 함께 싣는 칸(채팅 타일은 잎 id) — `null` 이면 걷는다.
 */
export function adoptedTurnEnd<X extends Record<string, unknown>>(
  prev: (TurnEnd & X) | null,
  snap: { epoch: number; seq: number; status: string },
  tag: X | null,
  newEnd: boolean,
): (TurnEnd & X) | null {
  if (snap.status === "running" || snap.epoch <= 0 || !tag) return null;
  if (prev && prev.epoch === snap.epoch && !newEnd && Object.keys(tag).every((k) => prev[k] === tag[k])) return prev;
  return { ...tag, epoch: snap.epoch, seq: snap.seq };
}
