<script lang="ts">
  // 워커 카드는 해당 시도를 열고 @ 단추는 공용 보드의 초안만 바꾼다.
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { ArtistProfile } from "../artist-form";
  import { artistOf } from "../artists";
  import { rosterActivity, swarmRoster, trackNo, type AttemptView, type RunDetail, type WorkerActivity } from "../model";
  import StatusIcon from "../StatusIcon.svelte";
  import ArtistAvatar from "./ArtistAvatar.svelte";

  let { detail, profiles, activity, onpick, onmention }: {
    detail: RunDetail;
    profiles: readonly ArtistProfile[];
    activity: Record<string, WorkerActivity>;
    onpick: (attempt: AttemptView) => void;
    onmention: (token: string) => void;
  } = $props();

  const workers = $derived(swarmRoster(detail, profiles));
</script>

{#if workers.length}
  <ul class="strip" data-swarm-roster aria-label={t("orch.roster.title")}>
    {#each workers as worker (worker.attempt.id)}
      {@const a = worker.attempt}
      {@const name = worker.name || artistOf(a.cli).name}
      {@const status = rosterActivity(worker, activity[a.id], t)}
      <li data-state={worker.icon}>
        <button type="button" class="worker" data-swarm-worker={a.id}
          title={t("orch.track.artist.open", { name })} onclick={() => onpick(a)}>
          <ArtistAvatar cli={a.cli} profile={worker.profile} size={28} />
          <span class="info">
            <span class="line">
              <strong>{name}</strong>
              <span class="badge">{trackNo(worker.taskNo)}</span>
              {#if a.adhoc}<span class="badge">{t("orch.roster.adhoc")}</span>{/if}
              {#if a.workspace === "shared"}<span class="badge shared">{t("orch.roster.shared")}</span>{/if}
            </span>
            <span class="line status" title={status}>
              <StatusIcon icon={worker.icon} size={12} />
              <span>{status}</span>
            </span>
          </span>
        </button>
        {#if worker.token}
          {@const token = worker.token}
          <button type="button" class="mention" data-swarm-mention={token}
            aria-label={t("orch.inTile.mention.add", { name })} title="@{token}" onclick={() => onmention(token)}>@</button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .strip {
    display: flex;
    flex: none;
    min-width: 0;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: thin;
    margin: 0 18px 8px;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    flex: 0 0 196px;
    min-width: 0;
    background: var(--m3-surface-container, var(--surface-hover));
    border-radius: var(--radius-surface-inner);
  }
  li[data-state="playing"], li[data-state="reviewing"] { background: color-mix(in srgb, var(--accent) 12%, var(--m3-surface-container, var(--surface-field))); }
  li[data-state="paused"] { background: color-mix(in srgb, var(--warn) 13%, var(--m3-surface-container, var(--surface-field))); }
  button { font: inherit; border: 0; background: transparent; cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: -2px; }
  .worker {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 9px;
    border-radius: inherit;
    color: var(--fg-1);
    text-align: left;
  }
  .worker:hover { background: var(--surface-hover); }
  .info { flex: 1; min-width: 0; }
  .line { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
  strong, .status span { overflow: hidden; text-overflow: ellipsis; }
  strong { font-size: 12px; }
  .badge {
    font-size: 10px;
    padding: 1px 4px;
    background: var(--surface-hover);
    border-radius: 999px;
    color: var(--fg-2);
    font-variant-numeric: tabular-nums;
  }
  .shared { color: var(--accent); }
  .status { margin-top: 2px; font-size: 11px; color: var(--fg-2); }
  li[data-state="paused"] .status { color: var(--warn); }
  .mention {
    position: absolute;
    bottom: 3px;
    right: 4px;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    background: var(--surface-raised-solid);
    color: var(--accent);
    font-size: 13px;
    font-weight: 700;
  }
  li:has(.mention) .status { padding-right: 19px; }
  .mention:hover { background: var(--accent); color: var(--on-accent); }
  @media (hover: hover) {
    li:not(:hover):not(:focus-within) .mention { opacity: 0; }
  }
  @container (max-width: 460px) {
    .strip { margin-inline: 12px; }
  }
</style>
