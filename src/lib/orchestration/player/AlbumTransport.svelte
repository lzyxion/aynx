<script lang="ts">
  // 진행 칸 아래 재생 막대 — 도는 동안(running · paused)은 조작, 중지됨 · 완료에도 남아 그 끝을 말한다. 끝나면 가운데 큰 단추가 ▶|(병합 확인 창) —
  // 완료는 `mergeRow` 판정, 중지됨은 수락돼 통합된 트랙이 하나라도 있으면 켜진다(내보내기 전이면 창의 [병합]이 내보내기부터).
  // 병합한 뒤에는 완료 · 중지됨 모두 왼쪽이 같은 "main에 병합함" 이다(`mergedEnd`).
  // 중지는 확인 창을 거친다 · 프로듀서 끊기는 응답만 끊고 대기열은 보류한다. 종(`needsHuman`)은 모든 상태에서 오른쪽 끝 같은 자리.
  import { t } from "$lib/i18n/i18n.svelte.js";
  import UiIcon from "$lib/UiIcon.svelte";
  import { askConfirm } from "$lib/app/confirm-dialog.svelte.js";
  import { interruptProducer, producerLiveOf } from "$lib/app/producer-chat.svelte.js";
  import { quietRunEnded } from "$lib/app/orch-notice-quiet";
  import { pauseRun, resumeRun, stopRun } from "../api";
  import {
    acceptedForMerge,
    limitReason,
    mergedEnd,
    mergeWhyText,
    needsHuman,
    nowPlaying,
    runActions,
    shortCommit,
    trackNo,
    type AttemptView,
    type MergeRow,
    type RunDetail,
  } from "../model";
  import { artistOf } from "../artists";
  import { lastToolWord } from "../pane-track";
  import type { ArtistProfile } from "../artist-form";
  import ArtistAvatar from "./ArtistAvatar.svelte";
  import EqBars from "../EqBars.svelte";

  let {
    detail,
    now,
    busy,
    producerChat,
    merge,
    profiles = [],
    act,
    onpick,
    onmerge,
  }: {
    detail: RunDetail;
    now: number;
    busy: boolean;
    /** 같은 탭의 연 프로듀서 채팅 — 없으면 ✕ 는 꺼진다 */
    producerChat: string | null;
    /** `mergeRow` — 완료 때 ▶| 의 켜짐 · 까닭 · 중지됨이 이미 병합했는지 */
    merge: MergeRow | null;
    profiles?: readonly ArtistProfile[];
    act: (fn: () => Promise<unknown>) => Promise<void>;
    onpick: (taskId: string, attemptId?: string) => void;
    onmerge: () => void;
  } = $props();

  const phase = $derived(detail.state === "done" ? "done" : detail.state === "running" || detail.state === "paused" ? "live" : "stopped");
  const actions = $derived(runActions(detail.state, detail.coordinatorAttached));
  const playing = $derived(phase === "live" ? nowPlaying(detail) : null);
  const needs = $derived(needsHuman(detail).filter((n) => n.taskId !== null));
  const profileOf = (a: AttemptView) => (a.roleId ? (profiles.find((p) => p.id === a.roleId) ?? null) : null);

  const timing = $derived.by(() => {
    const total = Math.max(1, detail.coordinationDeadlineAt - detail.createdAt);
    const used = Math.min(total, Math.max(0, (detail.endedAt ?? now) - detail.createdAt));
    return { used, total, pct: (used / total) * 100 };
  });
  const workers = $derived({ live: (detail.attempts ?? []).filter((a) => a.state === "running").length, max: detail.limits.maxConcurrentWorkers });
  const reviews = $derived.by(() => {
    const max = detail.limits.maxReviews;
    const left = detail.remaining?.reviews;
    if (typeof max !== "number" || typeof left !== "number" || max <= 0) return null;
    return { used: Math.max(0, max - left), max };
  });
  const canInterrupt = $derived(phase === "live" && producerChat !== null && producerLiveOf(producerChat)?.state.status === "running");

  /** 중지됨 — 누가 멈췄는지는 장부의 `human_stopped`(사람) · 한도 기록으로만 말한다. 둘 다 없으면 제목만 */
  const stopNote = $derived.by(() => {
    if (phase !== "stopped") return null;
    const limit = limitReason(detail, t);
    if (limit) return limit;
    const by = [...(detail.log ?? [])].reverse().find((e) => e.action === "human_stopped");
    return by ? t("orch.bar.stopped.byHuman", { time: clock(Math.max(0, by.at - detail.createdAt)) }) : null;
  });

  /** 완료 — 병합 카드가 하던 말과 판정(`mergeRow`)을 막대 왼쪽 · ▶| 에 옮긴다. 병합한 중지됨도 이 갈래 */
  const done = $derived.by(() => {
    if (phase !== "done" && !(detail.state === "stopped" && mergedEnd(detail))) return null;
    const i = detail.integration;
    const target = i?.baseBranch ?? "main";
    const m = merge ?? { kind: "hidden" as const };
    if (m.kind === "merged") {
      return {
        state: "merged",
        title: t(m.auto ? "orch.bar.done.mergedAuto" : "orch.bar.done.merged", { branch: m.target }),
        sub: m.commit ? t("orch.bar.done.mergedSub", { oid: shortCommit(m.commit) }) : t("orch.merge.done.note"),
        on: false,
        why: t(m.auto ? "orch.bar.done.mergedAuto" : "orch.bar.done.merged", { branch: m.target }),
        commit: m.commit,
      };
    }
    if (m.kind === "hidden") {
      const nothing = !i || i.expectedHead === i.baseCommit;
      const sub = t(nothing ? "orch.bar.done.nothing" : "orch.bar.done.notExported");
      return { state: nothing ? "nothing" : "not-exported", title: t("orch.bar.done.plain"), sub, on: false, why: sub, commit: null };
    }
    const why = m.stop
      ? t("orch.merge.stopped", { why: mergeWhyText(m.stop.reason, m.stop.detail, t) })
      : m.kind === "no-target"
        ? t("orch.merge.noTarget")
        : m.stale
          ? t("orch.integration.exported.stale")
          : null;
    return { state: m.kind, title: t("orch.bar.done.title", { branch: target }), sub: why ?? t("orch.bar.done.sub"), on: m.canMerge, why, commit: null };
  });
  const mergeLabel = $derived(t("orch.bar.merge", { branch: detail.integration?.baseBranch ?? "main" }));
  /** 중지됨 — 수락된 것만 들어간다(병합한 뒤는 `done` 갈래). 멈추는 중(stopping)은 ▶ 자리 그대로 꺼진 채 */
  const stoppedMerge = $derived.by(() => {
    if (detail.state !== "stopped") return null;
    return acceptedForMerge(detail).n > 0 ? { on: true, why: null } : { on: false, why: t("orch.bar.stopped.nothing") };
  });

  function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = String(s % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
  }

  async function stop(): Promise<void> {
    const id = detail.runId;
    let go = false;
    try {
      go = await askConfirm(t("orch.stop.text"), { title: t("orch.stop.title"), kind: "warning", okLabel: t("orch.stop.ok"), cancelLabel: t("orch.stop.cancel"), danger: true });
    } catch {
      return;
    }
    if (!go) return;
    // 사람이 방금 누른 ■ — 멈춤이 서며 오는 끝 사건은 토스트로 띄우지 않는다(진행 칸 머리를 가린다 · 알림 센터에는 남는다)
    quietRunEnded(id);
    await act(() => stopRun(id));
  }

  function focusNeed(): void {
    const first = needs[0];
    if (first?.taskId) onpick(first.taskId);
  }
