/** 사용량 · 자원 화면이 함께 쓰는 SVG 그림 계산(눈금 · 도넛 · 끊기는 선) */

/** 눈금 두셋 — 1 · 2 · 2.5 · 5 × 10ⁿ 중 세 줄 이하가 되는 가장 촘촘한 간격 */
export function gridSteps(top: number): number[] {
  if (!(top > 0)) return [];
  for (let exp = Math.floor(Math.log10(top)) - 1; ; exp++) {
    for (const m of [1, 2, 2.5, 5]) {
      const step = m * 10 ** exp;
      const n = Math.floor(top / step + 1e-9);
      if (n <= 3) return Array.from({ length: n }, (_, i) => step * (i + 1));
    }
  }
}

export interface DonutArc {
  key: string;
  /** 둘레를 100 으로 본 길이 · 시작점 */
  len: number;
  offset: number;
}

/** 조각 사이에 `gap` 만큼 틈 — 조각이 하나면 틈 없이 고리 전체 · 아주 작은 조각도 보이게 바닥 길이를 준다 */
export function donutArcs(parts: readonly { key: string; share: number }[], gap = 1.2, minLen = 0.6): DonutArc[] {
  const live = parts.filter((p) => p.share > 0);
  const g = live.length > 1 ? gap : 0;
  let at = 0;
  return live.map((p) => {
    const span = p.share * 100;
    const arc = { key: p.key, len: Math.max(minLen, span - g), offset: at };
    at += span;
    return arc;
  });
}

/**
 * 도넛 조각 하나를 굵은 선으로 그릴 열린 호(중심 0,0 · 12시에서 시계 방향). 대시 원 대신 호라서 조각마다 마우스가 잡힌다.
 * 고리 전체는 시작 = 끝이라 호 하나로 못 그린다 — 반원 둘.
 */
export function arcPath(arc: Pick<DonutArc, "len" | "offset">, r: number): string {
  const pt = (pct: number) => {
    const a = (pct / 100) * Math.PI * 2 - Math.PI / 2;
    return `${round(r * Math.cos(a))},${round(r * Math.sin(a))}`;
  };
  if (arc.len >= 100 - 1e-6) return `M${pt(0)}A${r},${r} 0 1 1 ${pt(50)}A${r},${r} 0 1 1 ${pt(0)}`;
  const large = arc.len > 50 ? 1 : 0;
  return `M${pt(arc.offset)}A${r},${r} 0 ${large} 1 ${pt(arc.offset + arc.len)}`;
}

/** 점 열(`null` = 끊김) → 선 · `base` 까지 내린 면. 점이 하나뿐인 조각은 선이 없어 면도 없다 */
export function brokenLine(points: readonly { x: number; y: number | null }[], base: number): { line: string; area: string } {
  const segs: { x: number; y: number }[][] = [];
  let open = false;
  for (const p of points) {
    if (p.y === null) {
      open = false;
      continue;
    }
    if (!open) segs.push([]);
    segs[segs.length - 1].push({ x: p.x, y: p.y });
    open = true;
  }
  const lines = segs.filter((s) => s.length > 1);
  const d = (s: { x: number; y: number }[]) => s.map((p, i) => `${i ? "L" : "M"}${round(p.x)},${round(p.y)}`).join("");
  return {
    line: lines.map(d).join(""),
    area: lines.map((s) => `${d(s)}L${round(s[s.length - 1].x)},${round(base)}L${round(s[0].x)},${round(base)}Z`).join(""),
  };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
