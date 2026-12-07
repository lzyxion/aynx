// 탭 · 타일의 브라우저 오디오/음소거 상태 요약(순수).

export interface WebAudioState {
  playing: boolean;
  muted: boolean;
}

export interface TabAudioSummary {
  playing: boolean;
  muted: boolean;
  /** 탭 오디오 단추를 눌렀을 때 보낼 목표 음소거 값 */
  targetMute: boolean;
}

/**
 * 한 탭 안 브라우저 타일들의 오디오 상태를 한 칩 상태로 모은다.
 * - 재생 중이거나 음소거된 타일이 없으면 `null`(칩을 그리지 않는다).
 * - 하나라도 소리 내어 재생 중(`playing && !muted`)이면 "소리 중" -> 누르면 끄기(`targetMute: true`).
 * - 모두 음소거되어 있으면 "음소거됨" -> 누르면 켜기(`targetMute: false`).
 */
export function summarizeTabAudio(items: readonly WebAudioState[]): TabAudioSummary | null {
  const active = items.filter((x) => x.playing || x.muted);
  if (active.length === 0) return null;
  if (active.some((x) => x.playing && !x.muted)) {
    return { playing: true, muted: false, targetMute: true };
  }
  return { playing: active.some((x) => x.playing), muted: true, targetMute: false };
}

/** 소리 내며 재생 중인 타일을 먼저, 음소거된 타일을 뒤에 둔다(각 묶음 안 순서는 유지) */
export function orderAudioItems<T extends WebAudioState>(items: readonly T[]): T[] {
  const audible: T[] = [];
  const muted: T[] = [];
  for (const item of items) {
    if (item.playing && !item.muted) audible.push(item);
    else muted.push(item);
  }
  return [...audible, ...muted];
}
