import { homeDir } from "@tauri-apps/api/path";

// 이 PC(메인 PC)의 홈 폴더 — 처음 읽을 때 한 번 묻는다. 원격 창도 `path|*` 가 관문을 지나 메인 PC 의 값을 받는다.

let home = $state<string | null>(null);
let asked = false;

/** 아직 모르면 `null` — 답이 오면 읽은 쪽이 다시 그린다 */
export function localHomeDir(): string | null {
  if (!asked) {
    asked = true;
    void homeDir()
      .then((h) => {
        home = h?.trim() || null;
      })
      .catch(() => {});
  }
  return home;
}
