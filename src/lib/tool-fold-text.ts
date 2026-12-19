import type { TranscriptTool } from "$lib/context";
import type { t as translateNow } from "$lib/i18n/i18n.svelte.js";
import type { FoldPart } from "$lib/tool-fold";
import { foldTargets, toolRole, webSites, webSummaryHost, type ToolRole } from "$lib/tool-roles";
import { mcpToolParts, toolHeadline, type McpWords } from "$lib/transcript";

/**
 * 도구 묶음의 문장(순수) — "ko/pane.ts, en/pane.ts 외 1개 수정 · npm run check 실행". 도구 기록만으로 짓는다(모델을 부르지 않는다).
 * 이름의 자리는 언어마다 달라(`{what} 실행` · `Ran {what}`) 조각을 앞글 · 이름 · 뒷글로 갈라 준다 — 이름만 진하게 그린다.
 */

type T = typeof translateNow;

export interface FoldPhrase {
  role: ToolRole;
  pre: string;
  names: string;
  post: string;
  failed: number;
  denied: number;
}

const NAMES_MAX = 2;
/** 번역문에서 이름 자리를 되찾는 표지 — 도구 이름 · 명령에 나올 수 없는 글자 */
const MARK = "\u0000";

const KNOWN = ["command", "read", "search", "edit", "web"] as const;
type KnownRole = (typeof KNOWN)[number];
const known = (role: ToolRole): KnownRole | null => KNOWN.find((r) => r === role) ?? null;

function around(text: string, names: string): Pick<FoldPhrase, "pre" | "names" | "post"> {
  const i = text.indexOf(MARK);
  return i < 0 ? { pre: text, names: "", post: "" } : { pre: text.slice(0, i), names, post: text.slice(i + 1) };
}

