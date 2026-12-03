import { describe, expect, it } from "vitest";
import type { InstructionFileEntry, InstructionTarget, InstructionTemplate } from "$lib/context";
import {
  composeAppliedPreview, displayInstructionPath, emptyTemplateForm, filterInstructionProjectGroups, formatInstructionBytes,
  formToTemplate, groupInstructionFiles, instructionNameOk, summarizeProjectFiles, type InstructionFileGroup, instructionTargetKey, normalizeInstructionSubpath, suggestTemplateName,
  templateFormProblems, templateProblemKeys, templateToForm, type InstructionTemplateForm,
} from "./instruction-form";

const form = (patch: Partial<InstructionTemplateForm> = {}): InstructionTemplateForm => ({
  ...emptyTemplateForm(), name: "response-rules", ...patch,
});

describe("템플릿 폼", () => {
  it("기본값은 빈 세 칸이다", () => {
    expect(emptyTemplateForm()).toEqual({ name: "", description: "", body: "" });
  });
  it("이름 · 설명은 다듬고 빈 설명은 null, 본문은 원문을 보존한다", () => {
    expect(formToTemplate(form({ name: "  rule_1-2  ", description: " \n ", body: "  # body\r\n\n" })))
      .toEqual({ name: "rule_1-2", description: null, body: "  # body\r\n\n" });
    expect(formToTemplate(form({ description: "  응답 규칙  " }))?.description).toBe("응답 규칙");
  });
  it("열고 그대로 저장하면 같은 템플릿이다", () => {
    const item: InstructionTemplate = { name: "rule", description: "설명", body: "text\r\n" };
    expect(formToTemplate(templateToForm(item))).toEqual(item);
    expect(templateToForm({ ...item, description: null }).description).toBe("");
  });
  it("잘못된 이름은 자르거나 고치지 않고 거절한다", () => {
    expect(formToTemplate(form({ name: "  a  " }))?.name).toBe("a");
    for (const name of ["  ", "Bad", "a".repeat(49), "한글"]) {
      expect(formToTemplate(form({ name })), name).toBeNull();
      expect(templateFormProblems(form({ name })), name).toEqual(["name"]);
    }
    expect(templateFormProblems(form())).toEqual([]);
    expect(templateProblemKeys.name).toBe("settings.instructions.error.name");
  });
});

describe("백엔드와 같은 이름 판정", () => {
  it("ASCII 소문자·숫자·_·-의 1~48자만 허용한다", () => {
    for (const name of ["a", "0", "_", "-", "rules_2-local", "a".repeat(48)]) expect(instructionNameOk(name), name).toBe(true);
    for (const name of ["", "a".repeat(49), "A", "한글", "a b", "../a", "a.md", "a/b", "a\\b", "a\n", "a\r", "a\0", "ａ"])
      expect(instructionNameOk(name), name).toBe(false);
  });
});

describe("템플릿 이름 제안", () => {
  it("프로젝트 이름과 파일 이름을 ASCII 조각으로 잇는다", () => {
    expect(suggestTemplateName("CLAUDE.md", null, [])).toBe("claude-md");
    expect(suggestTemplateName("AGENTS.md", "My API", [])).toBe("my-api-agents-md");
    expect(suggestTemplateName(".claude/CLAUDE.md", "api", [])).toBe("api-claude-claude-md");
  });
  it("ASCII 가 하나도 없는 프로젝트 이름은 빼고, 다 비면 template 이다", () => {
    expect(suggestTemplateName("AGENTS.md", "한글 프로젝트", [])).toBe("agents-md");
    expect(suggestTemplateName("", "가나", [])).toBe("template");
  });
  it("겹치면 -2, -3 … 을 붙인다", () => {
    expect(suggestTemplateName("CLAUDE.md", null, ["claude-md"])).toBe("claude-md-2");
    expect(suggestTemplateName("CLAUDE.md", null, ["claude-md", "claude-md-2"])).toBe("claude-md-3");
    expect(suggestTemplateName("", null, ["template"])).toBe("template-2");
  });
  it("긴 이름도 48자 안에서 유효하고 겹치지 않는다", () => {
    const long = "x".repeat(60);
    const first = suggestTemplateName("AGENTS.md", long, []);
    expect(first.length).toBeLessThanOrEqual(48);
    expect(instructionNameOk(first)).toBe(true);
    const second = suggestTemplateName("AGENTS.md", long, [first]);
    expect(second).not.toBe(first);
    expect(second.length).toBeLessThanOrEqual(48);
    expect(instructionNameOk(second)).toBe(true);
    expect(second.endsWith("-2")).toBe(true);
  });
  it("잘라낸 끝에 - 가 남지 않는다", () => {
    const name = suggestTemplateName("b", "a".repeat(47), []);
    expect(name).toBe("a".repeat(47));
    expect(instructionNameOk(name)).toBe(true);
  });
});

