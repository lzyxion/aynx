/** 폰 알림 화면의 순수 판정 — 숫자 칸 글자 읽기 · 바꾸는 즉시 저장의 줄 세우기 */

/** 빈 칸 · 숫자 아닌 글자는 `null` — 치는 중인 칸을 기본값으로 덮지 않는다(범위는 setter 가 자른다) */
export function parseCount(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d{1,6}$/.test(s)) return null;
  return Number(s);
}

export interface SaveQueue {
  request(): void;
  /** 보내는 중 · 다시 보낼 것이 남았는가 */
  busy(): boolean;
}

/**
 * 한 번에 하나만 보낸다 — 보내는 사이에 또 바뀌면 끝난 뒤 한 번 더(저장은 부를 때의 값 전체를 떠 보낸다).
 * 실패하면 남은 요청을 버린다 — `onFail` 이 화면을 저장된 값으로 되돌리므로 다시 보낼 것이 없다.
 */
export function createSaveQueue(save: () => Promise<void>, onFail: (e: unknown) => void): SaveQueue {
  let running = false;
  let again = false;
  async function run(): Promise<void> {
    running = true;
    try {
      do {
        again = false;
        try {
          await save();
        } catch (e) {
          again = false;
          onFail(e);
        }
      } while (again);
    } finally {
      running = false;
    }
  }
  return {
    request() {
      if (running) again = true;
      else void run();
    },
    busy: () => running,
  };
}
