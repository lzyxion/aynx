/**
 * tmux 타일이 깨끗이 끝났을 때 — 사람이 뗐는지(`Ctrl+B d`, 세션은 서버에 산다) 세션이 끝났는지(`exit`)를 tmux 가 마지막에 찍는 줄로 가른다.
 * tmux 는 뗄 때 `[detached (from session NAME)]` 를, 세션이 끝나면 `[exited]` · `[server exited]` 를 찍는다. 못 읽으면 `null`(옛 배너 그대로).
 * xterm 타입을 들여오지 않는다 — vitest 가 가짜 버퍼로 규칙을 고정한다.
 */
import { screenTail, type TailBuffer } from "./screen-tail";

export type TmuxEnd = "exited" | "detached";

/** 뒤에서 이만큼의 빈 줄 아닌 줄만 본다 — 그보다 위의 같은 글자는 이번 끝과 상관없는 옛 출력이다 */
const LOOK_BACK = 3;

/** 줄은 위에서 아래 순서 — 가장 아래의 표지가 이긴다 */
export function tmuxEndOf(lines: readonly string[]): TmuxEnd | null {
  const tail = lines
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .slice(-LOOK_BACK);
  for (let i = tail.length - 1; i >= 0; i--) {
    const l = tail[i];
    if (l === "[exited]" || l.startsWith("[server exited")) return "exited";
    if (l.startsWith("[detached")) return "detached";
  }
  return null;
}

/** 안내 줄을 쓰기 **전에** 부른다 — 그 줄이 tmux 의 마지막 줄을 가린다. 줄바꿈된 긴 줄(긴 세션 이름)은 논리 줄로 잇는다 */
export function tmuxEndIn(buf: TailBuffer): TmuxEnd | null {
  return tmuxEndOf(screenTail(buf, LOOK_BACK * 4));
}
