import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { WorkerApprovalView } from "./model/types";
import type { TrackRow } from "./model/album";
import { albumDenyRules, albumModeOf, approvalButtons, approvalReason, approvalShownText, approvalsByTask, modeChecked, modeChoices, modeWord, pendingApprovals, withApprovalTone } from "./in-tile";
import { cliModeWord, codexPermWord } from "$lib/chat-tile/chat-tile-mode";
import { backPick, CODEX_AFTER_ALBUM, parseProducerSpec, saveProducerSpec } from "./orch-tab";
import { producerCliOf } from "./config";

const ask = (id: string, attemptId: string, state: WorkerApprovalView["state"] = "pending", canRemember = true, at = 1): WorkerApprovalView => ({
  id, attemptId, turn: 1, requestId: `r-${id}`, tool: "Bash", shown: "npm install zod", at, state, canRemember,
});

describe("진행 칸의 공용 보드와 승인 카드", () => {
  const source = (file: string) => readFileSync(fileURLToPath(new URL(`./player/${file}.svelte`, import.meta.url)), "utf8");

  it("공용 보드가 첫 탭이고 승인 요청은 글 목록과 입력 칸 사이에 한 장씩 둔다", () => {
    const pane = source("AlbumPane");
    expect(pane).toMatch(/let viewTab = \$state<[^>]+>\("board"\)/);
    expect(pane.indexOf('id: "board"')).toBeLessThan(pane.indexOf('id: "tracks"'));
    expect(pane).toContain("showBoard && askCount");
    expect(pane).toContain("askCards([pending[page]], true)");
    expect(pane).toContain('viewTab === "tracks"}{@render askCards(asks.stray, true)');
    const board = source("AlbumBoard");
    expect(board).toMatch(/data-album-board-list[\s\S]*approvalDock\?\.\(\)[\s\S]*data-album-board-input/);
  });

  it("드러난 카드가 없어도 승인 알림으로 보드를 열고 펼친다", () => {
    expect(source("AlbumPane")).toMatch(/ask === "approval"[\s\S]*?viewTab = "board";[\s\S]*?collapsed = false;/);
  });
});

describe("승인 카드 표시 판정", () => {
  it("대기 중인 것만 · 오래된 것부터", () => {
    const d = { workerApprovals: [ask("b", "w1", "pending", true, 5), ask("a", "w1", "pending", true, 2), ask("c", "w1", "allowed"), ask("d", "w1", "expired")] };
    expect(pendingApprovals(d).map((a) => a.id)).toEqual(["a", "b"]);
    expect(pendingApprovals(null)).toEqual([]);
  });
  it("[이 스웜 동안 허용]은 canRemember 일 때만 · 끝난 요청은 단추 없음", () => {
    expect(approvalButtons(ask("a", "w"))).toEqual(["once", "album", "deny"]);
    expect(approvalButtons(ask("a", "w", "pending", false))).toEqual(["once", "deny"]);
    expect(approvalButtons(ask("a", "w", "denied"))).toEqual([]);
  });
  it("알림으로 들어오면 카드 자체에 포커스 — 첫 단추 [한 번 허용]이 아니다(Enter 한 번이 허용이 되지 않게)", () => {
    const src = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
    const notice = src("../app/album-tile.svelte.ts");
    const body = notice.slice(notice.indexOf("export async function openApprovalNotice"));
    expect(body).toContain("card.focus({ preventScroll: true })");
    expect(body.slice(0, body.indexOf("\n}\n"))).not.toMatch(/querySelector<HTMLButtonElement>|button:not/);
    expect(approvalButtons(ask("a", "w"))[0]).toBe("once");
    const card = src("./player/WorkerApprovalCard.svelte");
    expect(card).toMatch(/<div class="ask" class:flush role="group" tabindex="-1"/);
    expect(card).toContain('shown || t("orch.inTile.ask.noTarget")');
  });
  it("작업마다 묶고 Attempt 를 모르는 요청은 따로", () => {
    const d = { workerApprovals: [ask("a", "w1"), ask("b", "w2"), ask("c", "gone")], attempts: [{ id: "w1", taskId: "t1" }, { id: "w2", taskId: "t1" }] as never };
    const r = approvalsByTask(d);
    expect([...r.byTask.entries()].map(([k, v]) => [k, v.map((x) => x.id)])).toEqual([["t1", ["a", "b"]]]);
    expect(r.stray.map((x) => x.id)).toEqual(["c"]);
  });
  it("승인 대기 작업은 '승인 필요' 표지 — 다른 사람 필요 표지는 덮지 않는다", () => {
    const row = { tone: "playing", glyph: "playing", statusKey: null, need: null, gate: null } as unknown as TrackRow;
    expect(withApprovalTone(row, true)).toMatchObject({ tone: "attention", glyph: "attention", statusKey: "orch.track.status.approval" });
    expect(withApprovalTone(row, false)).toBe(row);
    const blocked = { ...row, need: "blocked" } as TrackRow;
    expect(withApprovalTone(blocked, true)).toBe(blocked);
  });
});

