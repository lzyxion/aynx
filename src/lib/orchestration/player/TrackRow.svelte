<script lang="ts">
  // 진행 칸 트랙 표의 한 줄 — # · 트랙(제목 + 아티스트 · 지금 줄) · 진행(시간 · 턴). 열 폭은 표 머리(`AlbumPane` 의 `.cols`)와 같은 격자다.
  // 상태는 # 칸 그림 하나(`trackMark`)뿐이고, 지금 줄은 트랙 보기 가사의 마지막 줄과 같은 `trackNow` 에서 온다(부르는 쪽이 넘긴다).
  import type { Snippet } from "svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { formatDuration, trackNo, type AttemptView, type TrackRow } from "$lib/orchestration/model";
  import type { TrackMark, TrackNow } from "../pane-track";
  import { artistOf } from "../artists";
  import type { ArtistProfile } from "../artist-form";
  import EqBars from "../EqBars.svelte";
  import ArtistAvatar from "./ArtistAvatar.svelte";

  let {
    row,
    now,
    mark,
    ontoggle,
    onartist,
    profiles = [],
    below,
  }: {
    row: TrackRow;
    now: TrackNow;
    mark: TrackMark;
    profiles?: readonly ArtistProfile[];
    ontoggle: () => void;
    onartist: (attemptId: string) => void;
    /** 줄 바로 아래(줄을 누르는 자리 밖) — 그 트랙의 승인 요청 카드 */
    below?: Snippet;
  } = $props();

  const label = $derived(`${trackNo(row.no)} · ${now.text}`);
  const profileOf = (a: AttemptView) => (a.roleId ? profiles.find((p) => p.id === a.roleId) ?? null : null);
  const nameOf = (a: AttemptView) => profileOf(a)?.name || a.roleName?.trim() || artistOf(a.cli).name;
  const done = $derived(mark === "done");
  const quiet = $derived(mark === "cancel" || done);
  /** ♪ 는 도는 · 사람이 볼 지금 줄에만 */
  const lyric = $derived(now.tone === "run" || now.tone === "warn");

  function pick(e: Event, id: string): void {
    e.stopPropagation();
    onartist(id);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ontoggle();
    }
  }
</script>

<li class="track" data-tone={now.tone} data-track={row.task.id} data-track-no={row.no} data-track-mark={mark}>
  <div class="head" role="button" tabindex="0" title={row.task.goal || row.task.title} onclick={ontoggle} onkeydown={onKey}>
    <span class="no" title={label} aria-label={label}>
      {#if mark === "play"}
        <EqBars state="playing" size={14} />
      {:else if mark === "review"}
        <EqBars state="reviewing" size={14} />
      {:else if mark === "need"}
        <span class="bang" aria-hidden="true">!</span>
      {:else if mark === "done"}
        <UiIcon name="check" size={18} />
      {:else if mark === "halt"}
        <UiIcon name="pause" size={17} />
      {:else if mark === "cancel"}
        <UiIcon name="close" size={16} />
      {:else}
        <span class="num" aria-hidden="true">{row.no}</span>
      {/if}
    </span>

    <span class="main">
      <span class="title" class:quiet={mark === "cancel"}>{row.task.title}</span>
      <span class="sub">
        {#if row.writer || row.judge}
          <span class="faces">
            {#if row.writer}{@const w = row.writer}<button type="button" class="face-btn" data-track-artist={w.id} aria-label={t("orch.track.artist.open", { name: nameOf(w) })}
                onclick={(e) => pick(e, w.id)}><ArtistAvatar cli={w.cli} profile={profileOf(w)} size={18} dim={quiet} /></button
              >{/if}
            {#if row.judge}{@const j = row.judge}<button type="button" class="face-btn" data-track-artist={j.id} aria-label={t("orch.track.artist.open", { name: nameOf(j) })}
                onclick={(e) => pick(e, j.id)}><ArtistAvatar cli={j.cli} profile={profileOf(j)} size={18} /></button
              >{/if}
          </span>
        {/if}
        <span class="sub-text">
          {#if row.writer}<span class="who">{nameOf(row.writer)}</span>{" · "}{/if}<span class="now" data-track-now={now.tone}>{#if lyric}{"♪ "}{/if}{now.text}</span>
        </span>
      </span>
    </span>

    <span class="prog" data-track-progress>
      <span class="time">{row.timeMs === null ? "–" : formatDuration(row.timeMs)}</span>
      {#if row.turnNo > 0}<span class="turn" data-track-turn={row.turnNo}>{t("orch.turn.no", { n: row.turnNo })}</span>{/if}
    </span>
  </div>
  {#if below}<div class="below">{@render below()}</div>{/if}
</li>

<style>
  .track { list-style: none; border-radius: 12px; }
  .head {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) 52px;
    align-items: center;
    gap: 12px;
    padding: 8px 10px;
    border-radius: 12px;
    background: var(--m3-surface-container, var(--surface-hover));
    cursor: pointer;
    outline: none;
  }
  .head:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  .head:focus-visible { box-shadow: inset 0 0 0 2px var(--focus-ring, var(--accent)); }
  .track[data-track-mark="play"] > .head, .track[data-track-mark="review"] > .head { background: color-mix(in srgb, var(--accent) 14%, var(--m3-surface-container, transparent)); }
  /* 사람만 풀 일 — 줄 바탕과 지금 줄 글이 주황 */
  .track[data-tone="warn"] > .head { background: color-mix(in srgb, var(--warn) 18%, var(--m3-surface-container, transparent)); }
  .track[data-track-mark="cancel"] > .head { background: transparent; }
  .no { display: flex; align-items: center; justify-content: center; height: 18px; color: var(--fg-3); }
  .track[data-track-mark="play"] .no { color: var(--accent); }
  .track[data-track-mark="review"] .no { color: var(--tertiary, var(--accent)); }
  .track[data-track-mark="need"] .no { color: var(--warn); }
  .track[data-track-mark="done"] .no { color: var(--ok); }
  .bang { font-weight: 900; font-size: 15px; line-height: 1; }
  .num { font-family: var(--font-mono); font-size: var(--t-sm); }
  .main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .title { font-weight: 700; font-size: 13px; color: var(--fg-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .title.quiet { color: var(--fg-3); }
  .sub { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11.5px; color: var(--fg-2); }
  .faces { display: inline-flex; flex: 0 0 auto; gap: 2px; }
  .face-btn { display: inline-flex; font: inherit; border: 0; padding: 0; background: none; cursor: pointer; border-radius: 50%; }
  .face-btn:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 1px; }
  .sub-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .now { color: var(--fg-3); }
  .track[data-tone="run"] .now { color: var(--accent); }
  .track[data-tone="warn"] .now { color: var(--warn); font-weight: 700; }
  .track[data-tone="ok"] .now { color: var(--ok); }
  .prog { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; font-variant-numeric: tabular-nums; }
  .time { font-family: var(--font-mono); font-size: 12px; color: var(--fg-1); }
  .turn { font-size: 11px; color: var(--fg-3); white-space: nowrap; }
  .below { padding: 2px 0 6px 40px; }
  .below :global(.ask) { margin: 0; }
  /* 진행 칸(`.pane`)이 크기 컨테이너 — 표 머리와 같은 문턱 */
  @container (max-width: 460px) {
    .head { grid-template-columns: 24px minmax(0, 1fr); }
    .prog { display: none; }
    .below { padding-left: 0; }
  }
</style>
