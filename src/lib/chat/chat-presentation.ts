export type Dot = "running" | "permission" | "finished" | null;

export function mostUrgentDot(dots: readonly Dot[]): Dot {
  if (dots.includes("permission")) return "permission";
  if (dots.includes("finished")) return "finished";
  return dots.includes("running") ? "running" : null;
}
