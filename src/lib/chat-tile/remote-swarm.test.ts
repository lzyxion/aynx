import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { albumFromChatTile, continueAsChat, startMirroredAlbum } from "$lib/app/album-tile.svelte.js";
import type { PaneSpec } from "$lib/session";
import { setLocale, t } from "$lib/i18n/i18n.svelte.js";

const h = vi.hoisted(() => {
  vi.stubGlobal("$state", Object.assign((v: unknown) => v, { raw: (v: unknown) => v }));
  return {
    remote: true, locked: false,
    pane: {} as PaneSpec, resume: vi.fn(), openTab: vi.fn(),
    send: vi.fn(), invoke: vi.fn(), replace: vi.fn((_tab: string, _pane: string, _leaf: PaneSpec) => true),
    beside: vi.fn(), seed: vi.fn(), closed: vi.fn(), fill: vi.fn(), notice: vi.fn(), aim: vi.fn(), focus: vi.fn(),
  };
});
vi.mock("$lib/ipc", () => ({ get isRemote() { return h.remote; }, invoke: h.invoke }));
vi.mock("$lib/app/veil.svelte.js", () => ({ veilVisible: () => h.locked }));
vi.mock("$lib/app/notice", () => ({ showNotice: h.notice }));
vi.mock("$lib/app/chat-tile-live.svelte.js", () => ({ chatTileClosedByServer: h.closed }));
vi.mock("$lib/app/producer-chat.svelte.js", () => ({ rememberAlbumFirst: vi.fn(), fillProducer: h.fill }));
vi.mock("$lib/app/workspaces.svelte.js", () => ({ currentWorkspaceId: () => "visible" }));
vi.mock("$lib/app/tabs.svelte.js", () => ({
  residentWindowTabs: () => [{ root: h.pane }], findPaneAnywhere: () => h.pane, tabOfPane: () => ({ id: "tab", workspaceId: "hidden" }),
  activeTab: () => ({ id: "visible-tab" }), aimLayoutPane: h.aim,
  replaceTile: h.replace, openPaneBeside: h.beside, focusTile: h.focus, openInNewTab: h.openTab,
}));
vi.mock("$lib/app/tile-switch.svelte.js", () => ({}));
vi.mock("$lib/app/agent-sessions.svelte.js", () => ({ resumeProducerChat: h.resume }));
vi.mock("$lib/app/agent-status.svelte.js", () => ({}));
vi.mock("$lib/app/orch-pulse.svelte.js", () => ({ runSummaryOf: () => null }));
vi.mock("$lib/app/producer-record", () => ({}));
vi.mock("$lib/orchestration/api", () => ({ artistList: async () => [], artistsSeed: h.seed }));
vi.mock("$lib/orchestration/producer-api", () => ({ producerTileAlbum: h.send }));
vi.mock("$lib/orchestration/config", () => ({ producerCliOf: (cli: string) => cli }));
vi.mock("$lib/orchestration/orch-tab", () => ({ backPick: () => ({}) }));
vi.mock("$lib/orchestration/producer-history", () => ({ CHAIN_MAX: 8, chainConvs: () => [] }));
vi.mock("$lib/session", () => ({
  listPanes: (root: unknown) => [root],
  newChatTilePane: (chat: unknown) => ({ kind: "chat", id: "returned", chat }),
  newProducerPane: (producer: unknown) => ({ kind: "producer", id: "producer", tileKey: "fresh", producer }), newRunPane: (runId: string) => ({ runId }),
}));

const source = { paneId: "remote", chat: "ct", cli: "agy", model: "", effort: "" };
const result = { chat: "producer", runId: "run", repo: "repo", sent: true };
const input = { tile: "ct", clientId: "id", text: "목표", mentions: [] };
beforeEach(() => {
  vi.clearAllMocks();
  h.remote = true;
  h.locked = false;
  h.pane = { kind: "chat", id: "home", tileKey: "key", chat: { chatId: "ct", cli: "codex", model: "", effort: "" } } as PaneSpec;
  h.seed.mockResolvedValue([{ name: "구현" }]);
});

it("창 폭과 무관하게 SSH 여부로 메뉴와 멘션을 함께 정한다", () => {
  const face = readFileSync(new URL("./ChatTileFace.svelte", import.meta.url), "utf8");
  expect(face).toContain("const albumOn = $derived(!target.host);");
  expect(face).toContain("slashOpts = $derived({ album: albumOn })");
  expect(face).toContain("if (!albumOn || !albumMentionMode(el.value))");
  const send = face.slice(face.indexOf("function send(text: string)"), face.indexOf("const intent = slashIntent"));
  expect(send).toMatch(/if \(!albumOn && albumMentionMode\(text\)\)[^}]*remote-not-supported[^;]*;\s*return false;/);
});