export function pagePhrase(tools: TranscriptTool[], t: T): string {
  const name = mcpToolParts(tools[0].name)?.tool ?? tools[0].name;
  const label = name === "act_browser_page" ? t("board.viewer.tool.fold.pageAct")
    : name === "navigate_browser_page" || name === "open_browser_page" ? t("board.viewer.tool.fold.pageOpen")
    : t("board.viewer.tool.fold.page");
  for (const tool of tools) {
    if (!tool.output) continue;
    try {
      // 긴 구조 글은 CLI 가 뒤를 자른다. 앞의 page · url 두 칸만으로도 주소를 알 수 있다.
      const prefix = /^\s*\{\s*"page"\s*:\s*"[a-f0-9]+"\s*,\s*"url"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(tool.output);
      const result = prefix ? { url: JSON.parse(prefix[1]) } : JSON.parse(tool.output);
      const data = result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : result;
      const page = data?.pages?.length === 1 ? data.pages[0] : data;
      if (typeof page?.url !== "string") continue;
      const url = new URL(page.url);
      if (url.protocol === "file:") return `${label} · ${url.pathname}`;
      if (/^https?:$/.test(url.protocol)) return `${label} · ${url.host}${url.pathname}`;
    } catch {
      // CLI 가 잘라 보낸 결과에는 주소가 없을 수 있다.
    }
  }
  for (const tool of tools) {
    if (!tool.input) continue;
    try {
      const url = new URL(JSON.parse(tool.input).url);
      if (/^https?:$/.test(url.protocol)) return `${label} · ${url.host}${url.pathname}`;
    } catch {
      // 이동 기록이나 아직 덜 온 인자에는 주소가 없다.
    }
  }
  return label;
}

/** `words` 는 그 조각에 사람 말을 쓸 때만(프로듀서 채팅) — MCP 조각이 `서버말 도구말, 도구말` 이 된다 */
export function foldPhrases(part: FoldPart, t: T, words: McpWords | null = null): FoldPhrase[] {
  const { role, tools } = part;
  const out: Pick<FoldPhrase, "pre" | "names" | "post">[] = [];
  const server = role === "mcp" ? mcpToolParts(part.name)?.server : undefined;
  const kind = known(role);
  if (role === "page") {
    out.push(around(pagePhrase(tools, t), ""));
  } else if (server !== undefined && words) {
    const said = tools.map((x) => {
      const tool = mcpToolParts(x.name)?.tool ?? "";
      return words.tool(server, tool, x.input) ?? tool;
    });
    out.push({ pre: "", names: words.server(server) ?? server, post: ` ${[...new Set(said)].join(", ")}` });
  } else if (server !== undefined) {
    out.push(around(t("board.viewer.tool.fold.mcp", { what: MARK, n: tools.length }), server));
  } else if (role === "todo") {
    out.push(around(t("board.viewer.tool.fold.todo"), ""));
  } else if (kind) {
    const { names, searches } = foldTargets(role, tools);
    if (names.length > 0) {
      const what = names.length > NAMES_MAX ? t("board.viewer.tool.fold.more", { names: MARK, n: names.length - NAMES_MAX }) : MARK;
      out.push(around(t(`board.viewer.tool.fold.${kind}`, { what }), names.slice(0, NAMES_MAX).join(", ")));
    }
    if (searches > 0) out.push(around(t("board.viewer.tool.fold.web.n", { n: searches }), ""));
    if (out.length === 0) out.push(around(t(`board.viewer.tool.fold.${kind}.n`, { n: tools.length }), ""));
  } else {
    const name = toolHeadline(tools[0]).name;
    const label = name === null ? t("board.viewer.tool.result") : name === "imageGeneration" ? t("board.viewer.tool.imageGeneration") : name;
    out.push(around(t("board.viewer.tool.fold.other", { what: MARK }), label));
  }
  return out.map((p, i) => {
    const last = i === out.length - 1;
    return { role, ...p, failed: last ? part.failed : 0, denied: last ? part.denied : 0 };
  });
}

/** 묶이지 않은 도구 한 줄(도는 도구 · 최근 도구)의 글 — 문장으로 쓸 수 없는 역할 · 대상이 없는 도구는 `null` */
export function linePhrase(tool: TranscriptTool, running: boolean, t: T): Pick<FoldPhrase, "pre" | "names" | "post"> | null {
  const role = known(toolRole(tool.name, tool.summary));
  if (!role) return null;
  const summary = toolHeadline(tool).summary;
  if (role === "web") return webPhrase(summary, tool.output, running, t);
  const what = role === "read" || role === "edit" ? foldTargets(role, [tool]).names.join(", ") : summary;
  if (what.trim() === "") return null;
  return around(t(running ? `board.viewer.tool.doing.${role}` : `board.viewer.tool.fold.${role}`, { what: MARK }), what);
}

/** 웹 한 줄 — 연 페이지는 `svelte.dev 참고`, 검색은 `검색어 검색 · svelte.dev, github.com 외 3개`(결과 사이트가 없으면 검색어만).
 * Codex 는 검색어 없이 시작을 알린다 — 그동안은 `웹 검색 중` */
function webPhrase(summary: string, output: string | null, running: boolean, t: T): Pick<FoldPhrase, "pre" | "names" | "post"> | null {
  const host = webSummaryHost(summary);
  const query = summary.trim();
  if (host !== null) return around(t(running ? "board.viewer.tool.doing.web" : "board.viewer.tool.fold.web", { what: MARK }), host);
  if (query === "") return running ? around(t("board.viewer.tool.doing.web.blank"), "") : null;
  if (running) return around(t("board.viewer.tool.doing.web", { what: MARK }), query);
  const sites = webSites(output);
  if (sites.length === 0) return around(t("board.viewer.tool.web.searched", { what: MARK }), query);
  const shown = sites.slice(0, NAMES_MAX).join(", ");
  const list = sites.length > NAMES_MAX ? t("board.viewer.tool.fold.more", { names: shown, n: sites.length - NAMES_MAX }) : shown;
  return around(t("board.viewer.tool.web.sites", { what: MARK, sites: list }), query);
}
