import type { Key } from "$lib/i18n/keys";
const MODEL_MAX = 64;
/** `agy` = Antigravity(실험) — 기본 아티스트 씨앗에는 없고 전체 접근 등급을 쓸 수 없다(서버 `album::pick_role`) */
export type RoleCli = "claude" | "codex" | "agy";
/** 조정자(`/swarm` 을 받는 채팅) — 로컬 채팅 타일의 셋 모두(agy 는 서버가 앱 에이전트로 띄운다) */
export type ProducerCli = RoleCli;

/** 명세 · 기록의 CLI 글을 프로듀서 CLI 로 — 모르는 값은 Claude */
export function producerCliOf(v: string | null | undefined): ProducerCli {
  return v === "codex" ? "codex" : v === "agy" ? "agy" : "claude";
}
export type LimitKey = "maxConcurrentWorkers" | "maxTotalWorkers" | "coordinationMinutes" | "turnMinutes" | "maxReviews";
export const LIMITS: readonly { key: LimitKey; default: number; max: number; label: Key }[] = [
  { key: "maxConcurrentWorkers", default: 6, max: 8, label: "orch.config.limit.concurrent" },
  { key: "maxTotalWorkers", default: 20, max: 32, label: "orch.config.limit.total" },
  { key: "coordinationMinutes", default: 120, max: 120, label: "orch.config.limit.minutes" },
  { key: "turnMinutes", default: 60, max: 240, label: "orch.config.limit.turn" },
  { key: "maxReviews", default: 12, max: 30, label: "orch.config.limit.reviews" },
];

/** CLI 가 알린 표가 없을 때의 강도 · 빈 값 = 에이전트 기본값 — Claude `--effort`, Codex `model_reasoning_effort`, agy `thought_level` */
export const EFFORTS: Record<RoleCli, readonly string[]> = {
  claude: ["", "low", "medium", "high", "xhigh", "max"],
  codex: ["", "low", "medium", "high", "xhigh"],
  agy: ["", "low", "medium", "high", "xhigh"],
};

/** 설치 계정에서 실측된 것만 — Claude 별칭은 등급 순(`model-order.ts`) */
export const MODEL_SUGGESTIONS: Record<RoleCli, readonly string[]> = {
  claude: ["fable", "opus", "sonnet", "haiku"],
  codex: [],
  agy: [],
};

export function modelOk(s: string): boolean {
  return [...s].length <= MODEL_MAX && /^[A-Za-z0-9._:[\]-]*$/.test(s);
}

/** 모양만 본다 — 받는 강도는 모델마다 다르고 CLI 가 늘린다(서버 `config::effort_ok` 와 같은 규칙) */
export function effortOk(s: string): boolean {
  return /^[a-z]{0,16}$/.test(s);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export function cliShort(cli: RoleCli | null): string {
  return cli === "codex" ? "Codex" : cli === "claude" ? "Claude" : cli === "agy" ? "Antigravity" : "?";
}