it("원격 재확인 취소는 실패로 돌아오고 같은 글은 같은 clientId로 재시도한다", async () => {
  const text = "/swarm 목표 @구현";
  h.send.mockRejectedValueOnce("마스터 암호 확인을 취소했습니다").mockResolvedValueOnce(result);
  expect(await albumFromChatTile(source, text)).toBe("마스터 암호 확인을 취소했습니다");
  expect(await albumFromChatTile(source, text)).toBeNull();
  expect(h.seed).toHaveBeenCalled();
  expect(h.send.mock.calls[0][0]).toMatchObject({ tile: "ct", text: "목표", mentions: ["구현"] });
  expect(h.send.mock.calls[1]).toEqual(h.send.mock.calls[0]);
  expect(h.closed).not.toHaveBeenCalled();
  expect(h.replace).not.toHaveBeenCalled();
  expect(await continueAsChat("remote")).toBe("gone");
});

it("폴리필의 재확인 제한은 대기 시간까지 보이고 코드 없는 내부 오류는 감춘다", async () => {
  const limited = "잠시 뒤 다시 하세요 (13초)";
  h.send.mockRejectedValueOnce(limited);
  expect(await albumFromChatTile(source, "/swarm 목표")).toBe(limited);
  for (const error of ["internal /private/file", limited + " /private/file", "마스터 암호 확인을 취소했습니다 /private/file"]) {
    h.send.mockRejectedValueOnce(error);
    expect(await albumFromChatTile(source, "/swarm 목표")).toBe(t("orch.inTile.fail.remote"));
  }
});

it("영어 재확인 창과 폴리필의 거절도 원문을 보인다", async () => {
  h.invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
  setLocale("en");
  try {
    for (const message of ["Master password confirmation cancelled", "Try again in a moment (7s)"]) {
      h.send.mockRejectedValueOnce(message);
      expect(await albumFromChatTile(source, "/swarm goal")).toBe(message);
    }
  } finally {
    setLocale("ko");
  }
});

it("원격 창에서 미전송 목표만 조정자 입력 칸에 복구하고 권한 변경도 알린다", async () => {
  h.send.mockResolvedValueOnce({ ...result, sent: false, fullNotCarried: true, mode: "edits" });
  expect(await albumFromChatTile({ ...source, cli: "codex" }, "/swarm 목표 @구현")).toBeNull();
  expect(h.fill).toHaveBeenCalledWith(result.chat, "목표");
  expect(h.notice).toHaveBeenCalledWith(t("orch.new.notSent"));
  expect(h.notice).toHaveBeenCalledWith(t("orch.inTile.fullNotCarried", { mode: "Auto" }));
  expect(h.replace).not.toHaveBeenCalled();
  h.send.mockResolvedValueOnce(result);
  await albumFromChatTile(source, "/swarm 보낸 목표");
  expect(h.fill).toHaveBeenCalledTimes(1);
  expect(h.notice).toHaveBeenCalledTimes(2);
});

it("SSH 타일에서는 직접 보내도 워커 생성이나 시작을 호출하지 않는다", async () => {
  expect(await albumFromChatTile({ ...source, host: { alias: "ssh" } }, "/swarm 목표")).toBe(t("orch.inTile.fail.remote-not-supported"));
  expect(h.seed).not.toHaveBeenCalled();
  expect(h.send).not.toHaveBeenCalled();
});

it("메인 PC 잠금과 사라진 채팅은 서버 시작 전에 거절한다", async () => {
  h.remote = false;
  h.locked = true;
  await expect(startMirroredAlbum(input)).rejects.toThrow("mirror-locked");
  h.locked = false;
  await expect(startMirroredAlbum({ ...input, tile: "gone" })).rejects.toThrow("mirror-missing");
  h.pane.chat!.host = { alias: "ssh" };
  await expect(startMirroredAlbum(input)).rejects.toThrow("remote-not-supported");
  expect(h.invoke).not.toHaveBeenCalled();
});

