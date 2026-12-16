import { invoke } from "$lib/ipc";

export interface CodexModels {
  configured: string | null;
  models: string[];
  /** 모델 slug → 받는 추론 단계 · 기본 단계. 옛 서버면 없다 */
  levels?: Record<string, { levels: string[]; default: string | null }>;
}

export async function loadCodexModels(): Promise<CodexModels> {
  try {
    return await invoke<CodexModels>("codex_models");
  } catch {
    return { configured: null, models: [] };
  }
}
