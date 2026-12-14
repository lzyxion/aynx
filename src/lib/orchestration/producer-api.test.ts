// 프로듀서를 띄우는 사람 호출 셋은 이 창의 화면 언어를 넘긴다 — 서버가 그 언어의 단추 이름을 프로듀서 지침에 끼운다(12-14 실기 9)
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "$lib/ipc";
import { mirrorLocale } from "$lib/i18n/dict";
import { producerChatOpen, producerChatSend, producerTileAlbum } from "./producer-api";

afterEach(() => {
  vi.mocked(invoke).mockClear();
  mirrorLocale("ko");
});

const argsOf = (cmd: string) => vi.mocked(invoke).mock.calls.find(([c]) => c === cmd)?.[1] as Record<string, unknown> | undefined;

describe("프로듀서 호출의 화면 언어", () => {
  it("/album 시작 · 열기 · 보내기가 지금 화면 언어를 싣는다", async () => {
    for (const loc of ["ko", "en"] as const) {
      vi.mocked(invoke).mockClear();
      mirrorLocale(loc);
      await producerTileAlbum({ tile: "ct-1", clientId: "c1", text: "goal", mentions: [] });
      await producerChatOpen({ chat: "pc-1", cli: "claude", model: "opus", mode: { kind: "adopt", run: "run-1" } });
      await producerChatSend("pc-1", "c2", "hi");
      expect((argsOf("producer_tile_album")?.input as Record<string, unknown>).locale, loc).toBe(loc);
      expect(argsOf("producer_tile_album")?.input).toMatchObject({ tile: "ct-1", clientId: "c1", text: "goal", mentions: [] });
      expect(argsOf("producer_chat_open")?.locale, loc).toBe(loc);
      expect(argsOf("producer_chat_send")?.locale, loc).toBe(loc);
    }
  });
});
