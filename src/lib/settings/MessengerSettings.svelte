<script lang="ts">
  import { isRemote } from "../ipc";
  import { settings, setMessengerChannel, setMessengerPhoneApp } from "$lib/settings.svelte.js";
  import type { MessengerChannel as ChannelId } from "$lib/messenger-notify";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { Key } from "$lib/i18n/keys";
  import Toggle from "$lib/Toggle.svelte";
  import UiIcon from "$lib/UiIcon.svelte";
  import MessengerChannel from "$lib/settings/MessengerChannel.svelte";
  import MessengerBot from "$lib/settings/MessengerBot.svelte";
  import MessengerDual from "$lib/settings/MessengerDual.svelte";
  import StatusChip from "$lib/settings/StatusChip.svelte";
  import TipName from "$lib/settings/TipName.svelte";
  import {
    accordionEdges,
    channelSwitchLocked,
    dualHead,
    telegramHead,
    type BotChannel,
    type BotStatus,
    type ChannelHead,
  } from "$lib/settings/messenger-view";
  import type { MessengerLinks } from "$lib/settings/messenger-links.svelte.js";
  import { ruleChipParts } from "$lib/settings/notify-view";

  /**
   * 원격 알림 — 소제목 줄의 규칙 칩 · 채널 목록(메신저 셋 + Aynx 폰 앱) (docs/log/2026-11-18-messenger-bridge.md).
   * - 웹훅 URL · 봇 토큰은 비밀이라 설정 파일 밖(백엔드의 채널별 자기 파일)이다 — [저장] · [취소] 와 무관하게 곧바로 쓰인다.
   * - 채널 스위치(`[messenger] <채널>`)는 [저장] 이 쓴다. 채널을 연결하는 순간 그 채널 스위치를 켠다 — 사람이 켠 것과 같다.
   * - 채널 스위치는 그 채널의 다리(메신저에서 AI 타일에 말하기)도 여닫는다 — 원격 창은 켜지 못한다(끄기는 된다 · `remote/deny.rs`).
   *   폰 앱 스위치는 다리가 아니라 원격 창에서도 켠다.
   */
  let {
    links,
    deviceCount,
    onrules,
    rulesBtn = $bindable(null),
  }: {
    links: MessengerLinks;
    /** 페어링한 원격 기기 수(설정 › 원격 접속과 같은 출처) */
    deviceCount: number;
    onrules: () => void;
    rulesBtn?: HTMLButtonElement | null;
  } = $props();

  /** `domId` 는 팔레트 색인의 anchor 다 — 바꾸지 않는다 */
  const CHANNELS: {
    id: ChannelId;
    nameKey: Key;
    domId: string;
    sendId: string;
  }[] = [
    {
      id: "discord",
      nameKey: "settings.messenger.channel.discord",
      domId: "messenger-channel-discord",
      sendId: "messenger-discord",
    },
    {
      id: "slack",
      nameKey: "settings.messenger.channel.slack",
      domId: "messenger-channel-slack",
      sendId: "messenger-slack",
    },
    {
      id: "telegram",
      nameKey: "settings.messenger.channel.telegram",
      domId: "messenger-channel-telegram",
      sendId: "messenger-telegram",
    },
  ];
  /** 폰 앱 줄은 펼치지 않는 넷째 줄이다 — 모서리 판정에만 센다 */
  const ROWS = CHANNELS.length + 1;

  const rules = $derived(settings.messenger);
  const homeOnly = $derived(t("settings.remote.homeOnly"));
  const locked = $derived(
    Object.fromEntries(CHANNELS.map((c) => [c.id, channelSwitchLocked(isRemote, settings.saved.messenger[c.id])])) as Record<
      ChannelId,
      boolean
    >,
  );

  function onConfigured(id: ChannelId, next: boolean) {
    links.hooks[id] = { configured: next, via: next ? "webhook" : null };
    if (next && !locked[id]) setMessengerChannel(id, true);
  }

  function onBotStatus(channel: BotChannel, next: BotStatus, paired: boolean) {
    links.takeBot(channel, next);
    if (paired && !locked[channel]) setMessengerChannel(channel, true);
  }

  function headOf(id: ChannelId): ChannelHead {
    if (id === "telegram") return telegramHead(links.bots.telegram, rules.telegram);
    return dualHead(links.modes[id], links.bots[id], rules[id]);
  }

  const openIndex = $derived(CHANNELS.findIndex((c) => c.id === links.expanded));
  const phoneEdges = $derived(accordionEdges(CHANNELS.length, ROWS, openIndex));
  const chipText = $derived(
    ruleChipParts(rules.when, rules.awayAfterMin)
      .map((p) => (p.n === undefined ? t(p.key) : t(p.key, { n: p.n })))
      .join(" · "),
  );
