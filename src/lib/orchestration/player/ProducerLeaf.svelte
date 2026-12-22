<script lang="ts" module>
  import type { AfterAlbum } from "$lib/app/album-tile.svelte.js";
  /** 같은 잎의 채팅 타일 바꾸기를 겹쳐 보내지 않는다(잎이 다시 그려져도) — 도는 것이 끝나면 그 뒤에 다시 부른다 */
  const afterAlbumBusy = new Map<string, Promise<AfterAlbum>>();
</script>

<script lang="ts">
  // 조정자 채팅 잎 — 채팅 타일 `/swarm`(또는 진행 칸의 [조정자 열기])이 세운 타일이다. 스웜 id 는 잎 명세(`ProducerSpec.runId`).
  // 쓰던 채팅 타일 모습 그대로다(`ProducerChat`) — 아이콘 · 탭 이름도 그 CLI 것이고, 머리줄 오른쪽 헤드폰 하나가 조정자 표지다(누르면 진행 칸).
  // 진행 칸은 ⋯ 메뉴(`runTileMenu` → `runOnMenu`)다. 모드 칩은 입력 칸 아랫줄에 선다 — 사람만 바꾼다(`album_set` · `_widen`).
  // 스웜이 끝나면(완료 · 중지 · 버림) 같은 자리가 저절로 채팅 타일이 된다(`continueAsChat`). 조율만 멈추는 [조정자 끝내기]는 두지 않는다(사용자 결정) — 진행 칸 머리의 ❚❚ · ✕ 가 그 자리다.
  import { untrack } from "svelte";
  import type { PaneSpec } from "$lib/session";
  import { noteProducerSpec } from "$lib/app/orchestration.svelte.js";
  import { observeProducer, openProducer, producerLiveOf, type ProducerTarget } from "$lib/app/producer-chat.svelte.js";
  import { observeProducerComposer } from "$lib/app/producer-attach";
  import { runSummaryOf } from "$lib/app/orch-pulse.svelte.js";
  import { continueAsChat, openAlbumPane } from "$lib/app/album-tile.svelte.js";
  import { setPaneTools } from "$lib/pane/pane-tools.svelte.js";
  import { tileSwapReady } from "$lib/pane/tile-swap";
  import { runOnMenu } from "$lib/browser/menu-runner";
  import ToolbarMenu from "$lib/browser/ToolbarMenu.svelte";
  import type { ToolbarMenuRow } from "$lib/browser/toolbar-tools";
  import type { PaneMenuItem } from "$lib/pane/pane-menu";
  import UiIcon from "$lib/UiIcon.svelte";
  import { invoke, listen, type UnlistenFn } from "$lib/ipc";
  import { showNotice } from "$lib/app/notice";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { RUN_CHANGED_EVENT, runDetail } from "../api";
  import type { AlbumMode, RunDetail } from "../model";
  import { albumEnded } from "../model/producer";
  import { albumModeOf, modeChecked, modeChoices, modeWord } from "../in-tile";
  import { albumChangeBody, albumPermissionFailureKey, albumPermissions, albumWidens } from "../album-permissions";
  import { artistOf } from "../artists";
  import { producerCliOf } from "../config";
  import ProducerChat from "./ProducerChat.svelte";

  let { pane, visible }: { pane: PaneSpec; visible: boolean } = $props();
  /** 서버의 끝난 스웜 유예(`ALBUM_END_GRACE` 600 초)보다 조금 길게 */
  const AFTER_ALBUM_GIVE_UP_MS = 11 * 60_000;
  const NO_EARLIER: readonly string[] = [];
  const spec = $derived(pane.producer ?? null);
  const runId = $derived(spec?.runId ?? null);
  const ended = $derived(albumEnded(runSummaryOf(runId)));
  const chatLive = $derived(spec ? producerLiveOf(spec.chatId) : null);
  /** 출발 채팅 타일의 대화 — 화면이 그 기록을 위에 잇는다 */
  const source = $derived(chatLive?.source ?? spec?.forkFrom?.conv ?? null);
  const target = $derived.by((): ProducerTarget | null => {
    if (!spec?.opened || !runId) return null;
    return { chat: spec.chatId, cli: producerCliOf(spec.cli), model: spec.model, effort: spec.effort,
      studio: spec.studio, conv: spec.conv ?? null, adoptRun: runId };
  });
  // 붙기는 채팅 id 에만 건다 — target 이 대화 id 로 새로 지어질 때 떠났다 다시 붙으면 첫 말 말풍선을 잃고
  // CLI 가 아직 쓰지 않은 기록을 읽어 "그 대화를 찾지 못했습니다" 가 뜬다.
  const chatId = $derived(target?.chat ?? null);
  // 탭을 숨겨 구독이 풀려도 아직 보내지 않은 첨부는 마지막 잎이 닫힐 때까지 둔다.
  $effect(() => {
    if (chatId) return observeProducerComposer({ chat: chatId });
  });
  // 부모 상자 목록이 다시 지어질 때마다 prop 이 새로 읽힌다 — 값으로 걸러야 떠났다 다시 붙지 않는다(다시 붙으면 실시간 상태가 스냅숏으로 되돌아감)
  const shown = $derived(visible);
  $effect(() => {
    if (!shown || !chatId) return;
    const tg = untrack(() => target);
    if (tg) return untrack(() => observeProducer(tg));
  });
  // 서버가 아는 원본을 잎에 적는다 — 서버가 다시 떠 스냅숏이 없어도 기록을 잇게
  $effect(() => {
    const s = chatLive?.source ?? null;
    if (!s) return;
    untrack(() => {
      if (spec && spec.forkFrom?.conv !== s) noteProducerSpec(pane.id, { forkFrom: { agent: producerCliOf(spec.cli), conv: s } });
    });
  });
  function openAlbumBoard() {
    if (runId) openAlbumPane(pane.id, runId);
  }

  // ── 머리줄 · 모드 칩 ──

  let detail = $state<RunDetail | null>(null);
  $effect(() => {
    const id = runId;
    if (!id) {
      detail = null;
      return;
    }
    let alive = true;
    const load = () => runDetail(id).then((d) => alive && (detail = d), () => {});
    void load();
    let un: UnlistenFn | null = null;
    void listen<{ runId?: string }>(RUN_CHANGED_EVENT, (ev) => {
      if (ev.payload?.runId === id) void load();
    })
      .then((f) => {
        if (alive) un = f;
        else f();
      })
      .catch(() => {});
    return () => {
      alive = false;
      un?.();
    };
  });

  const cli = $derived(producerCliOf(spec?.cli));
  const mode = $derived(albumModeOf(detail));
  const live = $derived(!!detail && (detail.state === "running" || detail.state === "paused"));
  const headName = $derived(spec?.studio ? `${spec.studio.split(/[\\/]/).filter(Boolean).pop() ?? spec.studio} · ${artistOf(cli).name}` : null);

  let modeBtn = $state<HTMLButtonElement | null>(null);
  let modeOpen = $state(false);
  let modeBusy = $state(false);
  const modeIcon = (m: typeof mode) => m === "ask" ? "shield-check" : m === "edits" && cli !== "codex" ? "edit" : "zap";
  const modeRows = $derived<ToolbarMenuRow[]>(
    modeChoices(cli).map((m) => ({ key: m, icon: modeIcon(m), label: modeWord(cli, m),
      title: t(`orch.inTile.mode.desc.${cli === "codex" && m !== "ask" ? "codex" : m}`), checked: modeChecked(cli, mode, m), radio: true })),
  );

  function pickMode(key: string): void {
    runOnMenu(() => ({ next: key as AlbumMode, d: detail }), () => (modeOpen = false), (x) => void setMode(x.next, x.d));
  }

  async function setMode(next: AlbumMode, d: RunDetail | null): Promise<void> {
    const album = d?.album;
    if (!d || !album || modeBusy || next === albumModeOf(d)) return;
    const draft = { ...albumPermissions(album), mode: next };
    const widen = albumWidens(album, draft);
    modeBusy = true;
    try {
      await invoke(widen ? "orchestration_album_widen" : "orchestration_album_set", albumChangeBody(d.runId, album, draft, widen, false));
      showNotice(t("orch.inTile.mode.changed", { mode: modeWord(cli, next) }));
    } catch (e) {
      showNotice(t(albumPermissionFailureKey(e)));
    } finally {
      modeBusy = false;
    }
  }

  const menuRows = $derived<PaneMenuItem[]>([{ action: "tool:album-pane", label: t("orch.inTile.menu.pane"), icon: "side-panel" }]);

  function runMenu(key: string): void {
    if (key === "album-pane" && runId) openAlbumPane(pane.id, runId);
  }

  // ── 스웜이 끝나면 같은 자리를 채팅 타일로 ──
  // 서버는 조정자가 턴을 마쳐야 닫고 그때까지 대화를 쥔다(`conversation-in-use` → `busy`) — 사람이 누르지 않으니 여기서 다시 부른다.
  const procLife = $derived(chatLive?.life ?? null);
  $effect(() => {
    if (!ended) return;
    void procLife;
    const id = pane.id;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const started = Date.now();
    const step = async (wait: number) => {
      for (let prev = afterAlbumBusy.get(id); prev; prev = afterAlbumBusy.get(id)) await prev;
      if (!alive) return;
      const run = continueAsChat(id).finally(() => afterAlbumBusy.delete(id));
      afterAlbumBusy.set(id, run);
      const r = await run;
      if (alive && r === "busy" && Date.now() - started < AFTER_ALBUM_GIVE_UP_MS) timer = setTimeout(() => void step(Math.min(wait * 2, 8000)), wait);
    };
    void step(1000);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  });

  $effect(() => {
    return setPaneTools(pane.id, { name: () => headName, tail: headTail, menu: () => menuRows, run: runMenu });
  });
