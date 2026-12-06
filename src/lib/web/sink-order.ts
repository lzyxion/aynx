// 페이지 하나를 숨기거나 닫는 순서 — 구멍 닫기 + 가라앉히기(앱 페이지 뒤로) → 두 프레임 + 지연 → 숨김(닫기).
// 경고: 숨김이 화면 출력보다 앞서면 화면에 남은 옛 프레임의 열린 구멍으로 바탕 화면이 비친다. 가라앉은 페이지는 그 구멍으로 보일 뿐이다.
//   rAF 가 돌았다고 그 프레임이 화면에 나간 것이 아니다 — 부하 중에는 옛 프레임이 ~400ms 남았다. 그래서 프레임 뒤에 지연을 더 둔다.

/** 가라앉힌 뒤 숨기기 · 닫기까지 더 기다리는 시간 — 그동안 페이지는 뒤에 있어 늦어도 보이지 않는다 */
export const SINK_SETTLE_MS = 500;

export interface SinkIo {
  /** 이 페이지의 구멍을 닫는다 — 동기 */
  closeHole(): void;
  /** 이 페이지 하나를 앱 페이지 뒤로 — 실패해도 숨김은 간다 */
  sink(): Promise<unknown>;
  frame(): Promise<void>;
  wait(ms: number): Promise<void>;
  /** 숨긴다 · 닫는다 */
  hide(): Promise<unknown>;
  /** 기다리는 동안 다시 보여야 하는가 — 그러면 숨기지 않는다(보이기 쪽이 다시 올린다) */
  keep(): boolean;
  /**
   * 다음 깨움을 기다리는 약속 — 부를 때마다 새로. 깨면 `keep` 을 보고, 아니면 다음 깨움을 다시 기다린다.
   * 경고: 깨움은 한 번으로 끝나지 않는다. 탭 슬라이드로 돌아올 때 `keep` 이 잠깐 참이었다가 거짓이 되고 슬라이드가 끝나야 참이 된다 —
   * 한 번만 들으면 그 뒤로는 지연을 다 기다린다(빠른 되돌림에 사진이 ~660ms 남았다).
   */
  wake?: () => Promise<void>;
}

/** 숨겼으면 `true` · 다시 보여야 해서 그만뒀으면 `false` */
export async function sinkThenHide(io: SinkIo): Promise<boolean> {
  io.closeHole();
  await io.sink().catch(() => {});
  let settledDone = false;
  const settled = (async () => {
    await io.frame();
    await io.frame();
    await io.wait(SINK_SETTLE_MS);
    settledDone = true;
  })();
  if (io.wake) {
    while (!settledDone) {
      if (io.keep()) return false;
      await Promise.race([settled, io.wake()]);
    }
  }
  await settled;
  if (io.keep()) return false;
  await io.hide();
  return true;
}