</script>

<div class="list-head">
  <h4 class="subhead">{t("settings.messenger.heading")}</h4>
  <button
    type="button"
    id="messenger-rules-open"
    class="btn btn-sm btn-secondary rules-open"
    aria-label={`${t("settings.messenger.rules.title")} · ${chipText}`}
    bind:this={rulesBtn}
    onclick={onrules}
  >
    <span>{chipText}</span>
    <UiIcon name="chevron" size={12} />
  </button>
</div>

<div class="slist accordion channels">
  {#each CHANNELS as c, i (c.id)}
    {@const name = t(c.nameKey)}
    {@const edges = accordionEdges(i, ROWS, openIndex)}
    {@const head = headOf(c.id)}
    <MessengerChannel
      channel={c.id}
      {name}
      id={c.domId}
      open={links.expanded === c.id}
      first={edges.first}
      last={edges.last}
      instant={links.instant}
      ontoggle={() => (links.expanded = links.expanded === c.id ? null : c.id)}
      connected={links.connected[c.id]}
      sendId={c.sendId}
      send={rules[c.id]}
      sendLocked={locked[c.id] ? homeOnly : undefined}
      onSendChange={(on) => setMessengerChannel(c.id, on)}
      {head}
      aside={head.aside === "conflict" ? t("settings.messenger.status.conflict") : ""}
    >
      {#if c.id !== "telegram"}
        {@const id = c.id}
        <MessengerDual
          channel={id}
          {name}
          hook={links.hooks[id] ?? null}
          status={links.bots[id]}
          loadError={links.botErrors[id]}
          onstatus={(next, paired) => onBotStatus(id, next, paired)}
          onconfigured={(next) => onConfigured(id, next)}
        />
      {:else}
        <MessengerBot
          channel="telegram"
          {name}
          status={links.bots.telegram}
          loadError={links.botErrors.telegram}
          onstatus={(next, paired) => onBotStatus("telegram", next, paired)}
        />
      {/if}
    </MessengerChannel>
  {/each}

  <div
    class="slist-item phone"
    class:off={!rules.phoneApp}
    class:g-first={phoneEdges.first}
    class:g-last={phoneEdges.last}
    id="messenger-phone-app"
    data-messenger-phone
  >
    <div class="slist-row">
      <span class="slist-lead" aria-hidden="true"><UiIcon name="remote" size={16} /></span>
      <span class="slist-text">
        <span class="slist-title">
          <TipName
            id="messenger-phone-app-name"
            for="messenger-phone"
            label={t("settings.messenger.phone.name")}
            tip={t("settings.messenger.phone.note")}
          />
        </span>
        <span class="slist-sup chip-line" data-messenger-phone-state>
          {#if deviceCount > 0}
            <StatusChip tone="ok">{t("settings.messenger.phone.devices", { n: deviceCount })}</StatusChip>
          {:else}
            <StatusChip tone="off">{t("settings.messenger.status.none")}</StatusChip>
          {/if}
        </span>
      </span>
      <span class="slist-trail">
        <span class="slist-switch">
          <Toggle id="messenger-phone" checked={rules.phoneApp} onchange={setMessengerPhoneApp} />
        </span>
        <span class="slist-chev chev-space" aria-hidden="true"><UiIcon name="chevron-down" size={16} /></span>
      </span>
    </div>
  </div>
</div>

<style>
  .rules-open {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  /* 펼칠 것이 없는 줄 — 눌리는 줄처럼 밝히지 않는다 · 스위치 열은 채널 줄과 맞춘다 */
  .phone .slist-row:hover {
    background-image: none;
  }

  .chev-space {
    visibility: hidden;
  }

  /* 칩 높이를 공용 `.slist-sup` 의 넘침 자르기가 깎지 않게 — `MessengerChannel` 과 같다 */
  .slist-sup.chip-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    overflow: visible;
    white-space: normal;
  }
</style>
