import { describe, expect, it, vi } from "vitest";
import { invoke } from "../ipc";
import { postBoard, type BoardPostResult } from "./api";
import { blankArtist } from "./artist-form";
import {
  activeBoardMention, applyBoardMention, boardMentionCandidates, boardMessageCounts,
  filterBoardMessages, filterMentionCandidates, recipientsOf, splitBoardBody,
  type AttemptView, type BoardMentionView, type BoardMessageView, type RunDetail,
} from "./model";

vi.mock("../ipc", () => ({ invoke: vi.fn() }));

function writer(id: string, roleName: string, extra: Partial<AttemptView> = {}): AttemptView {
  return { id, roleName, taskId: id, cli: "codex", kind: "write", state: "idle", startedAt: 0, gen: 1, ...extra };
}

function detail(attempts: AttemptView[] = []): RunDetail {
  return {
    runId: "run", name: "스웜", state: "running", gen: 1, createdAt: 0, updatedAt: 0, repo: "", worktreeDir: "",
    limits: { maxTasks: 10, maxCallsPerMinute: 30, maxWaiters: 2, coordinationMinutes: 15, executionGraceMinutes: 5,
      maxConcurrentWorkers: 6, maxTotalWorkers: 20, maxDeliveries: 10 },
    remaining: { tasks: 1, callsThisMinute: 1, concurrentWorkers: 1, totalWorkers: 1, coordinationSeconds: 0, executionSeconds: 0 },
    executionDeadlineAt: 0, coordinationDeadlineAt: 0, coordinatorChat: null, coordinatorAttached: true, origin: { by: "human" },
    latestSeq: 1, attempts,
    tasks: ["a", "b", "c"].map((id) => ({
      id, title: `목표 ${id}`, goal: "", state: "active", dependsOn: [], version: 1, createdAt: 0, updatedAt: 0,
    })),
  };
}

describe("공용 보드 멘션 후보", () => {
  it("워커가 없어도 조정자와 전체를 부른다", () => {
    expect(boardMentionCandidates({ ...detail(), attempts: undefined })).toEqual([
      { token: "coordinator", label: "Coordinator", kind: "producer" },
      { token: "all", label: "Everyone in the swarm", kind: "all" },
    ]);
  });

  it("서버 resolve_targets와 같이 열린 쓰기형만 남긴다. 도는 중 · 막힘 · 임시 역할은 포함한다", () => {
    const d = detail([
      writer("b", "임시-1", { adhoc: true, state: "running" }),
      writer("a", "작업", { blocked: { need: "권한", at: 1 } }),
      writer("c", "검토", { kind: "judge" }), writer("d", "검토2", { role: "reviewer" }),
      writer("e", "PTY", { kind: null }), writer("f", "끊김", { conversationBroken: true }),
      writer("g", "중지", { stopRequested: true }), writer("h", "작업", { state: "stopped" }),
      writer("i", "보고", { state: "reported" }), writer("j", "종료", { state: "exited" }),
      writer("k", "늦은보고"),
    ]);
    d.reports = [{ attemptId: "k", reportId: "r", taskId: "k", at: 1, outcome: "success",
      summary: "", changedFiles: [], dirty: false, late: true }];
    expect(boardMentionCandidates(d).slice(2)).toEqual([
      { kind: "worker", token: "임시-1", label: "임시-1", sub: "#2 · 목표 b", taskNo: 2, cli: "codex", attemptId: "b" },
      { kind: "worker", token: "작업", label: "작업", sub: "#1 · 목표 a", taskNo: 1, cli: "codex", attemptId: "a" },
    ]);
  });

  it.each(["다른 이름", "QA.1", "#2", "ALL", "Producer", "COORDINATOR", "프로듀서", "조정자", "att-" + "1".repeat(32), "task-" + "a".repeat(32)])(
    "한 낱말로 부를 수 없거나 예약된 %s 은 작업 번호로 부른다", (name) => {
      expect(boardMentionCandidates(detail([writer("b", name)]))[2]).toMatchObject({ token: "#2", label: name });
    },
  );

  it("같은 이름은 대소문자와 관계없이 작업 번호로, 작업도 겹치거나 없으면 시도 id로 부른다", () => {
    const d = detail([
      writer("a", "QA"), writer("b", "qa"), writer("x", "Qa", { taskId: "b" }), writer("y", "QA"),
    ]);
    expect(boardMentionCandidates(d).slice(2).map((c) => c.token)).toEqual(["#1", "b", "x", "y"]);
    expect(filterMentionCandidates(boardMentionCandidates(d), "#2").map((c) => c.token)).toEqual(["b", "x"]);
  });

  it("작업 번호가 다른 워커의 이름과 겹쳐도 해당 작업을 먼저 고른다", () => {
    const list = boardMentionCandidates(detail([writer("a", "#2"), writer("b", "기획")]));
    expect(filterMentionCandidates(list, "#2")[0]).toMatchObject({ token: "#2", attemptId: "b" });
  });

  it("지금 프로필 이름은 이름표에만 쓰고 없는 워커를 더하지 않는다", () => {
    const d = detail([writer("a", "", { roleId: "me" })]);
    const profiles = ["me", "other"].map((id) => ({ ...blankArtist(), id, name: id.toUpperCase() }));
    expect(boardMentionCandidates(d, profiles).slice(2)).toMatchObject([{ label: "ME", token: "#1" }]);
  });

  it("토큰 · 이름표 · 작업 제목의 부분 일치를 찾고 맨 앞이 맞는 후보부터 보여 준다", () => {
    const list = boardMentionCandidates(detail([writer("c", "AppKit"), writer("a", "Kit Bot")]));
    const tokens = (q: string) => filterMentionCandidates(list, q).map((item) => item.token);
    expect(tokens("kIT")).toEqual(["#1", "AppKit"]);
    for (const q of ["PRO", "@producer", "@프로듀서", "@COORDINATOR", "조정"]) {
      expect(tokens(q)).toEqual(["coordinator"]);
    }
    expect(tokens("목표 C")).toEqual(["AppKit"]);
    expect(tokens("@#3")).toEqual(["#3"]);
    expect(tokens("#")).toEqual(["#3", "#1"]);
    expect(tokens("없음")).toEqual([]);
    expect(tokens("")).toEqual(["coordinator", "all", "AppKit", "#1"]);
  });
});