describe("모드 칩 낱말 — 그 CLI 의 원어", () => {
  it("Claude 셋 · Codex 둘(edits · auto 는 같은 낱말)", () => {
    expect(modeChoices("claude").map((m) => modeWord("claude", m))).toEqual(["Manual", "Accept edits", "Auto"]);
    expect(modeChoices("codex").map((m) => modeWord("codex", m))).toEqual(["Ask for approval", "Approve for me"]);
    expect(modeWord("codex", "auto")).toBe("Approve for me");
    expect(modeChecked("codex", "auto", "edits")).toBe(true);
    expect(modeChecked("claude", "auto", "edits")).toBe(false);
  });
  it("agy 는 채팅 타일 칩과 같은 낱말 셋", () => {
    expect(modeChoices("agy").map((m) => modeWord("agy", m))).toEqual(["Manual", "Accept edits", "Auto"]);
  });
  it("조정자 칩과 돌아온 채팅 타일 칩이 같은 모드면 같은 낱말", () => {
    expect(modeWord("claude", "ask")).toBe(cliModeWord("default"));
    expect(modeWord("agy", "edits")).toBe(cliModeWord("acceptEdits"));
    expect(modeWord("codex", "ask")).toBe(codexPermWord("auto"));
  });
  it("모드 칸 없는 옛 Run 은 edits", () => {
    expect(albumModeOf({ album: null })).toBe("edits");
    expect(albumModeOf({ album: { mode: "ask" } as never })).toBe("ask");
  });
});

describe("조정자 잎의 스웜 id 출처", () => {
  it("명세의 runId 는 저장 · 복원된다(틀린 글자는 버린다)", () => {
    const spec = { chatId: "pc-0123456789abcdef0123456789abcdef", cli: "claude", model: "", effort: "", studio: "C:/work", opened: true, runId: "run-abc_1" };
    expect(parseProducerSpec(JSON.parse(JSON.stringify(saveProducerSpec(spec))))?.runId).toBe("run-abc_1");
    expect(parseProducerSpec({ ...spec, runId: "../x" })?.runId).toBeUndefined();
  });
});

