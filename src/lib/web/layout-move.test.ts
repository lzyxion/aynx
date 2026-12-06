import { describe, expect, it } from "vitest";
import { heldInMove, LayoutClock, movesBox, MovePause, type AnimFacts, type Pausable } from "./layout-move";

const facts = (over: Partial<AnimFacts>): AnimFacts => ({ kind: "transition", property: "left", box: true, divider: false, ...over });

describe("movesBox · heldInMove", () => {
  it("a tile box moves only by its position and size transitions", () => {
    for (const property of ["left", "top", "width", "height"]) expect(movesBox(facts({ property }))).toBe(true);
    expect(movesBox(facts({ property: "border-color" }))).toBe(false);
    expect(movesBox(facts({ kind: "script", property: null }))).toBe(false);
  });

  it("holds box and divider moves and entering tiles, nothing else", () => {
    expect(heldInMove(facts({}))).toBe(true);
    expect(heldInMove(facts({ box: false, divider: true, property: "top" }))).toBe(true);
    expect(heldInMove(facts({ box: false, property: "width" }))).toBe(false);
    expect(heldInMove(facts({ property: "box-shadow" }))).toBe(false);
    expect(heldInMove(facts({ kind: "script", property: null }))).toBe(true);
    // 닫히는 타일의 유령은 유령 층 안이다
    expect(heldInMove(facts({ kind: "script", property: null, box: false }))).toBe(false);
    expect(heldInMove(facts({ kind: "css-animation", property: null }))).toBe(false);
  });
});

describe("LayoutClock", () => {
  /** 시계는 손으로 당긴다 */
  function rig() {
    let now = 0;
    const timers: { at: number; fn: () => void; live: boolean }[] = [];
    let offs = 0;
    const clock = new LayoutClock(
      (fn, ms) => {
        const t = { at: now + ms, fn, live: true };
        timers.push(t);
        return () => {
          t.live = false;
        };
      },
      () => offs++,
    );
    const advance = async (ms: number) => {
      await Promise.resolve();
      now += ms;
      for (const t of timers) {
        if (t.live && t.at <= now) {
          t.live = false;
          t.fn();
        }
      }
    };
    const flush = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    return { clock, advance, flush, offs: () => offs };
  }

  const held = () => {
    let release!: () => void;
    const p = new Promise<void>((r) => (release = r));
    return { p, release };
  };

  it("turns off after its time", async () => {
    const r = rig();
    r.clock.begin(260);
    await r.advance(259);
    expect(r.offs()).toBe(0);
    await r.advance(1);
    expect(r.offs()).toBe(1);
  });

  it("does not count while held and counts from the release", async () => {
    const r = rig();
    const h = held();
    const turn = r.clock.begin(260);
    r.clock.hold(turn, 260, h.p);
    await r.advance(1000);
    expect(r.offs()).toBe(0);
    h.release();
    await r.flush();
    await r.advance(259);
    expect(r.offs()).toBe(0);
    await r.advance(1);
    expect(r.offs()).toBe(1);
  });

  it("an older hold released late leaves the newer turn's time alone", async () => {
    const r = rig();
    const h = held();
    const first = r.clock.begin(260);
    r.clock.hold(first, 260, h.p);
    r.clock.begin(260);
    await r.advance(100);
    h.release();
    await r.flush();
    await r.advance(160);
    expect(r.offs()).toBe(1);
  });

  it("a hold for a past turn is ignored, and cancel stops re-arming", async () => {
    const r = rig();
    const first = r.clock.begin(260);
    r.clock.begin(260);
    r.clock.hold(first, 260, new Promise<void>(() => {}));
    await r.advance(260);
    expect(r.offs()).toBe(1);
    const h = held();
    const turn = r.clock.begin(260);
    r.clock.hold(turn, 260, h.p);
    r.clock.cancel();
    h.release();
    await r.flush();
    await r.advance(1000);
    expect(r.offs()).toBe(1);
  });
});

describe("MovePause", () => {
  function anim(state: string) {
    const log: string[] = [];
    const a: Pausable & { playState: string; log: string[] } = {
      playState: state,
      log,
      pause() {
        log.push("pause");
        a.playState = "paused";
      },
      play() {
        log.push("play");
        a.playState = "running";
      },
    };
    return a;
  }

  it("pauses running animations and plays them again on release", () => {
    const pause = new MovePause();
    const a = anim("running");
    const done = anim("finished");
    pause.hold([a, done]);
    expect(pause.size).toBe(1);
    expect(a.playState).toBe("paused");
    expect(pause.release()).toEqual([a]);
    expect(a.log).toEqual(["pause", "play"]);
    expect(done.log).toEqual([]);
    expect(pause.size).toBe(0);
  });

  it("does not replay what was cancelled meanwhile", () => {
    const pause = new MovePause();
    const a = anim("running");
    pause.hold([a]);
    a.playState = "idle";
    expect(pause.release()).toEqual([]);
    expect(a.log).toEqual(["pause"]);
    expect(pause.release()).toEqual([]);
    expect(a.log).toEqual(["pause"]);
  });
});
