import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FLOAT_ROLES } from "./occlusion";

/**
 * 창 위 층(`position: fixed`)에 그리는 컴포넌트는 떠 있는 면의 역할이나 `data-float` 를 가진다 —
 * 겹침 감지(`app/web-occlusion.svelte.ts`)가 이 둘로만 찾는다. 빠지면 그 면은 브라우저 타일 페이지 밑에 깔린다.
 */

const SRC = fileURLToPath(new URL("../..", import.meta.url));

/** 예외 — 페이지와 겹쳐도 페이지를 뒤로 보낼 까닭이 없는 것만 */
const ALLOWED: Record<string, string> = {
  "routes/+page.svelte": "창 바탕 층(월페이퍼 · 번짐 · 구멍 바탕)과 상태바 감싸기 판 — 타일보다 아래에 깔린다",
};

function svelteFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "test") svelteFiles(p, out);
    } else if (name.endsWith(".svelte")) {
      out.push(p);
    }
  }
  return out;
}

/** 주석 속 `position: fixed`(설명)는 세지 않는다 — `https://` 같은 글자는 지우지 않게 `//` 앞이 공백일 때만 */
function stripComments(src: string): string {
  return src
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

const FIXED = /position\s*:\s*fixed\b/;
const ROLE_LIST = FLOAT_ROLES.join("|");
const MARKER = new RegExp(`role=("(${ROLE_LIST})"|\\{[^}]*["'](${ROLE_LIST})["'][^}]*\\})|\\bdata-float\\b`);

function rel(p: string): string {
  return relative(SRC, p).split("\\").join("/");
}

describe("떠 있는 면의 표식", () => {
  const files = svelteFiles(SRC).map((p) => ({ path: rel(p), text: stripComments(readFileSync(p, "utf8")) }));
  const fixed = files.filter((f) => FIXED.test(f.text));

  it("position: fixed 컴포넌트는 역할이나 data-float 를 가진다", () => {
    expect(fixed.length).toBeGreaterThan(50);
    const missing = fixed.filter((f) => !MARKER.test(f.text) && !(f.path in ALLOWED)).map((f) => f.path);
    expect(missing).toEqual([]);
  });

  it("예외 목록은 지금도 position: fixed 를 쓰고 표식이 없는 파일만 — 낡은 줄을 남기지 않는다", () => {
    for (const path of Object.keys(ALLOWED)) {
      const f = files.find((x) => x.path === path);
      expect(f, path).toBeDefined();
      expect(FIXED.test(f?.text ?? ""), path).toBe(true);
      expect(MARKER.test(f?.text ?? ""), path).toBe(false);
    }
  });

  it("주석 속 position: fixed 는 세지 않는다", () => {
    expect(FIXED.test(stripComments("<!-- position: fixed -->\n/* position: fixed */\n  // position: fixed"))).toBe(false);
    expect(stripComments('href="https://example.com"')).toBe('href="https://example.com"');
  });
});
