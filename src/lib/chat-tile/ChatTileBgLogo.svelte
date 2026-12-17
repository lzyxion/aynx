<script lang="ts">
  /**
   * 백그라운드 작업 동그라미 하나 — 에이전트는 그 채팅 타일 CLI 의 로고(셸로 부른 AI CLI 면 `agentCli`) + 도는 호, 셸은 명령 첫 낱말로 고른 앱 로고(`commandIconName`).
   * 장식이다 — 이름은 감싸는 단추 · 옆 글자가 읽어 준다.
   * 터미널 로고는 어두운 테마에서도 원본 검은 판 그대로 그린다(사람 결정 — 실루엣으로 바꾸지 않는다).
   */
  import AiGlyph from "$lib/AiGlyph.svelte";
  import HostIcon from "$lib/HostIcon.svelte";
  import { iconRef } from "$lib/host-icons";
  import { aiIconName, commandIconName } from "$lib/pane-icons";
  import type { ChatTileCli } from "$lib/session/spec";

  let {
    kind,
    command = null,
    cli,
    agentCli = null,
    size = 20,
  }: {
    kind: string;
    command?: string | null;
    cli: ChatTileCli;
    agentCli?: string | null;
    size?: number;
  } = $props();

  const agent = $derived(kind === "agent");
  const ai = $derived(aiIconName(agentCli ?? cli));
  const glyph = $derived(Math.round(size * 0.62));
  const shellIcon = $derived(agent ? "terminal" : commandIconName(command));
</script>

<span class="av" class:agent style:width="{size}px" style:height="{size}px" style:--arc="var(--agent-{ai ?? 'claude'}-1)" aria-hidden="true">
  {#if agent && ai}
    <AiGlyph name={ai} size={glyph} />
  {:else}
    <HostIcon icon={iconRef(shellIcon)} size={glyph} />
  {/if}
</span>

<style>
  .av {
    position: relative;
    flex: none;
    box-sizing: border-box;
    display: inline-grid;
    place-items: center;
    border-radius: 50%;
    color: var(--fg-2);
    background: var(--surface-field-solid);
  }

  .av.agent {
    background: color-mix(in srgb, var(--arc) 14%, var(--surface-field-solid));
  }

  /* 도는 호 — `BusyRing` 과 같은 결(옅은 바퀴 + 밝은 호 · 0.8s · 24단 = 초당 30번 · app/anim-clock.ts) */
  .av.agent::after {
    content: "";
    position: absolute;
    inset: -2px;
    border-radius: 50%;
    border: 1.5px solid color-mix(in srgb, var(--arc) 28%, transparent);
    border-top-color: var(--arc);
    animation: bg-arc-spin 0.8s steps(24) infinite;
  }

  @keyframes bg-arc-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .av.agent::after {
      animation: none;
    }
  }
</style>