</script>

<div class="bar" data-album-transport data-run-state={detail.state} data-bar-phase={phase}>
  {#if done}
    <span class="now end" data-bar-done={done.state} title={done.sub}>
      <span class="cover ok" aria-hidden="true"><UiIcon name="check" size={20} /></span>
      <span class="np"><b class="name">{done.title}</b><span class="sub" class:warn={!!done.why && done.state !== "merged" && done.state !== "nothing"}>{done.sub}</span></span>
    </span>
  {:else if phase === "stopped"}
    <span class="now end" data-bar-stopped={stopNote ? "note" : "plain"}>
      <span class="cover" aria-hidden="true"><UiIcon name="stop" size={16} /></span>
      <span class="np"><b class="name">{t("orch.bar.stopped.title")}</b>{#if stopNote}<span class="sub">{stopNote}</span>{/if}</span>
    </span>
  {:else if playing}
    {@const a = playing.attempt}
    {@const toolText = playing.tool ? lastToolWord(playing.tool, t) : null}
    <button type="button" class="now" data-orch-now={a.id} data-orch-now-kind={playing.kind} title={t("orch.bar.now.open", { name: artistOf(a.cli).name })}
      onclick={() => onpick(a.taskId, a.id)}>
      <span class="face"><ArtistAvatar cli={a.cli} profile={profileOf(a)} size={36} square /></span>
      <span class="np">
        <b class="name">{playing.no > 0 ? `${trackNo(playing.no)} ` : ""}{playing.task?.title ?? detail.name}</b>
        <!-- 가운뎃점은 `{" · "}` 로 — 블록 경계의 공백은 Svelte 가 걷는다 -->
        <span class="sub">{artistOf(a.cli).name}{#if a.roleName}{" · "}{a.roleName}{/if}{#if playing.tool}{" · "}{#if toolText}{toolText}{:else}<span class="mono" data-orch-now-raw>{playing.tool}</span>{/if}{/if}</span>
      </span>
      <EqBars state={playing.kind === "judge" ? "reviewing" : "playing"} size={14} />
    </button>
  {:else}
    <span class="now idle" data-orch-now-idle><span class="sub">{t("orch.bar.idle")}</span></span>
  {/if}

  <div class="ctl">
    <button type="button" class="round" data-orch-bar-action="stop" aria-label={t("orch.bar.stop")} title={t("orch.bar.stop")} disabled={busy || !actions.stop}
      onclick={() => void stop()}><UiIcon name="stop" size={14} /></button>
    {#if done}
      {@const tip = done.state === "merged" ? done.why : done.why ? `${mergeLabel}. ${done.why}` : mergeLabel}
      <button type="button" class="round main merge" class:glow={done.on} data-orch-bar-action="merge" data-run-action="merge" aria-label={done.state === "merged" ? done.why : mergeLabel}
        title={tip} disabled={busy || !done.on} onclick={onmerge}><UiIcon name="skip-next" size={20} filled /></button>
    {:else if stoppedMerge}
      <button type="button" class="round main merge" class:glow={stoppedMerge.on} data-orch-bar-action="merge" data-run-action="merge" aria-label={stoppedMerge.why ?? mergeLabel}
        title={stoppedMerge.why ?? mergeLabel} disabled={busy || !stoppedMerge.on} onclick={onmerge}><UiIcon name="skip-next" size={20} filled /></button>
    {:else if phase === "stopped" || actions.resume}
      <button type="button" class="round main" data-orch-bar-action="resume" aria-label={t("orch.btn.resume")}
        title={actions.resumeBlocked ? t("orch.btn.resume.noCoordinator") : t("orch.btn.resume")} disabled={busy || !actions.resume || actions.resumeBlocked}
        onclick={() => void act(() => resumeRun(detail.runId))}><UiIcon name="play" size={18} filled /></button>
    {:else}
      <button type="button" class="round main" data-orch-bar-action="pause" aria-label={t("orch.btn.pause")} title={t("orch.btn.pause")} disabled={busy || !actions.pause}
        onclick={() => void act(() => pauseRun(detail.runId))}><UiIcon name="pause" size={18} filled /></button>
    {/if}
    <button type="button" class="round" data-orch-bar-action="interrupt" aria-label={t("orch.bar.interrupt")} title={t("orch.bar.interrupt")} disabled={!canInterrupt}
      onclick={() => producerChat && void interruptProducer(producerChat, false)}><UiIcon name="close" size={14} /></button>
  </div>

  <div class="rt">
    <span class="count" data-orch-bar-workers>{t("orch.bar.workers", { n: workers.live, max: workers.max })}</span>
    {#if reviews}<span class="count" data-orch-bar-reviews>{t("orch.bar.reviews", { n: reviews.used, max: reviews.max })}</span>{/if}
    <!-- 없음일 때도 툴팁이 뜨게 `disabled` 대신 `aria-disabled` -->
    <button type="button" class="bell" class:has={needs.length > 0} data-orch-bar-needs={needs.length}
      aria-label={needs.length > 0 ? t("orch.bar.needs", { n: needs.length }) : t("orch.bar.needs.none")}
      title={needs.length > 0 ? t("orch.bar.needs", { n: needs.length }) : t("orch.bar.needs.none")}
      aria-disabled={needs.length === 0 ? "true" : undefined} onclick={focusNeed}>
      <UiIcon name="bell" size={17} />
      {#if needs.length > 0}<span class="badge">{needs.length}</span>{/if}
    </button>
  </div>

  <div class="time" class:still={phase !== "live"} title={t("orch.bar.time")} data-orch-bar-time>
    <span>{clock(timing.used)}</span>
    <span class="track" aria-hidden="true"><span class="fill" style:width="{timing.pct}%"></span></span>
    <span class="muted">{clock(timing.total)}</span>
  </div>
</div>

<style>
  .bar {
    flex: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 6px 12px;
    padding: 10px 14px 8px;
    border-top: 1px solid var(--line);
    background: var(--m3-surface-container-low, var(--bg-panel));
    font-size: 12px;
  }
  .now { display: flex; align-items: center; gap: 9px; min-width: 0; padding: 2px 6px 2px 2px; border: 0; border-radius: 10px; background: transparent; color: inherit; font: inherit; text-align: left; }
  button.now { cursor: pointer; }
  button.now:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  button.now:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); }
  .now > :global(.eq) { color: var(--accent); }
  .face { display: inline-flex; flex: none; }
  .cover { flex: none; width: 36px; height: 36px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
    background: var(--control-bg, var(--surface-hover)); color: var(--fg-3); }
  .cover.ok { background: var(--ok-soft); color: var(--ok); }
  .np { display: flex; flex-direction: column; min-width: 0; }
  .name { font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { color: var(--fg-2); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub.warn { color: var(--warn); }
  /* 끝난 막대의 왼쪽 글은 좁은 칸(517px)에서 잘렸다 — 제목 · 둘째 줄 모두 두 줄까지 내린다 */
  .end .name, .end .sub { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; line-height: 1.3;
    word-break: keep-all; overflow-wrap: anywhere; }
  .idle .sub { color: var(--fg-3); }
  .mono { font-family: var(--font-mono); }
  .ctl { display: flex; align-items: center; gap: 8px; }
  .round { width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
    background: var(--control-bg, var(--surface-hover)); color: var(--fg-1); }
  .round.main { width: 38px; height: 38px; background: var(--fg-1); color: var(--surface-raised-solid, var(--bg)); }
  .round.main.merge { background: var(--accent); color: var(--on-accent, var(--bg-panel)); }
  .round.main.merge.glow:not(:disabled) { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent); }
  .round:disabled { opacity: 0.4; cursor: default; }
  .round:not(:disabled):hover { filter: brightness(1.15); }
  .round:focus-visible, .bell:focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }
  .rt { display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; color: var(--fg-2); }
  .count { white-space: nowrap; font-size: 11.5px; }
  .bell { position: relative; flex: none; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 50%;
    background: transparent; color: var(--fg-3); }
  .bell[aria-disabled="true"] { cursor: default; opacity: 0.55; }
  .bell.has { color: var(--warn); cursor: pointer; }
  .bell.has:hover { background: var(--control-bg-hover, var(--surface-hover)); }
  .badge { position: absolute; top: -1px; right: -2px; min-width: 15px; height: 15px; padding: 0 3px; box-sizing: border-box; border-radius: 999px; background: var(--warn);
    color: var(--on-warn, var(--bg)); font-size: 10px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .time { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; font-family: var(--font-mono); font-size: 11px; color: var(--fg-2); font-variant-numeric: tabular-nums; }
  .muted { color: var(--fg-3); }
  .track { flex: 1; height: 3px; border-radius: 999px; background: var(--control-track, var(--line)); overflow: hidden; }
  .fill { display: block; height: 100%; border-radius: 999px; background: var(--accent); }
  /* 끝난 앨범의 시간은 멈춘 자리에서 회색 */
  .time.still .fill { background: var(--fg-3); }
  /* 진행 칸(`.pane`)이 크기 컨테이너 — 좁으면 계기 글자를 걷고 종만 남긴다 */
  @container (max-width: 460px) {
    .count { display: none; }
    .bar { grid-template-columns: minmax(0, 1fr) auto auto; }
  }
</style>