describe("보드 멘션 자동 완성", () => {
  it("글 맨 앞 · 공백 뒤의 @ 부터 커서 앞까지 찾아낸다", () => {
    expect(activeBoardMention("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(activeBoardMention("🎵\n@한_2-글", 9)).toEqual({ start: 3, end: 9, query: "한_2-글" });
    expect(activeBoardMention("@all\t@#3", 8)).toEqual({ start: 5, end: 8, query: "#3" });
    for (const text of ["", "a@b", "(@all", "@@a", "별@a", "@all!", "@all ", "@all\n"]) {
      expect(activeBoardMention(text, text.length)).toBeNull();
    }
  });

  it("커서 뒤 낱말 조각까지 바꾸며 뒤의 글과 줄바꿈을 보존한다", () => {
    const text = "앞 @prod 확인\n다음";
    const range = activeBoardMention(text, 5);
    expect(range).toEqual({ start: 2, end: 7, query: "pr" });
    expect(applyBoardMention(text, range!, "@coordinator")).toEqual({ text: "앞 @coordinator 확인\n다음", cursor: 15 });
    expect(applyBoardMention("🎵 @", { start: 3, end: 4 }, "#2")).toEqual({ text: "🎵 @#2 ", cursor: 7 });
    expect(applyBoardMention("앞", { start: 1, end: 1 }, "all")).toEqual({ text: "앞 @all ", cursor: 7 });
  });
});

describe("보드 글 표시", () => {
  it("본문을 그대로 보존하며 전자우편 속 @와 홀로 쓰인 @는 건너뛴다", () => {
    const body = "<b>이름@도메인 a@all.example @</b> (@구현-1), @#2\n@producer!";
    const parts = splitBoardBody(body);
    expect(parts.map((p) => p.text).join("")).toBe(body);
    expect(parts.filter((p) => p.mention).map((p) => p.text)).toEqual(["@구현-1", "@#2", "@producer"]);
    expect(splitBoardBody("")).toEqual([]);
  });

  it("서버가 보낸 멘션 중 가장 긴 이름을 구두점까지 대소문자 구분 없이 찾는다", () => {
    const mentions: BoardMentionView[] = ["A", "A B", "A B.c++"].map((name) => ({
      raw: "@" + name, target: { kind: "role", name },
    }));
    const body = "(@a B.C++), @ab @A b @A @unknown x@A";
    const parts = splitBoardBody(body, mentions);
    expect(parts.filter((p) => p.mention).map((p) => p.text)).toEqual(["@a B.C++", "@A b", "@A"]);
    expect(parts.map((p) => p.text).join("")).toBe(body);
    expect(splitBoardBody("@all", [])).toEqual([{ text: "@all", mention: false }]);
  });

  it("조정자 멘션 하나로 본문의 모든 별칭을 강조하고 수신자는 한 번만 표시한다", () => {
    const mentions: BoardMentionView[] = [{ raw: "@producer", target: { kind: "producer" } }];
    const aliases = ["@producer", "@프로듀서", "@Coordinator", "@조정자"];
    const body = aliases.join(" ") + " @조정자2 @producer-test 이메일@coordinator";
    expect(splitBoardBody(body, mentions).filter((p) => p.mention).map((p) => p.text)).toEqual(aliases);
    expect(recipientsOf({ ...note, mentions })).toBe("@coordinator");
  });

  it("수신자는 서버가 확정한 두 명까지 순서대로 요약하고 전체 멘션을 우선한다", () => {
    const mentions: BoardMentionView[] = ["API", "QA", "PM", "SRE"].map((name) => ({
      raw: "@" + name, target: { kind: "role", name },
    }));
    expect(recipientsOf({ ...note, body: "@all" })).toBe("");
    expect(recipientsOf({ ...note, mentions: mentions.slice(0, 1) })).toBe("@API");
    expect(recipientsOf({ ...note, mentions })).toBe("@API · @QA +2");
    expect(recipientsOf({ ...note, mentions: [...mentions, { raw: "@ALL", target: { kind: "all" } }] })).toBe("@all");
  });

  it("순서를 지키며 대화 · 결정과 인계만 골라 각 필터의 글 수를 센다", () => {
    const system: BoardMessageView = { ...note, id: "s", seq: 2, kind: "system", authorName: "Aynx", actor: "server" };
    const answer: BoardMessageView = { ...note, id: "a", seq: 3, kind: "decision", replyTo: note.id };
    const handoff: BoardMessageView = { ...note, id: "h", seq: 4, kind: "handoff" };
    const rows = [note, system, answer, handoff];
    expect(filterBoardMessages(rows, "conversation")).toEqual([note, answer, handoff]);
    expect(filterBoardMessages(rows, "all")).toEqual(rows);
    expect(filterBoardMessages(rows, "key")).toEqual([answer, handoff]);
    expect(boardMessageCounts(rows)).toEqual({ total: 4, system: 1, conversation: 3, key: 2 });
    expect(boardMessageCounts([])).toEqual({ total: 0, system: 0, conversation: 0, key: 0 });
  });
});

const note: BoardMessageView = { id: "m", seq: 1, at: 0, actor: "human", authorName: "Human", kind: "note", body: "글" };

it("사람의 글과 선택한 칸만 보내고 서버의 깨움 결과를 그대로 받는다", async () => {
  const receipt: BoardPostResult = { message: note, messageId: note.id, latestBoardSeq: 1, latestSeq: 5, woken: ["a"], queued: ["b"] };
  vi.mocked(invoke).mockResolvedValueOnce(receipt);
  expect(await postBoard("r", "글")).toBe(receipt);
  expect(invoke).toHaveBeenLastCalledWith("orchestration_board_post", {
    runId: "r", body: "글", kind: null, replyTo: null, mentions: null,
  });
  await postBoard("r", "답", { kind: "question", replyTo: note.id, mentions: ["coordinator"] });
  expect(invoke).toHaveBeenLastCalledWith("orchestration_board_post", {
    runId: "r", body: "답", kind: "question", replyTo: note.id, mentions: ["coordinator"],
  });
});