describe("하위 폴더 경로", () => {
  it("구분자와 끝 /를 정규화하고 빈 칸은 루트다", () => {
    expect(normalizeInstructionSubpath("")).toBeNull();
    expect(normalizeInstructionSubpath("/pkg/api/")).toBe("pkg/api");
    expect(normalizeInstructionSubpath("/")).toBeNull();
    expect(normalizeInstructionSubpath(String.raw`pkg\api/`)).toBe("pkg/api");
    expect(normalizeInstructionSubpath("/" + "a".repeat(200) + "//")).toBe("a".repeat(200));
    expect(normalizeInstructionSubpath("가".repeat(200))).toBe("가".repeat(200));
    expect(normalizeInstructionSubpath("😀".repeat(200))).toBe("😀".repeat(200));
  });
  it("잘못된 상대 경로는 undefined 다", () => {
    for (const path of ["pkg//api", "pkg/./api", "..", "pkg/../api", "C:/api", "C:api", "a:b", "a\n", "a\r", "a\0", "a\u0085", "a".repeat(201)])
      expect(normalizeInstructionSubpath(path), path).toBeUndefined();
  });
});

describe("경로 표시", () => {
  it("중복 구분자와 역슬래시를 정리한다", () => {
    expect(displayInstructionPath(String.raw`C:/Users//me/e2e\\repo-a\AGENTS.md`, null)).toBe("C:/Users/me/e2e/repo-a/AGENTS.md");
  });
  it("verbatim 접두를 걷고 base도 같은 방식으로 정규화한다", () => {
    expect(displayInstructionPath(String.raw`\\?\C:\Users\me\e2e\repo-a\AGENTS.md`, null)).toBe("C:/Users/me/e2e/repo-a/AGENTS.md");
    expect(displayInstructionPath("C:/Users/me/e2e/repo-a/AGENTS.md", String.raw`\\?\C:\Users\me\e2e\repo-a`)).toBe("repo-a/AGENTS.md");
  });
  it("base 부모 기준 상대 경로로 보이고, Windows 드라이브는 대소문자를 무시한다", () => {
    const base = String.raw`C:\Users\me\e2e\\repo-a/`;
    expect(displayInstructionPath(String.raw`C:/Users/me/e2e/repo-a\AGENTS.md`, base)).toBe("repo-a/AGENTS.md");
    expect(displayInstructionPath(String.raw`c:\USERS\ME\E2E\Repo-A\AGENTS.md`, "C:/Users/me/e2e/repo-a")).toBe("Repo-A/AGENTS.md");
    expect(displayInstructionPath("/home/me/e2e/repo-a/AGENTS.md", "/home/me/e2e/repo-a")).toBe("repo-a/AGENTS.md");
  });
  it("base 부모 밖 · 접두만 같은 폴더 · 대소문자가 다른 POSIX 경로는 전체 경로다", () => {
    const base = "C:/Users/me/e2e/repo-a";
    expect(displayInstructionPath(String.raw`C:\Users\me\other\AGENTS.md`, base)).toBe("C:/Users/me/other/AGENTS.md");
    expect(displayInstructionPath(String.raw`C:\Users\me\e2e-other\AGENTS.md`, base)).toBe("C:/Users/me/e2e-other/AGENTS.md");
    expect(displayInstructionPath("/home/ME/e2e/repo-a/AGENTS.md", "/home/me/e2e/repo-a")).toBe("/home/ME/e2e/repo-a/AGENTS.md");
  });
  it("UNC 앞 //는 유지하고 verbatim UNC 도 일반 UNC 로 보인다", () => {
    expect(displayInstructionPath(String.raw`\\server\share//e2e\repo-a\AGENTS.md`, null)).toBe("//server/share/e2e/repo-a/AGENTS.md");
    expect(displayInstructionPath(String.raw`\\?\UNC\server\share\e2e\repo-a\AGENTS.md`, null)).toBe("//server/share/e2e/repo-a/AGENTS.md");
    expect(displayInstructionPath(String.raw`\\?\UNC\server\share\e2e\repo-a\AGENTS.md`, String.raw`\\?\UNC\server\share\e2e\repo-a`))
      .toBe("repo-a/AGENTS.md");
  });
});

