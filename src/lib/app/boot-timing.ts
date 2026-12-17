import { currentWindowLabel } from "$lib/context";

const steps: Record<string, number> = {};

export function bootMark(name: string): void {
  if (typeof name !== "string" || !/^[a-z0-9:-]{1,40}$/.test(name)) return;
  steps[name] = Math.round(performance.now());
  const timing = (globalThis as { __AYNX_TIMING__?: { mark(name: string): void } }).__AYNX_TIMING__;
  if (timing) timing.mark(name);
  else if (name === "boot-done" && currentWindowLabel() === "main") console.info("[boot] steps", { ...steps });
}
