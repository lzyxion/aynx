import { describe, expect, it } from "vitest";
import { answerText, cardAnswers, cardQuestions, missingQuestions, questionAnswered, togglePick } from "$lib/tile-permission";

// 질문 카드(2026-11-02 — Claude AskUserQuestion · 실측 7절): 답 글자의 꼴은 TUI 와 같다(하나 = 이름 · 여러 개 = ", " · 직접 쓴 글 그대로)

const INPUT = {
  questions: [
    { question: "Which color?", header: "Color", multiSelect: false, options: [{ label: "Red", description: "r" }, { label: "Green" }] },
    { question: "Which sizes?", header: "Size", multiSelect: true, options: [{ label: "S" }, { label: "M" }, { label: "L" }] },
  ],
};

describe("질문 카드 — 모델", () => {
  it("질문 · 선택지를 뽑는다", () => {
    expect(cardQuestions(INPUT).map((q) => [q.question, q.multiSelect, q.options.map((o) => o.label)])).toEqual([
      ["Which color?", false, ["Red", "Green"]],
      ["Which sizes?", true, ["S", "M", "L"]],
    ]);
  });

  it("하나 고르기는 마지막 누른 것 하나 · 여러 개는 켜고 끄며 선택지 순서를 지킨다", () => {
    const [one, many] = cardQuestions(INPUT);
    let p = togglePick(one, undefined, "Red");
    p = togglePick(one, p, "Green");
    expect(p.labels).toEqual(["Green"]);
    let m = togglePick(many, undefined, "L");
    m = togglePick(many, m, "S");
    expect(m.labels).toEqual(["S", "L"]);
    m = togglePick(many, m, "L");
    expect(m.labels).toEqual(["S"]);
  });

  it("답 글자 — 직접 쓴 글이 있으면 하나 고르기는 그 글 · 여러 개는 끝에 붙는다", () => {
    expect(answerText({ multiSelect: false }, { labels: ["Red"], other: "" })).toBe("Red");
    expect(answerText({ multiSelect: false }, { labels: ["Red"], other: " purple " })).toBe("purple");
    expect(answerText({ multiSelect: true }, { labels: ["S", "M"], other: "XL" })).toBe("S, M, XL");
    expect(answerText({ multiSelect: true }, undefined)).toBe("");
  });

  it("모든 질문에 답이 있어야 answers 가 선다 · 모르는 이름은 싣지 않는다", () => {
    const qs = cardQuestions(INPUT);
    expect(cardAnswers(qs, { "Which color?": { labels: ["Red"], other: "" } })).toBeNull();
    expect(cardAnswers(qs, { "Which color?": { labels: ["Red"], other: "" }, "Which sizes?": { labels: ["M", "L"], other: "" } })).toEqual({
      "Which color?": "Red",
      "Which sizes?": "M, L",
    });
    expect(cardAnswers(qs, { "Which color?": { labels: ["Hacked"], other: "" }, "Which sizes?": { labels: ["S"], other: "" } })).toBeNull();
    expect(cardAnswers([], {})).toBeNull();
  });
});

describe("한 장씩 넘기는 질문 카드 — 답 판정", () => {
  const qs = cardQuestions(INPUT);
  it("답이 있는가 — 그 질문의 선택지 이름 또는 직접 쓴 글", () => {
    expect(questionAnswered(qs[0], undefined)).toBe(false);
    expect(questionAnswered(qs[0], { labels: ["Red"], other: "" })).toBe(true);
    expect(questionAnswered(qs[0], { labels: ["Nope"], other: "" })).toBe(false);
    expect(questionAnswered(qs[1], { labels: [], other: " XL " })).toBe(true);
  });
  it("빠진 질문 번호(1부터)", () => {
    expect(missingQuestions(qs, {})).toEqual([1, 2]);
    expect(missingQuestions(qs, { "Which color?": { labels: ["Red"], other: "" } })).toEqual([2]);
  });
});
