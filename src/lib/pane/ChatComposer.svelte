<script lang="ts" module>
  export interface ComposerGate {
    text: string;
    /** 줄을 그리지 않고 막기만(문구는 부르는 쪽이 자리 글로) */
    quiet?: boolean;
  }

  /** 두 줄 상자 윗변의 게이지 — 왼쪽 위 모서리 끝에서 새긴 글(`edge`)의 왼쪽 끝까지가 100% */
  export interface ComposerGauge {
    /** 0–100 · null 이면 선 없이 새긴 글만 */
    pct: number | null;
    tone: "ok" | "warn" | "high";
    /** 압축 직후의 지난 값 */
    dim: boolean;
  }

  export interface ComposerJump {
    /** 기록이 맨 아래가 아니다 */
    away: boolean;
    /** 위로 올려 둔 사이 새 내용이 왔다 */
    unseen: boolean;
    go: () => void;
  }
</script>

<script lang="ts">
  /**
   * 채팅 입력 칸 — IME 조합 중의 Enter 는 보내지 않는다(`pane/composer-keys.ts` 의 `composerEnter`). 글은 이 컴포넌트의 상태에만 있다(저장 · 로그 없음).
   * `leading` 을 주면 두 줄 상자, 없으면 한 줄 알약(프로듀서 채팅)이다.
   * 채팅 타일의 칸은 `ondropdata` 를 주지 않는다 — 놓기는 타일 캔버스가 받아 `app/transfer` 가 칩으로 넣는다.
   * 여기서 받으면 캔버스까지 올라가지 않아 캔버스의 미리보기가 남는다. 주는 곳은 캔버스 밖(사이드 채팅)뿐이다.
   * `voice`(폰)면 빈 칸일 때 보내기 자리에 🎤 — 받은 글은 칸에 넣기만 하고 보내지 않는다 · 포커스도 옮기지 않는다(키보드를 올리지 않게).
   * 두 줄 상자의 윤곽 · 바탕은 SVG 로 그린다(윗변 게이지 · 새긴 글 자리의 끊김 · [맨 아래로] 요람). 재기 전에는 CSS 테두리 · 바탕 그대로다.
   * `.wrap` 은 둘레 풍선들의 자리 기준(`[data-flip-composer] .wrap`)이라 이름 · 크기를 지킨다 — 새긴 글에는 transform 을 주지 않는다(안의 호버 카드가 fixed).
   */
  import { onDestroy, tick, untrack, type Snippet } from "svelte";
  import { Tween, prefersReducedMotion } from "svelte/motion";
  import { cubicOut } from "svelte/easing";
  import UiIcon from "$lib/UiIcon.svelte";
  import { locale, t } from "$lib/i18n/i18n.svelte.js";
  import { toast } from "$lib/toast.svelte.js";
  import { composerEnter } from "$lib/pane/composer-keys";
  import { attachmentsReady, clipboardFiles, type ComposerAttachment } from "$lib/pane/composer-attachments";
  import { FS_DRAG_TYPE } from "$lib/fs-drag";
  import {
    currentVoiceRoute,
    insertHeard,
    showMic,
    startVoice,
    voiceLang,
    watchVoiceRoute,
    type VoiceRoute,
    type VoiceSession,
  } from "$lib/pane/voice-input";

  let {
    onsend,
    inField,
    leading,
    above,
    gate = null,
    busy = false,
    steer = false,
    oninterrupt,
    stopTitle,
    prefill = null,
    onprefilled,
    attachments = [],
    onremove,
    onattach,
    ondropdata,
    placeholder,
    enterNewline = false,
    terminalKeys = false,
    touch = false,
    voice = false,
    disabled = false,
    edge,
    gauge = null,
    jump = null,
    inputEl = $bindable(null),
  }: {
    /** 참이면 보냈다(칸을 비운다) */
    onsend: (text: string) => boolean;
    inField?: Snippet;
    leading?: Snippet;
    above?: Snippet;
    /** 보내기만 막는다 — 칸에 치기는 된다 */
    gate?: ComposerGate | null;
    busy?: boolean;
    /** 채팅 타일만 — 턴 중에도 글이나 첨부를 끼워 넣을 수 있다 */
    steer?: boolean;
    oninterrupt?: () => void;
    /** [중지] 말풍선 — 없으면 기본 문구(채팅 타일과 사이드 채팅은 Esc 표기를 준다) */
    stopTitle?: string;
    /** 번호가 바뀔 때마다 한 번 채우기만 한다(보내지 않는다) */
    prefill?: { text: string; n: number } | null;
    onprefilled?: (n: number) => void;
    placeholder: string;
    attachments?: readonly ComposerAttachment[];
    onremove?: (id: number) => void;
    onattach?: (files: File[]) => void;
    /** 없으면 놓기를 받지 않는다 */
    ondropdata?: (dt: DataTransfer) => void;
    /** 폰: Enter 는 줄바꿈 — 화면 키보드의 Enter 자리도 줄바꿈 모양이어야 한다("보내기" 로 그려 놓고 줄을 바꾸면 거짓말이 된다) */
    enterNewline?: boolean;
    /** 전역 단축키가 이 칸에서도 먹는다(`keybindings` 의 `isTerminalKeysInput`) */
    terminalKeys?: boolean;
    /** 두 줄 상자의 아래 줄 여백을 키운다 — 넓힌 누르는 자리가 글 줄을 덮지 않게 */
    touch?: boolean;
    /** 폰 — 빈 칸이면 보내기 자리에 음성 입력(`pane/voice-input`) */
    voice?: boolean;
    /** 칸까지 끈다(치기도 막는다) — 자리 글이 까닭이다 */
    disabled?: boolean;
    /** 두 줄 상자만 — 윗변 오른쪽, 선을 끊은 자리에 새기는 글 */
    edge?: Snippet;
    gauge?: ComposerGauge | null;
    jump?: ComposerJump | null;
    inputEl?: HTMLTextAreaElement | null;
  } = $props();

  let text = $state("");
  const twoRow = $derived(!!leading);
  /** 한 줄 알약에서 글이 단추 밑으로 가지 않게 */
  let inFieldW = $state(0);
  const MAX_ROWS = 6;
  /** 바뀌면 접힌 줄 수가 달라져 다시 잰다 */
  let fieldW = $state(0);

  /**
   * 높이 style 만 바꾼다 — IME 조합 중에도 글은 건드리지 않는다.
   * 재는 동안 상자 높이를 잠가 둘레의 스크롤(기록)이 끌려가지 않게 하고, 칸 자신의 스크롤 위치는 되돌린다.
   */
  function fit(el: HTMLTextAreaElement): void {
    if (el.clientWidth === 0) return; // 숨은 칸 — 보일 때 폭이 바뀌어 다시 잰다
    const box = el.parentElement;
    const cs = getComputedStyle(el);
    const max = parseFloat(cs.lineHeight) * MAX_ROWS + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const top = el.scrollTop;
    if (box) box.style.height = `${box.offsetHeight}px`;
    // 스크롤바 없는 폭으로 잰다 — 스크롤바가 생겨 좁아진 폭으로 재면 상한 언저리에서 생겼다 사라졌다 할 수 있다
    el.style.overflowY = "hidden";
    el.style.height = "auto";
    const h = el.scrollHeight;
    el.style.height = `${Math.min(h, max)}px`;
    el.style.overflowY = h > max ? "auto" : "hidden";
    if (box) box.style.height = "";
    el.scrollTop = top;
  }

  $effect(() => {
    void text;
    void fieldW;
    const el = inputEl;
    if (el) fit(el);
  });

  let prefilled = 0;
  $effect(() => {
    const p = prefill;
    if (!p || p.n === prefilled) return;
    prefilled = p.n;
    text = untrack(() => text).trim() === "" ? p.text : `${untrack(() => text).replace(/\s+$/, "")}\n\n${p.text}`;
    onprefilled?.(p.n);
    requestAnimationFrame(() => {
      const el = inputEl;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollTop = el.scrollHeight;
    });
  });

  const canSend = $derived((text.trim() !== "" || attachments.length > 0) && attachmentsReady(attachments));
  const steerSend = $derived(busy && steer && (text.trim() !== "" || attachments.length > 0));
  const stopInPlace = $derived(busy && !steerSend);

  let voiceWay = $state<VoiceRoute>(null);
  $effect(() => {
    if (!voice) {
      voiceWay = null;
      return;
    }
    voiceWay = currentVoiceRoute();
    return watchVoiceRoute(() => (voiceWay = currentVoiceRoute()));
  });
  let listening = $state(false);
  let voiceSession: VoiceSession | null = null;
  const micHere = $derived(showMic({ route: voiceWay, text, attachments: attachments.length, stop: stopInPlace, listening }));

  function onMic(): void {
    if (voiceSession) {
      voiceSession.stop();
      return;
    }
    if (!voiceWay) return;
    const s = startVoice(voiceWay, voiceLang(locale()));
    voiceSession = s;
    listening = true;
    void s.result.then((o) => {
      if (voiceSession !== s) return;
      voiceSession = null;
      listening = false;
      if (o.kind === "text") putHeard(o.text);
      else if (o.kind === "fail") toast.error(t(o.why === "denied" ? "pane.flip.composer.voiceDenied" : "pane.flip.composer.voiceUnavailable"));
    });
  }

  function putHeard(heard: string): void {
    const el = inputEl;
    const at = insertHeard(text, el?.selectionStart ?? text.length, el?.selectionEnd ?? text.length, heard);
    text = at.value;
    // 칸에 포커스가 없으면 커서를 옮기지 않는다 — 옮기는 것만으로 키보드를 올리는 브라우저가 있다
    if (el && document.activeElement === el) void tick().then(() => el.setSelectionRange(at.caret, at.caret));
  }

  // ── 두 줄 상자의 윤곽(SVG) ──

  const RADIUS = 20;
  /** 숨긴 CSS 테두리 — SVG 는 테두리 상자(border-box) 좌표로 그린다 */
  const BORDER = 1;
  const DIP = 14;
  const CRADLE_R = 18;
  const CRADLE_W = CRADLE_R + 16;
  const FADE = 6;
  const maskId = $props.id();
  let wrapEl = $state<HTMLElement | null>(null);
  let legendEl = $state<HTMLElement | null>(null);
  let box = $state<{ w: number; h: number; lx: number; lw: number } | null>(null);

  $effect(() => {
    const w = wrapEl;
    const lg = legendEl;
    if (!w || !twoRow || typeof ResizeObserver === "undefined") {
      box = null;
      return;
    }
    const measure = () => {
      box = w.offsetWidth > 0 ? { w: w.offsetWidth, h: w.offsetHeight, lx: lg ? lg.offsetLeft + BORDER : 0, lw: lg?.offsetWidth ?? 0 } : null;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(w);
    if (lg) ro.observe(lg);
    return () => ro.disconnect();
  });

  const dip = new Tween(0, { duration: 220, easing: cubicOut });
  $effect(() => {
    void dip.set(twoRow && jump?.away ? DIP : 0, { duration: prefersReducedMotion.current ? 0 : 220 });
  });

  const shape = $derived.by(() => {
    if (!box) return null;
    const { w, h } = box;
    const e = 0.5;
    const x0 = e;
    const y0 = e;
    const x1 = w - e;
    const y1 = h - e;
    const r = RADIUS - e;
    const legend = box.lw > 0;
    // 요람은 가운데 — 새긴 글과 겹치면 왼쪽으로 비킨다
    const cx = Math.max(x0 + r + CRADLE_W, Math.min(w / 2, legend ? box.lx - 6 - CRADLE_W : w / 2));
    const d = dip.current;
    const top =
      `L ${cx - CRADLE_W} ${y0} C ${cx - CRADLE_W + 9} ${y0} ${cx - CRADLE_R - 2} ${y0 + d} ${cx} ${y0 + d} ` +
      `C ${cx + CRADLE_R + 2} ${y0 + d} ${cx + CRADLE_W - 9} ${y0} ${cx + CRADLE_W} ${y0}`;
    const ring =
      `M ${x0 + r} ${y0} ${top} L ${x1 - r} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y0 + r} L ${x1} ${y1 - r} A ${r} ${r} 0 0 1 ${x1 - r} ${y1} ` +
      `L ${x0 + r} ${y1} A ${r} ${r} 0 0 1 ${x0} ${y1 - r} L ${x0} ${y0 + r} A ${r} ${r} 0 0 1 ${x0 + r} ${y0} Z`;
    return {
      w,
      h,
      ring,
      // 왼쪽 옆변에서 모서리 곡선을 타고 올라온다 — 시작 FADE px 는 투명에서 진해진다(선이 툭 끊겨 시작하지 않게)
      gauge: legend ? `M ${x0} ${y0 + r} A ${r} ${r} 0 0 1 ${x0 + r} ${y0} ${top} L ${box.lx} ${y0}` : null,
      fade: { x1: x0, x2: x0 + r + FADE },
      hole: legend ? { x: box.lx, w: box.lw } : null,
      cx: cx - BORDER,
    };
  });
  const gaugePct = $derived(gauge && gauge.pct !== null && gauge.pct > 0 ? gauge.pct : null);

  function onJump(): void {
    jump?.go();
    if (!touch) inputEl?.focus({ preventScroll: true });
  }

  onDestroy(() => {
    const s = voiceSession;
    voiceSession = null;
    s?.abort();
  });

  function submit(): void {
    if (disabled || !canSend || gate || (busy && !steer)) return;
    if (onsend(text)) text = "";
  }

  function onPaste(ev: ClipboardEvent): void {
    if (!onattach) return;
    const files = clipboardFiles(ev.clipboardData);
    if (files.length === 0) return;
    ev.preventDefault();
    onattach(files);
  }

  const takesDrag = (ev: DragEvent) => {
    const types = ev.dataTransfer?.types;
    return !!ondropdata && !!types && (types.includes("Files") || types.includes(FS_DRAG_TYPE));
  };
  let dragOver = $state(false);

  function onDragOver(ev: DragEvent): void {
    if (!takesDrag(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
    dragOver = true;
  }

  function onDragLeave(ev: DragEvent): void {
    const to = ev.relatedTarget;
    if (to instanceof Node && (ev.currentTarget as Node).contains(to)) return;
    dragOver = false;
  }

  function onDrop(ev: DragEvent): void {
    dragOver = false;
    if (!takesDrag(ev) || !ev.dataTransfer) return;
    ev.preventDefault();
    ev.stopPropagation();
    ondropdata?.(ev.dataTransfer);
    inputEl?.focus({ preventScroll: true });
  }

  const INTERACTIVE = 'button, a, input, textarea, select, label, [role="button"], [tabindex], [contenteditable]';

  /** 두 줄 상자의 빈 자리를 누르면 글 칸으로 — `mousedown` 에서 막아 이미 칸에 있던 커서 · 선택이 그대로 남는다 */
  function onWrapMousedown(ev: MouseEvent): void {
    if (!twoRow || ev.button !== 0) return;
    const target = ev.target;
    const wrap = ev.currentTarget as HTMLElement;
    if (!(target instanceof Element)) return;
    // 판정은 상자 안으로만 — 상자 밖 조상(채팅 독 · 타일 뿌리의 `tabindex="-1"`)에 걸리면 빈 자리를 놓친다
    const hit = target.closest(INTERACTIVE);
    if (hit && hit !== wrap && wrap.contains(hit)) return;
    ev.preventDefault();
    inputEl?.focus({ preventScroll: true });
  }

  function onKeydown(ev: KeyboardEvent): void {
    if (enterNewline) {
      // IME 조합 중의 Enter 는 칸의 것 — `composerEnter` 에 수식 키를 떼고 묻는다
      const mod = ev.ctrlKey || ev.metaKey;
      if (!mod || ev.altKey || ev.shiftKey) return;
      if (composerEnter({ key: ev.key, code: ev.code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, isComposing: ev.isComposing, keyCode: ev.keyCode }) !== "send") return;
      ev.preventDefault();
      submit();
      return;
    }
    const what = composerEnter(ev);
    if (what !== "send") return;
    ev.preventDefault();
    submit();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="composer"
  class:compact={!!inField || !!leading || !!above}
  class:drag-over={dragOver}
  data-flip-composer
  ondragover={onDragOver}
  ondragleave={onDragLeave}
  ondrop={onDrop}
>
  {#if gate && !gate.quiet}
    <div class="gate-line" role="status" data-flip-gate="line">{gate.text}</div>
  {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="wrap" class:two={twoRow} class:drawn={!!shape} bind:this={wrapEl} onmousedown={onWrapMousedown}>
      {#if shape}
        <svg class="shape" width={shape.w} height={shape.h} aria-hidden="true" data-tone={gauge?.tone} data-flip-outline>
          <defs>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="-20" y="-40" width={shape.w + 40} height={shape.h + 60}>
              <rect x="-20" y="-40" width={shape.w + 40} height={shape.h + 60} fill="#fff" />
              {#if shape.hole}<rect x={shape.hole.x} y="-12" width={shape.hole.w} height="24" fill="#000" />{/if}
            </mask>
            <linearGradient id="{maskId}-g" gradientUnits="userSpaceOnUse" x1={shape.fade.x1} y1="0" x2={shape.fade.x2} y2="0">
              <stop offset="0" stop-color="currentColor" stop-opacity="0" />
              <stop offset="1" stop-color="currentColor" />
            </linearGradient>
          </defs>
          <path class="fill" d={shape.ring} />
          <g mask="url(#{maskId})">
            <path class="track" d={shape.ring} />
            {#if shape.gauge && gauge && gaugePct !== null}
              <path
                class="gauge"
                class:dim={gauge.dim}
                data-tone={gauge.tone}
                d={shape.gauge}
                stroke="url(#{maskId}-g)"
                pathLength="100"
                stroke-dasharray="{gaugePct} 100"
                data-flip-gauge={gaugePct}
              />
            {/if}
          </g>
        </svg>
      {/if}
      {#if twoRow && edge}
        <div class="legend" bind:this={legendEl} data-flip-legend>{@render edge()}</div>
      {/if}
      {#if shape && jump && dip.current > 0.5}
        <button
          type="button"
          class="jump"
          class:touch
          style:left="{shape.cx}px"
          style:--k={dip.current / DIP}
          tabindex={jump.away ? undefined : -1}
          data-flip-jump={jump.unseen ? "new" : ""}
          title={t("pane.flip.composer.toBottom")}
          aria-label={t("pane.flip.composer.toBottom")}
          onclick={onJump}
          ><UiIcon name="down" size={16} />{#if jump.unseen}<span class="jump-new" aria-hidden="true"></span>{/if}</button
        >
      {/if}
      {#if above}
        <div class="above" data-flip-above>{@render above()}</div>
      {/if}
      {#if attachments.length > 0}
        <ul class="atts" aria-label={t("pane.flip.composer.attachments")} data-flip-attachments>
          {#each attachments as a (a.id)}
            <li
              class="att"
              class:staging={a.path === null}
              title={a.path === null ? t("pane.flip.composer.attaching") : a.name}
              data-flip-attachment
            >
              {#if a.url}
                <img class="thumb" src={a.url} alt="" />
              {:else}
                <span class="thumb icon" aria-hidden="true"><UiIcon name="file" size={14} /></span>
              {/if}
              <span class="att-name">{a.name}</span>
              {#if onremove}
                <button
                  type="button"
                  class="att-x"
                  data-flip-attachment-remove
                  title={t("pane.flip.composer.attachRemove", { name: a.name })}
                  aria-label={t("pane.flip.composer.attachRemove", { name: a.name })}
                  onclick={() => {
                    onremove(a.id);
                    inputEl?.focus({ preventScroll: true });
                  }}><UiIcon name="close" size={12} /></button
                >
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      <textarea
        class="field"
        bind:this={inputEl}
        bind:value={text}
        bind:clientWidth={fieldW}
        rows="1"
        {placeholder}
        {disabled}
        aria-label={t("pane.flip.composer.aria")}
        spellcheck="false"
        autocomplete="off"
        enterkeyhint={enterNewline ? "enter" : "send"}
        data-flip-input
        data-terminal-keys={terminalKeys ? "" : undefined}
        onkeydown={onKeydown}
        onpaste={onPaste}
        style:padding-right={!twoRow && inField && inFieldW > 0 ? `${46 + inFieldW + 4}px` : undefined}
      ></textarea>
      {#if leading}
        <div class="row" class:touch>
          <div class="leading" data-flip-leading>{@render leading()}</div>
          {#if inField}
            <div class="in-field" data-flip-in-field>{@render inField()}</div>
          {/if}
          {@render sendButton()}
        </div>
      {:else}
        {#if inField}
          <div class="in-field" bind:clientWidth={inFieldW} data-flip-in-field>{@render inField()}</div>
        {/if}
        {@render sendButton()}
      {/if}
    </div>
</div>

{#snippet sendButton()}
  {#if stopInPlace && oninterrupt}
    <button
      type="button"
      class="send stop"
      data-flip-interrupt
      title={stopTitle ?? t("pane.flip.composer.interrupt")}
      aria-label={stopTitle ?? t("pane.flip.composer.interrupt")}
      onclick={() => {
        oninterrupt();
        inputEl?.focus({ preventScroll: true });
      }}><span class="stop-mark" aria-hidden="true"></span></button
    >
  {:else if micHere && !disabled}
    <button
      type="button"
      class="send mic"
      class:listening
      data-flip-voice={listening ? "listening" : ""}
      title={t(listening ? "pane.flip.composer.voiceStop" : "pane.flip.composer.voice")}
      aria-label={t("pane.flip.composer.voice")}
      aria-pressed={listening}
      onclick={onMic}><UiIcon name="mic" size={18} /></button
    >
  {:else}
    {@render upButton()}
  {/if}
{/snippet}

{#snippet upButton()}
  <button
    type="button"
    class="send"
    data-flip-send
    disabled={disabled || !canSend || !!gate}
    title={t("pane.flip.composer.send")}
    aria-label={t("pane.flip.composer.send")}
    onclick={() => {
      submit();
      inputEl?.focus({ preventScroll: true });
    }}><UiIcon name="up" size={16} /></button
  >
{/snippet}

<style>
  /* 기록과 같은 가운데 한 단(760) */
  .composer {
    flex: 0 0 auto;
    box-sizing: border-box;
    width: 100%;
    max-width: calc(760px + 2 * var(--space-5));
    margin: 0 auto;
    padding: var(--space-2) var(--space-5) var(--space-4);
  }

  .wrap {
    position: relative;
    box-sizing: border-box;
    background: var(--surface-field);
    border: 1px solid var(--line-faint);
    border-radius: 22px;
    transition: border-color 120ms ease;
  }

  /* 테두리는 옅게 — 호버 · 포커스는 조금만 짙어진다 */
  .wrap:hover {
    border-color: var(--line);
  }

  .wrap.two {
    border-radius: 20px;
  }

  .wrap:focus-within {
    border-color: color-mix(in srgb, var(--focus-ring) 30%, var(--line));
  }

  .composer.drag-over .wrap {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 35%, transparent);
  }

  /* 윤곽 · 바탕은 SVG 가 — 안의 것은 위치만 주어 SVG 위에 그린다(z-index 없이 · 쌓임 맥락을 만들지 않는다) */
  .wrap.drawn,
  .wrap.drawn:focus-within,
  .composer.drag-over .wrap.drawn {
    background: transparent;
    border-color: transparent;
  }

  .wrap.drawn > :not(.shape, .legend, .jump) {
    position: relative;
  }

  .shape {
    position: absolute;
    left: -1px;
    top: -1px;
    overflow: visible;
    pointer-events: none;
  }

  .shape .fill {
    fill: var(--surface-field);
  }

  .shape .track {
    fill: none;
    stroke: var(--line-faint);
    stroke-width: 1;
    transition: stroke 120ms ease;
  }

  .wrap:hover .shape .track {
    stroke: var(--line);
  }

  .wrap:focus-within .shape .track {
    stroke: color-mix(in srgb, var(--fg) 8%, var(--line));
  }

  .composer.drag-over .shape .track {
    stroke: var(--accent);
    stroke-width: 1.5;
  }

  /* 단계 색은 svg 의 color — defs 안 그라데이션 stop 의 currentColor 는 svg 에서 물려받는다 */
  .shape {
    color: var(--accent);
    transition: color 200ms ease;
  }

  .shape[data-tone="warn"] {
    color: var(--warn);
  }

  .shape[data-tone="high"] {
    color: var(--err);
  }

  .shape .gauge {
    fill: none;
    stroke-width: 2;
    stroke-linecap: round;
    transition:
      stroke-dasharray 420ms cubic-bezier(0.2, 0.7, 0.2, 1);
  }

  .shape .gauge.dim {
    stroke-opacity: 0.5;
  }

  @media (prefers-reduced-motion: reduce) {
    .shape .gauge {
      transition: none;
    }
  }

  /* 가운데가 윗변 선 위 — 선은 SVG 마스크가 이 폭만큼 끊는다 */
  .legend {
    position: absolute;
    top: -9.5px;
    right: 22px;
    height: 18px;
    display: flex;
    align-items: center;
    padding: 0 4px;
  }

  .jump {
    position: absolute;
    top: -0.5px;
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    padding: 0;
    color: var(--fg-1);
    background: var(--surface-raised-solid);
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.3);
    cursor: pointer;
    opacity: var(--k);
    transform: translate(-50%, -50%) translateY(calc((1 - var(--k)) * 12px)) scale(calc(0.75 + 0.25 * var(--k)));
  }

  .jump:hover {
    background: color-mix(in srgb, var(--fg) 8%, var(--surface-raised-solid));
  }

  .jump:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .jump.touch::after {
    content: "";
    position: absolute;
    inset: -8px;
  }

  .jump-new {
    position: absolute;
    top: -1px;
    right: -1px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--surface-raised-solid);
  }

  .atts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin: 0;
    padding: var(--space-2) var(--space-3) 0;
    list-style: none;
  }

  .att {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    max-width: 200px;
    padding: 2px;
    font-size: var(--t-xs);
    color: var(--fg-1);
    background: var(--control-ghost-hover);
    border: 1px solid var(--line);
    border-radius: 8px;
  }

  .att.staging {
    opacity: 0.55;
  }

  .thumb {
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
    object-fit: cover;
    border-radius: 6px;
  }

  .thumb.icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--fg-2);
    background: var(--surface-raised-solid);
  }

  .att-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .att-x {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--fg-2);
    background: transparent;
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  .att-x:hover {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
  }

  /* 오른쪽 여백 = 보내기 원(32) + 둘레(6) + 숨 쉴 틈(8) — 글이 단추 밑으로 가지 않는다 */
  .field {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-height: 42px;
    padding: 10px 46px 10px var(--space-4);
    font-family: var(--font-ui);
    font-size: var(--t-sm);
    line-height: 20px;
    color: var(--fg-1);
    background: transparent;
    border: none;
    border-radius: 22px;
    resize: none;
    outline: none;
    overflow-y: hidden;
  }

  /*
   * 빈 칸 = 위 여백 11 + 20 + 2 = 33 · 아래 줄 41 · 테두리 2 → 76px.
   * 위 11px 는 패딩이 아니라 margin — 패딩이면 스크롤 영역 안이라 스크롤한 글이 상자 위 테두리 바로 밑까지 보인다.
   */
  .wrap.two .field {
    min-height: 22px;
    margin-top: 11px;
    padding: 0 14px 2px;
    border-radius: 0;
  }

  /* 자리가 모자라면 모델 키워드만 줄어든다 */
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 4px 5px 5px;
  }

  /* 넓힌 누르는 자리(`::after` 6~7px)가 글 줄을 덮지 않게 */
  .row.touch {
    padding: 6px;
  }

  .row .leading {
    flex: none;
    height: 32px;
    display: flex;
    align-items: center;
    margin-right: auto;
  }

  .row .in-field {
    flex: 0 1 auto;
    min-width: 0;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-1);
  }

  .row .send {
    position: static;
    flex: none;
  }

  .composer.compact {
    padding: var(--space-2) var(--space-3) var(--space-3);
  }

  /* 좁은 칸에서 둘째 줄이 반쯤 잘려 보이지 않게 */
  .field:disabled {
    cursor: default;
  }

  .field::placeholder {
    color: var(--fg-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .gate-line {
    margin-bottom: var(--space-2);
    font-size: var(--t-xs);
    color: var(--fg-3);
  }

  .wrap:not(.two) .in-field {
    position: absolute;
    right: 43px;
    bottom: 5px;
    height: 32px;
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }

  .in-field:empty {
    display: none;
  }

  /* 칩 줄은 DOM 이 뒤라 윗변에 새긴 계기 글(.legend)을 덮는다 — 빈 자리는 누르기를 흘려 보낸다
     (z-index 로 올리면 계기 안 HoverCard 가 그 쌓임에 갇힌다) */
  .above {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    min-width: 0;
    padding: 6px var(--space-2) 0;
    pointer-events: none;
  }

  .above > :global(*) {
    pointer-events: auto;
  }

  /* 둘레 5px = (알약 안 높이 42 − 원 32) / 2 — 여러 줄이면 마지막 글 줄과 같은 높이 */
  .send {
    position: absolute;
    right: 5px;
    bottom: 5px;
    width: 32px;
    height: 32px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--on-accent, #fff);
    background: var(--accent);
    border: none;
    border-radius: 50%;
    cursor: pointer;
  }

  .send:disabled {
    color: var(--fg-3);
    background: var(--control-ghost-hover);
    cursor: default;
  }

  /* 중지 · 마이크 — 테두리는 옅게, 호버에만 조금 짙게 */
  .send.stop {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
    border: 1px solid var(--line-faint);
  }

  /* 꺼진 ↑ 와 같은 회색 면 + 테두리 — 듣는 중(Web Speech)이면 강조색 테두리 */
  .send.mic {
    color: var(--fg-1);
    background: var(--control-ghost-hover);
    border: 1px solid var(--line-faint);
  }

  .send.stop:hover,
  .send.mic:not(.listening):hover {
    border-color: var(--line-strong);
  }

  .send.mic.listening {
    color: var(--accent);
    border-color: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 30%, transparent);
  }

  .stop-mark {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: currentColor;
  }

  .send:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }
</style>
