// 지침 화면의 순수 함수 — 이름 · 하위 폴더 · 덧붙이기 규칙은 Rust `agent_instructions` 와 같아야 한다.
import type { ApplyMode, InstructionFileEntry, InstructionTarget, InstructionTemplate } from "$lib/context";

export interface InstructionTemplateForm {
  name: string;
  description: string;
  body: string;
}

export function emptyTemplateForm(): InstructionTemplateForm {
  return { name: "", description: "", body: "" };
}

export function templateToForm(item: InstructionTemplate): InstructionTemplateForm {
  return { name: item.name, description: item.description ?? "", body: item.body };
}

/** Rust `name_ok` */
export function instructionNameOk(name: string): boolean {
  return name.length >= 1 && name.length <= 48 && !/[^a-z0-9_-]/.test(name);
}

export type TemplateFormProblem = "name";
export const templateProblemKeys = { name: "settings.instructions.error.name" } as const;

export function templateFormProblems(form: InstructionTemplateForm): TemplateFormProblem[] {
  return instructionNameOk(form.name.trim()) ? [] : ["name"];
}

/** 본문은 손대지 않는다 */
export function formToTemplate(form: InstructionTemplateForm): InstructionTemplate | null {
  if (templateFormProblems(form).length > 0) return null;
  return { name: form.name.trim(), description: form.description.trim() || null, body: form.body };
}

/** Rust `normalize_subpath` 와 같은 판정. null은 루트, undefined는 잘못된 경로다. */
export function normalizeInstructionSubpath(value: string): string | null | undefined {
  if (value === "") return null;
  const path = value.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (path.includes(":") || /\p{Cc}/u.test(path) || [...path].length > 200) return undefined;
  if (!path) return null;
  if (path.split("/").some((part) => !part || part === "." || part === "..")) return undefined;
  return path;
}

const MAX_NAME = 48;

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** "템플릿으로 저장"의 이름 제안 — 영문 소문자 · 숫자만 남기고, 겹치면 `-2` · `-3` … 을 붙인다. 언제나 `instructionNameOk` 를 지킨다. */
export function suggestTemplateName(label: string, projectName: string | null, existingNames: readonly string[]): string {
  const parts = [projectName ? slug(projectName) : "", slug(label)].filter(Boolean);
  const base = parts.join("-").slice(0, MAX_NAME).replace(/-+$/, "") || "template";
  const taken = new Set(existingNames);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = "-" + n;
    const name = base.slice(0, MAX_NAME - suffix.length).replace(/-+$/, "") + suffix;
    if (!taken.has(name)) return name;
  }
}

