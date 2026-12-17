import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Channel, invoke } from "$lib/ipc";
import { stageAgentFiles, stageFsPaths, stageLocalPaths } from "$lib/agent-attachments";
import { attachProducerFiles, attachProducerFsDrag, observeProducerComposer } from "$lib/app/producer-attach";
import { composerAttachmentsOf } from "$lib/pane/composer-attachments.svelte.js";
import type { ProducerEvent, ProducerSnapshot } from "./producer-api";

// 실제 상태 모듈/API를 부른다. 반응성 렌더링 대신 구독 수명과 사건 접기를 검사한다.
vi.hoisted(() => { vi.stubGlobal("$state", <T>(value: T) => value); });
vi.mock("$lib/i18n/i18n.svelte.js", () => ({ t: (key: string) => key }));
vi.mock("$lib/app/notice", () => ({ showNotice: vi.fn() }));
vi.mock("$lib/fs-backend", () => ({ LOCAL_KEY: "local" }));
vi.mock("$lib/agent-attachments", () => ({ stageAgentFiles: vi.fn(), stageFsPaths: vi.fn(), stageLocalPaths: vi.fn() }));
import { joinProducer, leaveProducer, observeProducer, producerLiveOf, sendProducer, setProducerConvHook, type ProducerTarget } from "$lib/app/producer-chat.svelte.js";

const target: ProducerTarget = { chat: "pc-resub", cli: "claude", model: "opus", effort: "high", studio: "C:/repo", conv: null };
const snapshot = (seq = 0): ProducerSnapshot => ({
  ...target, repo: target.studio, epoch: 3, seq, status: "running", life: "live", ended: null, conversationId: "conv-1", forkFrom: null,
  readOnly: false, queue: { items: [], held: false }, liveTurn: [], pending: [], album: null, wake: null,
});
type Subscription = { subGen: number; snapshot: ProducerSnapshot };
type Sub = { channel: Channel<unknown>; gen: number };
let subs: Sub[] = [];
let current: Sub | null = null;
let seq = 0;

function server(delay?: (sub: Sub) => Promise<Subscription>) {
  subs = []; current = null; seq = 0;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { channel: Channel<unknown>; subGen: number };
    if (cmd === "producer_chat_subscribe") {
      const sub = { channel: a.channel, gen: subs.length + 1 };
      subs.push(sub); current = sub;
      return delay ? delay(sub) : { subGen: sub.gen, snapshot: snapshot(seq) };
    }
    if (cmd === "producer_chat_unsubscribe") {
      if (current?.gen !== a.subGen) return false;
      current = null; return true;
    }
    if (cmd === "producer_chat_attach") return snapshot(seq);
    throw new Error(`unexpected invoke: ${cmd}`);
  });
}
function emit(sub: Sub, ev: ProducerEvent["ev"], n = ++seq) {
  sub.channel.onmessage({ chat: target.chat, epoch: 3, seq: n, ev });
}
afterEach(() => { leaveProducer(target.chat); vi.mocked(invoke).mockReset(); });
afterAll(() => vi.unstubAllGlobals());

