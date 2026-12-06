// 가림막을 그리기 전 순서 — 페이지(자식 창)는 앱 HTML 위에 그려지므로, 가림막은 이 창의 페이지를 메인 웹뷰 **뒤로** 보낸 뒤에 그린다.
// 뒤로(z) + 구멍 닫기 → 두 프레임 → 그리기 → 숨김(`veilCover` — 그린 뒤에 숨긴다. 숨김 자체도 페이지마다 가라앉힌 뒤 두 프레임 + 지연 뒤다
// — `sink-order.ts`. 숨기기 전에도 페이지 자리는 페이지 아니면 가림막이다).
// 경고: UI 스레드가 밀리면 뒤로 보내는 명령도 밀린다 — 한도에서 닫기를 걸고 그리지만, 그 명령이 돌 때까지 페이지가 잠깐 위에 남을 수 있다.

/**
 * 가림막이 늦어도 되는 한도 — 넘겼을 때 페이지가 아직 앞일 수 있으면(뒤로가 안 끝남 · 실패) 보이는 페이지를 닫고 그린다.
 * 뒤로는 끝났고 프레임만 멈췄으면 닫지 않고 그린다 — 닫으면 그 자리로도 바탕 화면이 비칠 수 있다.
 */
export const COVER_DRAW_MAX_MS = 300;
/** 한도에서 판정하기 전 유예 — JS 스레드가 막혔다 풀리면 한도 시계가 이미 와 있던 앞뒤 명령의 답보다 먼저 돈다(창은 이미 뒤인데 닫는다) */
export const COVER_GRACE_MS = 50;

export interface CoverIo {
  /** 이 창에 숨기지 않은 페이지가 있다 */
  shown(): boolean;
  /** 페이지가 앞에 있거나 곧 앞으로 올 수 있다 */
  front(): boolean;
  /** 페이지를 뒤로 보낸다 — 앞뒤 명령이 끝나면 풀린다 */
  back(): Promise<void>;
  /** 앱 바탕의 구멍을 모두 닫는다(`true`) · 되돌린다(`false`) — 동기 */
  seal(on: boolean): void;
  frame(): Promise<void>;
  /** 보이는 페이지만 닫는다 — 기다리지 않는다 */
  closeShown(): void;
  /** 돌려주는 함수 = 취소 */
  timer(fn: () => void, ms: number): () => void;
}

/**
 * `none` = 보이는 페이지가 없었다 · `behind` = 이미 뒤였다 · `back` = 뒤로 보낸 뒤 · `late` = 뒤였지만 프레임이 한도까지 오지 않았다 ·
 * `closed` = 한도에 아직 앞일 수 있어 닫은 뒤
 */
export type CoverPath = "none" | "behind" | "back" | "late" | "closed";

export class CoverOrder {
  private gen = 0;
  private cancel: (() => void) | null = null;

  constructor(
    private readonly io: CoverIo,
    private readonly maxMs = COVER_DRAW_MAX_MS,
    private readonly graceMs = COVER_GRACE_MS,
  ) {}

  /** 덮개를 세운다 — 그려도 될 때 `draw` 를 한 번 부른다(그 전에 `lower` · 다시 `raise` 하면 부르지 않는다) */
  raise(draw: (path: CoverPath) => void): void {
    const gen = ++this.gen;
    this.stopTimer();
    this.io.seal(true);
    if (!this.io.shown()) {
      draw("none");
      return;
    }
    let done = false;
    const finish = (path: CoverPath) => {
      if (done || gen !== this.gen) return;
      done = true;
      this.stopTimer();
      if (path === "closed") this.io.closeShown();
      draw(path);
    };
    const back = this.io.front() ? this.io.back() : null;
    this.cancel = this.io.timer(() => {
      if (!this.io.front()) {
        finish("late");
        return;
      }
      this.cancel = this.io.timer(() => finish(this.io.front() ? "closed" : "late"), this.graceMs);
    }, this.maxMs);
    const steps = async () => {
      await this.io.frame();
      await this.io.frame();
      if (back !== null && gen === this.gen) await back;
    };
    steps().then(
      () => finish(back !== null ? "back" : "behind"),
      () => finish("closed"),
    );
  }

  /** 걷는다 — 진행 중인 순서를 버리고 구멍을 되돌린다(페이지를 다시 보이는 일은 보이기 쪽이 한다) */
  lower(): void {
    this.gen++;
    this.stopTimer();
    this.io.seal(false);
  }

  private stopTimer(): void {
    this.cancel?.();
    this.cancel = null;
  }
}

/** 가림막이 페이지에 거는 까닭 — 열리면 뒤로, 그린 뒤에야 숨긴다(숨김이 그리기를 막지 않는다 · 실제 숨김은 가라앉힌 뒤 두 프레임 + 지연 — `sink-order.ts`) */
export function veilCover(open: boolean, drawn: boolean): { back: boolean; hide: boolean } {
  return { back: open, hide: open && drawn };
}

/** 닫힌 페이지를 다시 열 주소 — 타일 명세가 먼저, 없으면 페이지가 마지막으로 알린 주소 */
export function reopenAddress(spec: string | undefined, last: string): string {
  return spec !== undefined && spec !== "" ? spec : last;
}