it("메인 PC가 같은 자리와 진행 칸을 함께 배치한다", async () => {
  h.remote = false;
  h.invoke.mockResolvedValueOnce(result);
  await expect(startMirroredAlbum(input)).resolves.toEqual(result);
  expect(h.invoke).toHaveBeenCalledWith("producer_tile_album", { input, mirrored: true });
  expect(h.closed).toHaveBeenCalledWith("ct");
  expect(h.replace.mock.calls[0]).toMatchObject(["tab", "home", { tileKey: "key", producer: { runId: "run" } }, undefined, { sameTile: true }]);
  expect(h.beside).toHaveBeenCalledWith("tab", "producer", { runId: "run" }, "row", false);
  expect(h.aim).toHaveBeenCalledWith({ id: "tab", workspaceId: "hidden" }, "producer");
  expect(h.notice).not.toHaveBeenCalled();
  expect(h.focus).not.toHaveBeenCalled();
});

it("원격에서 시작한 스웜의 첫 말을 보내지 못하면 주 창에 포커스 이동 없이 알린다", async () => {
  h.remote = false;
  const unsent = { ...result, sent: false };
  h.invoke.mockResolvedValueOnce(unsent);
  await expect(startMirroredAlbum(input)).resolves.toEqual(unsent);
  expect(h.notice).toHaveBeenCalledTimes(1);
  expect(h.notice).toHaveBeenCalledWith(t("orch.new.notSent"));
  expect(h.fill).not.toHaveBeenCalled();
  expect(h.focus).not.toHaveBeenCalled();
});

it("조정자 종료 후 같은 자리의 새 채팅에서 다음 스웜을 연다", async () => {
  h.remote = false;
  h.invoke.mockResolvedValueOnce(result).mockResolvedValueOnce({ ...result, chat: "pc2", runId: "run2" });
  await startMirroredAlbum(input);
  const placed = (n: number) => h.replace.mock.calls[n][2];
  h.pane = placed(0);
  h.pane.producer!.conv = "conv1";
  h.resume.mockResolvedValueOnce({ ...h.pane.producer, chatId: "ct2", cwd: "repo" });
  expect(await continueAsChat(h.pane.id)).toBe("done");
  expect(h.resume).toHaveBeenCalledWith("codex", "conv1", "repo", {});
  h.pane = placed(1);
  await expect(startMirroredAlbum(input)).rejects.toThrow("mirror-missing");
  await startMirroredAlbum({ ...input, tile: "ct2", clientId: "again" });
  expect(h.invoke).toHaveBeenCalledTimes(2);
  expect(placed(2)).toMatchObject({ tileKey: "key", producer: { runId: "run2", albums: [{ runId: "run" }] } });
  expect(h.beside).toHaveBeenCalledTimes(2);
});

it("주 창이 늦은 결과를 기다릴 때 중복 요청을 막고, 바뀐 채팅을 덮지 않고 한 번만 배치한다", async () => {
  h.remote = false;
  let finish!: (value: typeof result) => void;
  h.invoke.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const first = startMirroredAlbum(input);
  await expect(startMirroredAlbum(input)).rejects.toThrow("tile-busy");
  h.pane.chat!.chatId = "other";
  finish(result);
  await first;
  expect(h.invoke).toHaveBeenCalledTimes(1);
  expect(h.replace).not.toHaveBeenCalled();
  expect(h.openTab).toHaveBeenCalledWith(expect.objectContaining({ tileKey: "fresh" }), undefined, undefined, undefined, "hidden");
  expect(h.beside).toHaveBeenCalledTimes(1);
});

it.each([
  ["[mirror-timeout]", "orch.inTile.fail.timeout"],
  ["[mirror-no-home]", "orch.inTile.fail.home"],
  ["[mirror-locked]", "orch.inTile.fail.locked"],
  ["[mirror-missing]", "app.mirror.refuse.missing"],
  ["[plan-mode]", "orch.inTile.fail.plan-mode"],
  ["[conversation-folder-missing] /private/file", "pane.chatTile.err.folderMissing"],
  ["[conversation-not-found] /private/file", "pane.chatTile.err.convNotFound"],
  ["[bad-args] /private/file", "orch.reason.invalid-argument"],
  ["[album-failed] /private/file", "orch.inTile.fail.start"],
  ["[server-outdated] /private/file", "orch.producer.err.outdated"],
] as const)("원격 창은 %s 거절을 번역하고 같은 글을 같은 요청으로 다시 보낸다", async (reason, key) => {
  h.send.mockRejectedValueOnce(new Error(reason)).mockResolvedValueOnce(result);
  expect(await albumFromChatTile(source, "/swarm 목표")).toBe(t(key));
  expect(await albumFromChatTile(source, "/swarm 목표")).toBeNull();
  expect(h.send.mock.calls[0]).toEqual(h.send.mock.calls[1]);
  expect(h.replace).not.toHaveBeenCalled();
});
