import { describe, expect, it } from "vitest";
import { orderAudioItems, summarizeTabAudio } from "./audio";

describe("summarizeTabAudio", () => {
  it("소리를 내거나 음소거된 타일이 없으면 null", () => {
    expect(summarizeTabAudio([])).toBeNull();
    expect(summarizeTabAudio([{ playing: false, muted: false }])).toBeNull();
  });

  it("하나라도 소리 나며 재생 중이면 소리 켜짐 · 다음 동작은 끄기", () => {
    expect(summarizeTabAudio([{ playing: true, muted: false }])).toEqual({
      playing: true,
      muted: false,
      targetMute: true,
    });
    expect(
      summarizeTabAudio([
        { playing: false, muted: true },
        { playing: true, muted: false },
      ]),
    ).toEqual({
      playing: true,
      muted: false,
      targetMute: true,
    });
  });

  it("모두 음소거면 다음 동작은 켜기(playing 은 실제 재생 여부)", () => {
    expect(summarizeTabAudio([{ playing: true, muted: true }])).toEqual({
      playing: true,
      muted: true,
      targetMute: false,
    });
    expect(summarizeTabAudio([{ playing: false, muted: true }])).toEqual({
      playing: false,
      muted: true,
      targetMute: false,
    });
  });

  it("orderAudioItems — 소리 내며 재생 중인 항목을 먼저, 음소거된 항목을 뒤에 두되 각 순서를 유지한다", () => {
    const items = [
      { id: "m1", playing: false, muted: true },
      { id: "p1", playing: true, muted: false },
      { id: "m2", playing: true, muted: true },
      { id: "p2", playing: true, muted: false },
    ];
    expect(orderAudioItems(items).map((x) => x.id)).toEqual(["p1", "p2", "m1", "m2"]);
  });
});