describe("조정자 첨부", () => {
  it("준비 도중 읽기 전용이 되거나 채팅이 닫히면 칩을 걷는다", async () => {
    server();
    await joinProducer(target);
    const live = producerLiveOf(target.chat)!;
    for (const close of [() => { live.readOnly = true; }, () => { live.ended = "closed"; }, () => leaveProducer(target.chat)]) {
      live.readOnly = false;
      live.ended = null;
      vi.mocked(stageAgentFiles).mockResolvedValueOnce(["C:/attachments/a.txt"]);
      const pending = attachProducerFiles(target.chat, [new File(["a"], "a.txt")]);
      expect(composerAttachmentsOf(target.chat)).toHaveLength(1);
      close();
      expect(await pending).toBe(false);
      expect(composerAttachmentsOf(target.chat)).toHaveLength(0);
    }
  });

  it("로컬 · SSH 파일을 같은 채팅에 준비하고 마지막 잎을 닫을 때만 비운다", async () => {
    server();
    await joinProducer(target);
    const first = observeProducerComposer(target);
    const last = observeProducerComposer(target);
    vi.mocked(stageLocalPaths).mockResolvedValueOnce(["C:/attachments/a.png"]);
    vi.mocked(stageFsPaths).mockResolvedValueOnce(["C:/attachments/b.txt"]);
    attachProducerFsDrag(target.chat, { backendKey: "local", paths: ["C:/a.png"] });
    attachProducerFsDrag(target.chat, { backendKey: "ssh:7", paths: ["/home/b.txt"] });
    await Promise.resolve();
    expect(stageFsPaths).toHaveBeenCalledWith("download", 7, ["/home/b.txt"], expect.any(Function));
    first();
    expect(composerAttachmentsOf(target.chat).map(a => a.path)).toEqual(["C:/attachments/a.png", "C:/attachments/b.txt"]);
    last();
    expect(composerAttachmentsOf(target.chat)).toHaveLength(0);
  });

  it("첨부만 보내고 대기열에서 수락되면 파일 이름이 말풍선에 남는다", async () => {
    server();
    await joinProducer(target);
    vi.mocked(invoke).mockResolvedValueOnce({ state: "queued", epoch: 3 });
    const id = await sendProducer(target, "", ["C:/attachments/a.png"], ["C:/attachments/b.txt"]);
    expect(id).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith("producer_chat_send", expect.objectContaining({
      clientId: id, text: "", images: ["C:/attachments/a.png"], files: ["C:/attachments/b.txt"],
    }));
    emit(subs[0], { t: "userAccepted", clientId: id, text: "", files: ["a.png", "b.txt"] });
    expect(producerLiveOf(target.chat)?.state.entries).toEqual([
      expect.objectContaining({ kind: "user", text: "", accepted: true, files: ["a.png", "b.txt"] }),
    ]);
  });

  it("빈 글과 읽기 전용은 보내지 않고 서버 거절도 입력 칸에 실패로 돌려준다", async () => {
    server();
    await joinProducer(target);
    const live = producerLiveOf(target.chat)!;
    expect(await sendProducer(target, " ")).toBeNull();
    live.readOnly = true;
    expect(await sendProducer(target, "", ["a.png"])).toBeNull();
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "producer_chat_send")).toBe(false);
    live.readOnly = false;
    vi.mocked(invoke).mockRejectedValueOnce(new Error("[server-outdated]"));
    expect(await sendProducer(target, "확인", [], ["b.txt"])).toBeNull();
    expect(live.error).toBe("orch.producer.err.attachOutdated");
    expect(live.sending).toBe(false);
  });

  it("다시 붙을 때 liveTurn의 첨부를 복원한다", async () => {
    server(async sub => ({ subGen: sub.gen, snapshot: { ...snapshot(), liveTurn: [
      { t: "userAccepted", clientId: "c1", text: "", files: ["img.png"] },
    ] } }));
    await joinProducer(target);
    expect(producerLiveOf(target.chat)?.state.entries[0]).toMatchObject({ kind: "user", accepted: true, files: ["img.png"] });
  });
});