describe("파일 크기 표시", () => {
  it("B · KB · MB", () => {
    expect(formatInstructionBytes(0)).toBe("0 B");
    expect(formatInstructionBytes(512)).toBe("512 B");
    expect(formatInstructionBytes(1023)).toBe("1023 B");
    expect(formatInstructionBytes(1024)).toBe("1.0 KB");
    expect(formatInstructionBytes(2458)).toBe("2.4 KB");
    expect(formatInstructionBytes(20 * 1024)).toBe("20 KB");
    expect(formatInstructionBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});

const global = (agent: string): InstructionFileEntry => ({
  target: { kind: "global", agent }, path: `C:/Users/me/.${agent}/X.md`, label: "X.md", host: null,
  exists: true, status: "ready", reason: null, bytes: 10,
});
const local = (projectId: string, file: string, host: string | null = null): InstructionFileEntry => ({
  target: { kind: "project", projectId, file, subpath: null }, path: `/p/${projectId}/${file}`, label: file, host,
  exists: false, status: "missing", reason: null, bytes: null,
});

describe("지침 파일 묶음", () => {
  it("전역이 먼저이고, 프로젝트는 받은 순서 · 묶음 안 순서를 지킨다", () => {
    const groups = groupInstructionFiles([
      local("a", "AGENTS.md"), global("claude"), local("b", "AGENTS.md", "dev"), local("a", "CLAUDE.md"), global("codex"),
    ]);
    expect(groups.map((group) => group.id)).toEqual(["global", "project:a", "project:b"]);
    expect(groups[0].entries.map((entry) => (entry.target as { agent: string }).agent)).toEqual(["claude", "codex"]);
    expect(groups[1].entries.map((entry) => entry.label)).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(groups[1]).toMatchObject({ scope: "project", projectId: "a", host: null });
    expect(groups[2]).toMatchObject({ scope: "project", projectId: "b", host: "dev" });
    expect(groups[0]).toMatchObject({ scope: "global", projectId: null, host: null });
  });
  it("프로젝트 순서가 주어지면 그 순서, 모르는 id 는 뒤에 받은 순서로", () => {
    const groups = groupInstructionFiles([local("x", "AGENTS.md"), local("a", "AGENTS.md"), local("b", "AGENTS.md")], ["b", "a"]);
    expect(groups.map((group) => group.id)).toEqual(["project:b", "project:a", "project:x"]);
  });
  it("빈 목록은 빈 묶음이다", () => {
    expect(groupInstructionFiles([])).toEqual([]);
  });
});

const ready = (projectId: string, file: string, host: string | null = null): InstructionFileEntry =>
  ({ ...local(projectId, file, host), exists: true, status: "ready", bytes: 10 });

describe("프로젝트 지침 요약", () => {
  it("프로젝트 묶음만 세고, 파일은 실제로 있는 것만 센다", () => {
    const groups = groupInstructionFiles([global("claude"), ready("a", "AGENTS.md"), local("a", "CLAUDE.md"), local("b", "AGENTS.md")]);
    expect(summarizeProjectFiles(groups)).toEqual({ projectCount: 2, fileCount: 1 });
  });
  it("전역뿐이면 둘 다 0", () => {
    expect(summarizeProjectFiles(groupInstructionFiles([global("claude"), global("codex")]))).toEqual({ projectCount: 0, fileCount: 0 });
  });
});

describe("프로젝트 지침 필터", () => {
  const names: Record<string, string> = { a: "Alpha API", b: "Beta Web" };
  const labelOf = (group: InstructionFileGroup): string => names[group.projectId ?? ""] ?? "";
  const groups = groupInstructionFiles([
    global("claude"), ready("a", "AGENTS.md"), local("a", "CLAUDE.md"), local("b", "AGENTS.md", "dev-01"),
  ]);
  const ids = (list: InstructionFileGroup[]): string[] => list.map((group) => group.id);

  it("전역 묶음은 늘 뺀다", () => {
    expect(ids(filterInstructionProjectGroups(groups, "", false, labelOf))).toEqual(["project:a", "project:b"]);
  });
  it("있는 파일만이면 줄을 거르고, 남은 줄이 없는 묶음은 뺀다", () => {
    const out = filterInstructionProjectGroups(groups, "", true, labelOf);
    expect(ids(out)).toEqual(["project:a"]);
    expect(out[0].entries.map((entry) => entry.label)).toEqual(["AGENTS.md"]);
    expect(groups[1].entries).toHaveLength(2);
  });
  it("찾는 글자는 대소문자 없이 이름 · 호스트 · 줄 이름 · 경로에 맞춘다", () => {
    expect(ids(filterInstructionProjectGroups(groups, "  alpha ", false, labelOf))).toEqual(["project:a"]);
    expect(ids(filterInstructionProjectGroups(groups, "DEV-01", false, labelOf))).toEqual(["project:b"]);
    expect(ids(filterInstructionProjectGroups(groups, "claude.md", false, labelOf))).toEqual(["project:a"]);
    expect(ids(filterInstructionProjectGroups(groups, "/p/b/", false, labelOf))).toEqual(["project:b"]);
    expect(ids(filterInstructionProjectGroups(groups, "nothing", false, labelOf))).toEqual([]);
  });
  it("찾기는 거른 뒤 남은 줄에만 맞춘다", () => {
    expect(ids(filterInstructionProjectGroups(groups, "claude.md", true, labelOf))).toEqual([]);
  });
});

describe("적용 미리 보기 (Rust compose_applied 의 거울)", () => {
  it("파일이 없거나 비었거나 교체면 템플릿 본문이 전부다", () => {
    expect(composeAppliedPreview(null, "# T\n", "append")).toBe("# T\n");
    expect(composeAppliedPreview("", "# T\n", "append")).toBe("# T\n");
    expect(composeAppliedPreview("old\n", "# T\n", "replace")).toBe("# T\n");
    expect(composeAppliedPreview(null, "a\r\nb", "replace")).toBe("a\nb");
  });
  it("교체는 기존 파일의 줄 끝을 따른다", () => {
    expect(composeAppliedPreview("old\r\n", "a\nb\n", "replace")).toBe("a\r\nb\r\n");
  });
  it("덧붙이기는 빈 줄 하나를 사이에 둔다", () => {
    expect(composeAppliedPreview("old", "new", "append")).toBe("old\n\nnew");
    expect(composeAppliedPreview("old\n", "new\n", "append")).toBe("old\n\nnew\n");
    expect(composeAppliedPreview("old\n\n", "new", "append")).toBe("old\n\nnew");
  });
  it("덧붙이기는 템플릿 앞 개행을 걷고, 앞 글의 공백은 지우지 않는다", () => {
    expect(composeAppliedPreview("old\n", "\n\n\nnew", "append")).toBe("old\n\nnew");
    expect(composeAppliedPreview("old\n  \n", "new", "append")).toBe("old\n  \nnew");
  });
  it("템플릿이 개행뿐이면 기존 글 그대로다", () => {
    expect(composeAppliedPreview("old", "\n\n", "append")).toBe("old");
  });
  it("CRLF 파일에는 CRLF 로 덧붙인다", () => {
    expect(composeAppliedPreview("old\r\n", "a\nb", "append")).toBe("old\r\n\r\na\r\nb");
    expect(composeAppliedPreview("old", "a", "append").includes("<!--")).toBe(false);
  });
});

describe("대상 키", () => {
  it("대상마다 다르고 같은 대상은 같다", () => {
    const targets: InstructionTarget[] = [
      { kind: "global", agent: "claude" },
      { kind: "global", agent: "codex" },
      { kind: "project", projectId: "p", file: "AGENTS.md" },
      { kind: "project", projectId: "p", file: "CLAUDE.md" },
      { kind: "project", projectId: "p", file: "AGENTS.md", subpath: "pkg" },
      { kind: "project", projectId: "q", file: "AGENTS.md" },
    ];
    const keys = targets.map(instructionTargetKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(instructionTargetKey({ kind: "project", projectId: "p", file: "AGENTS.md", subpath: null }))
      .toBe(instructionTargetKey({ kind: "project", projectId: "p", file: "AGENTS.md" }));
  });
});