</script>

{#snippet headTail()}
  <!-- 조작이 아니라 정체 표지라 늘 보인다(`data-head-act` 없음) — 누르면 진행 칸 -->
  <button type="button" class="prod-mark" data-producer-tile-mark title={t("orch.inTile.producer")} aria-label={t("orch.inTile.producer")}
    onclick={() => runId && openAlbumPane(pane.id, runId)}><UiIcon name="orchestra" size={16} /></button>
{/snippet}

{#snippet modeChip()}
  {#if detail?.album}
    <button type="button" class="mode-chip" class:accent={mode !== "ask"} data-album-mode-chip={mode} disabled={!live || modeBusy} bind:this={modeBtn}
      aria-haspopup="menu" aria-expanded={modeOpen} title={t("orch.inTile.mode.tip")} onclick={() => (modeOpen = !modeOpen)}
      ><UiIcon name={modeIcon(mode)} size={13} /><span class="mode-word">{modeWord(cli, mode)}</span></button
    >
  {/if}
{/snippet}

<div class="leaf" data-producer-leaf={spec?.chatId ?? ""} data-phase="chat">
  {#if target}
    <ProducerChat {target} {runId} onalbum={openAlbumBoard} {source} earlier={spec?.history ?? NO_EARLIER} {modeChip}
      respec={(p) => { noteProducerSpec(pane.id, p); void openProducer({ ...target!, ...p, conv: null }); }}
      onretune={(p) => noteProducerSpec(pane.id, p)} onready={() => tileSwapReady(pane.id)} />
  {/if}
</div>

{#if modeOpen && modeBtn}
  <ToolbarMenu label={t("orch.inTile.mode.menu")} rows={modeRows} trigger={modeBtn} align="left" onpick={pickMode}
    onclose={(back) => { modeOpen = false; if (back) modeBtn?.focus(); }} />
{/if}

<style>
  /* 긴 기록 줄이 잎 폭을 밀지 않게 */
  .leaf { height: 100%; min-height: 0; display: flex; flex-direction: column; background: var(--tile-inner, var(--bg-panel)); container-type: inline-size; }
  .prod-mark {
    display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; flex: none;
    border: none; border-radius: 999px; background: transparent; color: var(--accent); cursor: pointer;
  }
  .prod-mark:hover { background: var(--control-tile-bg-hover, var(--surface-hover)); }
  .prod-mark:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  /* 채팅 타일 모드 칩(`ChatTileModeChip`)과 같은 판 — 묻는 쪽은 중성 면, 덜 묻는 쪽은 강조 면 */
  .mode-chip {
    position: relative; flex: 0 0.1 auto; min-width: 0; max-width: 180px; height: 24px;
    display: inline-flex; align-items: center; gap: 4px; padding: 0 9px 0 7px;
    font-family: var(--font-ui); font-size: var(--t-xs); font-weight: var(--fw-semibold); white-space: nowrap;
    color: var(--fg-2); background: var(--control-tile-bg); border: none; border-radius: 999px; cursor: pointer;
  }
  .mode-chip :global(svg) { flex: none; }
  .mode-word { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .mode-chip:hover:not(:disabled) { color: var(--fg-1); background: var(--control-tile-bg-hover); }
  .mode-chip.accent { color: var(--on-accent); background: var(--accent); }
  .mode-chip.accent:hover:not(:disabled) { color: var(--on-accent); background: var(--accent-hover, var(--accent)); }
  .mode-chip[aria-expanded="true"] { box-shadow: 0 0 0 1px var(--line); }
  .mode-chip:disabled { opacity: 0.5; cursor: default; }
  .mode-chip:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
</style>