function normalizeInstructionPath(path: string): string {
  const normalized = path.replace(/\\/g, "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "");
  return normalized.startsWith("//")
    ? "//" + normalized.replace(/^\/+/, "").replace(/\/+/g, "/")
    : normalized.replace(/\/+/g, "/");
}

/** 프로젝트 부모 폴더 기준으로 줄여 보인다. 원본 경로는 손대지 않는다. */
export function displayInstructionPath(path: string, base: string | null): string {
  const normalized = normalizeInstructionPath(path);
  if (base === null) return normalized;
  const normalizedBase = normalizeInstructionPath(base).replace(/\/+$/, "");
  const lastSlash = normalizedBase.lastIndexOf("/");
  if (lastSlash < 0) return normalized;
  const parent = normalizedBase.slice(0, lastSlash + 1);
  const windows = /^[a-z]:\//i.test(normalizedBase);
  const comparablePath = windows ? normalized.toLowerCase() : normalized;
  const comparableParent = windows ? parent.toLowerCase() : parent;
  return comparablePath.startsWith(comparableParent) && normalized.length > parent.length
    ? normalized.slice(parent.length)
    : normalized;
}

export function formatInstructionBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export interface InstructionFileGroup {
  /** `"global"` 또는 `"project:<projectId>"` */
  id: string;
  scope: "global" | "project";
  projectId: string | null;
  host: string | null;
  entries: InstructionFileEntry[];
}

/** 전역이 먼저, 그다음 프로젝트 — `projectOrder` 가 있으면 그 순서, 없거나 모르는 id 는 받은 순서. 묶음 안의 줄 순서는 그대로다. */
export function groupInstructionFiles(
  entries: readonly InstructionFileEntry[], projectOrder: readonly string[] = [],
): InstructionFileGroup[] {
  const groups = new Map<string, InstructionFileGroup>();
  for (const entry of entries) {
    const target = entry.target;
    const id = target.kind === "global" ? "global" : "project:" + target.projectId;
    let group = groups.get(id);
    if (!group) {
      group = target.kind === "global"
        ? { id, scope: "global", projectId: null, host: null, entries: [] }
        : { id, scope: "project", projectId: target.projectId, host: entry.host, entries: [] };
      groups.set(id, group);
    }
    group.entries.push(entry);
  }
  const all = [...groups.values()];
  const rank = (group: InstructionFileGroup): number => {
    if (group.scope === "global") return -1;
    const i = projectOrder.indexOf(group.projectId ?? "");
    return i < 0 ? projectOrder.length : i;
  };
  // 안정 정렬 — 같은 순위는 받은 순서를 지킨다
  return all.map((group, i) => ({ group, i }))
    .sort((a, b) => rank(a.group) - rank(b.group) || a.i - b.i)
    .map(({ group }) => group);
}

/** 요약의 프로젝트 줄 칩 — `fileCount` 는 실제로 있는 파일만 센다 */
export function summarizeProjectFiles(groups: readonly InstructionFileGroup[]): { projectCount: number; fileCount: number } {
  let projectCount = 0;
  let fileCount = 0;
  for (const group of groups) {
    if (group.scope !== "project") continue;
    projectCount++;
    fileCount += group.entries.filter((entry) => entry.exists).length;
  }
  return { projectCount, fileCount };
}

/** 프로젝트 하위 화면의 찾기 · 필터 — 묶음 이름 · 호스트 · 남은 줄의 이름 · 경로 중 하나에 대소문자 없이 들어 있으면 남긴다 */
export function filterInstructionProjectGroups(
  groups: readonly InstructionFileGroup[], query: string, onlyExisting: boolean,
  labelOf: (group: InstructionFileGroup) => string,
): InstructionFileGroup[] {
  const needle = query.trim().toLowerCase();
  const out: InstructionFileGroup[] = [];
  for (const group of groups) {
    if (group.scope !== "project") continue;
    const entries = onlyExisting ? group.entries.filter((entry) => entry.exists) : group.entries;
    if (entries.length === 0) continue;
    if (needle) {
      const hit = (text: string): boolean => text.toLowerCase().includes(needle);
      if (!hit(labelOf(group)) && !hit(group.host ?? "") && !entries.some((entry) => hit(entry.label) || hit(entry.path))) continue;
    }
    out.push(entries === group.entries ? group : { ...group, entries });
  }
  return out;
}

function lineEnding(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function normalizeNewlines(text: string, newline: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\n/g, newline);
}

/** Rust `append_separator` — 앞 글의 공백 · 개행은 지우지 않는다 */
function appendSeparator(text: string, newline: string): string {
  if (text === "") return "";
  let separator = "";
  if (!text.endsWith("\n")) separator += newline;
  const last = text.replace(/[\r\n]+$/, "").split("\n").pop() ?? "";
  if (!text.endsWith(newline + newline) && last.trim() !== "") separator += newline;
  return separator;
}

/** Rust `compose_applied` 의 거울 — 화면 미리 보기용. 표식 주석 없이 순수 Markdown 이다. */
export function composeAppliedPreview(existing: string | null, templateBody: string, mode: ApplyMode): string {
  const newline = existing === null ? "\n" : lineEnding(existing);
  if (existing === null || existing === "" || mode !== "append") return normalizeNewlines(templateBody, newline);
  const tail = templateBody.replace(/^[\r\n]+/, "");
  if (tail === "") return existing;
  return existing + appendSeparator(existing, newline) + normalizeNewlines(tail, newline);
}

/** `{#each}` 키 · 포커스 손잡이 — 대상마다 하나 */
export function instructionTargetKey(target: InstructionTarget): string {
  return target.kind === "global"
    ? JSON.stringify(["global", target.agent])
    : JSON.stringify(["project", target.projectId, target.subpath ?? "", target.file]);
}