describe("조정자 재부착 — 새 Channel과 subGen", () => {
  it("떠나도 close/open 없이 같은 채팅을 다시 구독하고 도구·권한·깨움·턴 끝·exited를 받는다", async () => {
    server();
    const release = observeProducer(target);
    await joinProducer(target);
    emit(subs[0], { t: "textDelta", item: "before", text: "이전 창" });
    release();
    const releaseAgain = observeProducer({ ...target, conv: "conv-1" });
    await joinProducer(target);
    expect(subs[1].channel).not.toBe(subs[0].channel);
    expect(producerLiveOf(target.chat)?.subGen).toBe(2);
    expect(current).toBe(subs[1]);
    emit(subs[1], { t: "toolStarted", item: "tool", name: "Read", summary: "", input: {} });
    emit(subs[1], { t: "permission", requestId: "r1", kind: "tool", title: "Read", detail: "outside", toolName: "Read" });
    expect(producerLiveOf(target.chat)?.state.entries.some(e => e.kind === "tool")).toBe(true);
    expect(producerLiveOf(target.chat)?.state.entries.some(e => e.kind === "permission")).toBe(true);
    emit(subs[1], { t: "woken", wake: { wakeId: "w1", runId: "run-1", gen: 1, fromSeq: 1, toSeq: 2, items: [], more: 0, resync: false, retry: false } }, seq);
    expect(producerLiveOf(target.chat)?.wakes.w1?.wakeId).toBe("w1");
    emit(subs[1], { t: "turnEnded", turn: "t1", outcome: "ok", message: null });
    expect(producerLiveOf(target.chat)?.state.status).toBe("ready");
    emit(subs[1], { t: "exited", code: 1, reason: "crashed", why: "crashed" });
    expect(producerLiveOf(target.chat)?.ended).toBe("crashed");
    releaseAgain();
    expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "producer_chat_open" || c === "producer_chat_close")).toBe(false);
  });

  it("새 구독과 seq가 같아도 옛 Channel의 늦은 사건은 새 사본에 섞이지 않는다", async () => {
    server();
    await joinProducer(target);
    const old = subs[0];
    leaveProducer(target.chat);
    await joinProducer(target);
    emit(old, { t: "textDelta", item: "stale", text: "옛 통로" }, 1);
    emit(old, { t: "woken", wake: { wakeId: "stale", runId: "run-1", gen: 1, fromSeq: 1, toSeq: 2, items: [], more: 0, resync: false, retry: false } }, 0);
    expect(producerLiveOf(target.chat)?.seq).toBe(0);
    expect(producerLiveOf(target.chat)?.wakes).toEqual({});
    emit(subs[1], { t: "textDelta", item: "fresh", text: "새 통로" }, 1);
    expect(producerLiveOf(target.chat)?.state.entries).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "text", text: "새 통로" })]));
  });

  it("이전 subscribe의 늦은 응답은 그 subGen만 풀며 새 구독 대기 중 사건을 보존한다", async () => {
    const replies: ((r: Subscription) => void)[] = [];
    server(() => new Promise(resolve => replies.push(resolve)));
    const first = joinProducer(target);
    leaveProducer(target.chat);
    const second = joinProducer(target);
    emit(subs[0], { t: "textDelta", item: "stale", text: "버림" }, 1);
    emit(subs[1], { t: "textDelta", item: "fresh", text: "보존" }, 1);
    replies[0]({ subGen: 1, snapshot: snapshot() }); await first;
    expect(current).toBe(subs[1]);
    replies[1]({ subGen: 2, snapshot: snapshot() }); await second;
    expect(producerLiveOf(target.chat)?.subGen).toBe(2);
    expect(producerLiveOf(target.chat)?.state.entries).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "text", text: "보존" })]));
    expect(producerLiveOf(target.chat)?.state.entries).not.toEqual(expect.arrayContaining([expect.objectContaining({ text: "버림" })]));
  });
});

describe("돌아갈 대화 — 첫 턴 뒤에 붙은 화면", () => {
  it("턴 시작을 못 본 화면도 스냅숏의 turnConversation 으로 대화를 적고, 턴이 서기 전의 대화 id 는 적지 않는다", async () => {
    const seen: [string, string][] = [];
    setProducerConvHook((chat, conv) => seen.push([chat, conv]));
    try {
      server();
      vi.mocked(invoke).mockImplementationOnce(async (_cmd, args) => {
        subs.push({ channel: (args as { channel: Channel<unknown> }).channel, gen: 1 });
        return { subGen: 1, snapshot: { ...snapshot(), status: "ready", conversationId: "fork-src", turnConversation: null } };
      });
      await joinProducer(target);
      expect(seen).toEqual([]);
      leaveProducer(target.chat);
      vi.mocked(invoke).mockImplementationOnce(async (_cmd, args) => {
        subs.push({ channel: (args as { channel: Channel<unknown> }).channel, gen: 2 });
        return { subGen: 2, snapshot: { ...snapshot(), status: "ready", turnConversation: "conv-agy" } };
      });
      await joinProducer(target);
      expect(seen).toEqual([[target.chat, "conv-agy"]]);
    } finally {
      setProducerConvHook(null);
    }
  });
});