describe("agy 조정자", () => {
  it("명세 · 기록의 CLI 글은 셋 그대로 · 모르는 값은 Claude", () => {
    expect(["claude", "codex", "agy", "gemini", "", null, undefined].map(producerCliOf)).toEqual(["claude", "codex", "agy", "claude", "claude", "claude", "claude"]);
  });
  it("스웜 뒤 채팅 — agy 는 저장소 폴더로 갈라 온다 · 그 밖은 resume · 셋 다 조정자의 값(keep)을 잇는다 · 서버가 대화를 쥐면 busy", () => {
    const src = readFileSync(fileURLToPath(new URL("../app/album-tile.svelte.ts", import.meta.url)), "utf8");
    const body = src.slice(src.indexOf("export async function continueAsChat"));
    expect(body.slice(0, body.indexOf("\n}\n"))).toContain(
      'src.cli === "agy" ? await forkChatTile("agy", src.conv, src.cwd || null, null, src.keep) : await resumeProducerChat(src.cli, src.conv, src.cwd, src.keep)',
    );
    expect(body.slice(0, body.indexOf("\n}\n"))).toContain('if (f.code === "conversation-in-use") return "busy";');
    // 사람이 누르는 단추 · 띠는 없다 — 잎이 끝남을 보고 부른다
    const leaf = readFileSync(fileURLToPath(new URL("./player/ProducerLeaf.svelte", import.meta.url)), "utf8");
    expect(leaf).toContain("const run = continueAsChat(id)");
    expect(leaf).not.toContain("tool:back-to-chat");
    expect(leaf).not.toContain("tool:end-producer");
    const chat = readFileSync(fileURLToPath(new URL("./player/ProducerChat.svelte", import.meta.url)), "utf8");
    expect(chat).not.toContain("data-producer-back");
    // 스웜을 연 채팅의 권한 모드를 잎 명세에 싣는다
    expect(src).toContain('const permMode = old?.kind === "chat" ? old.chat?.permMode : undefined;');
    // keep 이 있으면 마지막 고르기(lastPickFor · lastPermModeSeed)를 쓰지 않는다
    const sessions = readFileSync(fileURLToPath(new URL("../app/agent-sessions.svelte.ts", import.meta.url)), "utf8");
    expect(sessions).toContain("const pick = keep ? { model: keep.model, effort: keep.effort } : lastPickFor(cli);");
    expect(sessions).toContain('const perm: Pick<ChatTileSpec, "permMode"> = keep ? (keep.permMode ? { permMode: keep.permMode } : {}) : lastPermModeSeed(cli);');
  });
});

describe("스웜 뒤 채팅의 모델 · 강도 · 권한 모드", () => {
  const spec = { chatId: "pc-0123456789abcdef0123456789abcdef", cli: "agy", model: "gemini-4-hydrogen", effort: "low", studio: "C:/work", opened: true, runId: "run-1" };
  it("조정자 명세 그대로 — 권한 모드는 스웜을 연 채팅의 것 · 없으면 null(CLI 사용자 설정)", () => {
    expect(backPick({ ...spec, permMode: "default" }, "agy")).toEqual({ model: "gemini-4-hydrogen", effort: "low", permMode: "default" });
    expect(backPick(spec, "agy")).toEqual({ model: "gemini-4-hydrogen", effort: "low", permMode: null });
    expect(backPick({ ...spec, model: "", effort: "", permMode: "acceptEdits" }, "claude")).toEqual({ model: "", effort: "", permMode: "acceptEdits" });
    expect(backPick({ ...spec, permMode: "readOnly" }, "codex").permMode).toBe("readOnly");
  });
  it("Codex 는 모드가 없으면 묻는 읽기 전용 — 조정자 스레드의 never · 읽기 전용 정책이 resume 에 남는다", () => {
    expect(backPick(spec, "codex").permMode).toBe(CODEX_AFTER_ALBUM);
    expect(backPick({ ...spec, permMode: "plan" }, "codex").permMode).toBe(CODEX_AFTER_ALBUM);
    expect(backPick({ ...spec, permMode: "auto" }, "codex").permMode).toBe("auto");
    expect(backPick(spec, "claude").permMode).toBeNull();
  });
  it("그 CLI 에 없는 모드 · 계획 모드는 싣지 않는다", () => {
    expect(backPick({ ...spec, permMode: "plan" }, "agy").permMode).toBeNull();
    expect(backPick({ ...spec, permMode: "fullAccess" }, "claude").permMode).toBeNull();
    expect(backPick({ ...spec, permMode: "bypassPermissions" }, "claude").permMode).toBeNull();
  });
  it("명세의 권한 모드는 저장 · 복원된다(틀린 글자는 버린다)", () => {
    expect(parseProducerSpec(JSON.parse(JSON.stringify(saveProducerSpec({ ...spec, permMode: "default" }))))?.permMode).toBe("default");
    expect(parseProducerSpec({ ...spec, permMode: "a b" })?.permMode).toBeUndefined();
    expect(parseProducerSpec({ ...spec, permMode: 3 })?.permMode).toBeUndefined();
    expect("permMode" in saveProducerSpec(spec)).toBe(false);
  });
});

