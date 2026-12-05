// 출력 속도 사건 · 스냅숏의 판독과 계기 칩 · 팝오버의 표기. 값 import 없음.

import type { ChatTileSpeed } from "./chat-tile-api";

export const SPEED_SLOW = 25;
export const SPEED_FAST = 80;
const MAX_SAMPLES = 16;
const SAMPLE_MAX = 65_535;

export interface SpeedView extends ChatTileSpeed {
  tone: "slow" | "normal" | "fast";
  label: string;
  short: string;
  ttftLabel: string | null;
  genLabel: string;
  tokensLabel: string;
}

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function speedOf(raw: unknown): ChatTileSpeed | null {
  if (!raw || typeof raw !== "object") return null;
  const { tokS, tokens, genMs, ttftMs, samples, live, paused, exact } = raw as Record<string, unknown>;
  if (!finite(tokS) || tokS <= 0 || !finite(tokens) || tokens <= 0 || !finite(genMs) || genMs <= 0) return null;
  return {
    tokS,
    tokens,
    genMs,
    ttftMs: finite(ttftMs) && ttftMs >= 0 ? ttftMs : null,
    samples: Array.isArray(samples) ? samples.slice(-MAX_SAMPLES).filter(finite).map((n) => Math.min(SAMPLE_MAX, Math.max(0, Math.round(n)))) : [],
    live: live === true,
    paused: live === true && paused === true,
    exact: exact === true,
  };
}

function formatDurationMs(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 59_950) return `${Math.round(ms / 100) / 10}s`;
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function formatTokens(tokens: number): string {
  const n = Math.round(tokens);
  if (n < 1_000) return String(n);
  if (n < 999_950) return `${Math.round(n / 100) / 10}k`;
  return `${Math.round(n / 100_000) / 10}M`;
}

export function speedView(s: ChatTileSpeed | null): SpeedView | null {
  if (!s) return null;
  const prefix = s.exact ? "" : "~";
  return {
    ...s,
    tone: s.tokS < SPEED_SLOW ? "slow" : s.tokS >= SPEED_FAST ? "fast" : "normal",
    label: `${prefix}${s.tokS} tok/s`,
    short: `${prefix}${s.tokS}/s`,
    ttftLabel: s.ttftMs == null ? null : formatDurationMs(s.ttftMs),
    genLabel: formatDurationMs(s.genMs),
    tokensLabel: `${prefix}${formatTokens(s.tokens)} tok`,
  };
}

export function sparklineGeometry(samples: readonly number[], width: number, height: number): { line: string; area: string } | null {
  if (samples.length === 0) return null;
  const points = samples.length === 1 ? [samples[0], samples[0]] : samples;
  const scaleMax = Math.max(40, ...points);
  const line = points
    .map((n, i) => {
      const x = (width * i) / (points.length - 1);
      const y = height - 1 - ((height - 2) * n) / scaleMax;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(" ");
  return { line, area: `${line} L ${width} ${height} H 0 Z` };
}
