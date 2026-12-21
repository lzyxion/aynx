// 원격 기기와 브라우저 화면 공유(Rust `remote/browser_view.rs` 의 공유 비트) — 설정 › 브라우저가 바꾸고 설정 › 원격 접속은 요약만 읽는다.
// 메인 PC 전용 명령으로 곧바로 저장한다(설정 [저장] 밖). 저장 전에 시작한 조회가 새 값을 되돌리지 않게 번호를 센다.

import { invoke, isRemote } from "$lib/ipc";

/** 하위 두 비트 = 꺼짐 / 보기 / 조작 · 8 = WebRTC */
let mode = $state(0);
let busy = $state(false);
let failed = $state(false);
/** 저장에 실패한 값 — [다시 시도] 가 이 값을 다시 보낸다 */
let retry = $state<number | null>(null);
let revision = 0;

export const browserSharing = {
  get mode(): number {
    return mode;
  },
  get busy(): boolean {
    return busy;
  },
  get failed(): boolean {
    return failed;
  },
  get retry(): number | null {
    return retry;
  },
};

export async function changeBrowserSharing(next: number): Promise<void> {
  revision++;
  busy = true;
  try {
    await invoke("remote_browser_share", { mode: next });
    mode = next;
    failed = false;
    retry = null;
  } catch {
    retry = next;
    mode = await invoke<number>("remote_browser_mode").catch(() => 0);
  } finally {
    busy = false;
  }
}

/** 보이는 동안 3초마다 다시 읽는다 — 돌려준 함수가 멈춘다. 원격 창은 읽지 않는다(메인 PC 의 설정이다). */
export function watchBrowserSharing(): () => void {
  if (isRemote) return () => {};
  let alive = true;
  const refresh = (): void => {
    const at = revision;
    void invoke<number>("remote_browser_mode")
      .then((m) => {
        if (!alive || busy || at !== revision) return;
        mode = m;
        failed = false;
      })
      .catch(() => {
        if (alive && !busy && at === revision) failed = true;
      });
  };
  refresh();
  const timer = setInterval(refresh, 3000);
  return () => {
    alive = false;
    clearInterval(timer);
  };
}