describe("승인 카드 까닭 줄", () => {
  it("명령 글을 되풀이하면 숨긴다(따옴표 · 공백 · 끝 문장 부호 · 대소문자 차이만)", () => {
    expect(approvalReason("node -v", "node -v")).toBeNull();
    expect(approvalReason("  `node  -v`. ", "node -v")).toBeNull();
    expect(approvalReason("Node -V", "node -v")).toBeNull();
    expect(approvalReason("npm test --run src/a.test", "npm test --run src/a.test.ts")).toBeNull();
  });
  it("다른 말이면 그대로 · 비었으면 null", () => {
    expect(approvalReason("버전을 확인합니다", "node -v")).toBe("버전을 확인합니다");
    expect(approvalReason("Check the node version", "node -v")).toBe("Check the node version");
    expect(approvalReason("", "node -v")).toBeNull();
    expect(approvalReason(null, "node -v")).toBeNull();
    expect(approvalReason("까닭", "")).toBe("까닭");
    // CLI 기본 문구(정보 없음)는 숨긴다
    expect(approvalReason("This command requires approval", "npm -v")).toBeNull();
    expect(approvalReason(" this command requires approval. ", "npm -v")).toBeNull();
    expect(approvalReason("This command requires approval because it writes outside the repo", "npm -v")).not.toBeNull();
  });
});

describe("승인 카드 명령 글 — Codex 이스케이프 풀기", () => {
  it("따옴표 덩어리 안의 \\\\ · \\\" 만 푼다", () => {
    const raw = String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Set-Content -LiteralPath .codex/config.toml -Value 'approval_policy = \"never\"' -NoNewline"`;
    expect(approvalShownText("commandExecution", raw)).toBe(
      String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -Command "Set-Content -LiteralPath .codex/config.toml -Value 'approval_policy = "never"' -NoNewline"`,
    );
  });
  it("따옴표 밖 · 다른 이스케이프 · Codex 밖 도구는 그대로", () => {
    expect(approvalShownText("commandExecution", String.raw`cmd ..\x.txt "a\nb"`)).toBe(String.raw`cmd ..\x.txt "a\nb"`);
    expect(approvalShownText("commandExecution", String.raw`"\\u{202e}x"`)).toBe(String.raw`"\u{202e}x"`);
    expect(approvalShownText("Bash", String.raw`echo "a\\b"`)).toBe(String.raw`echo "a\\b"`);
  });
  it("꼴이 맞지 않으면(닫히지 않음 · 닫는 따옴표 뒤 글자) 서버 글 그대로", () => {
    expect(approvalShownText("commandExecution", String.raw`"C:\\x`)).toBe(String.raw`"C:\\x`);
    expect(approvalShownText("commandExecution", String.raw`"a\\b"c d`)).toBe(String.raw`"a\\b"c d`);
  });
});

describe("Deny 규칙 수", () => {
  it("각 Attempt 마지막 턴의 userDeny 중 가장 큰 값 · 없으면 0", () => {
    const turn = (userDeny?: number) => ({ n: 1, startedAt: 0, outcome: "ok", args: { cli: "claude", grade: "edit", settingsControl: "restricted", ...(userDeny ? { userDeny } : {}) } });
    expect(albumDenyRules({ attempts: [{ turns: [turn(5), turn(2)] }, { turns: [turn(3)] }] as never })).toBe(3);
    expect(albumDenyRules({ attempts: [{ turns: [] }] as never })).toBe(0);
    expect(albumDenyRules(null)).toBe(0);
  });
});
