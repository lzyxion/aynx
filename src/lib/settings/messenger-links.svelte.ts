/**
 * 설정 › 알림의 메신저 연결 상태 — 채널 목록(`MessengerSettings`)과 규칙 하위 화면의 잠금(`NotificationsSection` 의 `noChannelOn`)이 함께 쓴다.
 * 하위 화면을 오가면 목록이 다시 마운트되므로 상태는 섹션(`NotificationsSection`)이 쥔 이 객체에 둔다.
 * 봇 상태에는 토큰이 없다(백엔드가 `configured` 하나만 준다).
 */
import { invoke, listen } from "$lib/ipc";
import { stripReason } from "$lib/error-reason";
import type { MessengerChannel } from "$lib/messenger-notify";
import {
  BOT_CHANNELS,
  DUAL_CHANNELS,
  channelConnected,
  dualMode,
  parseBotStatus,
  parseHookStatus,
  type BotChannel,
  type BotStatus,
  type DualChannel,
  type HookStatus,
} from "$lib/settings/messenger-view";

export const MESSENGER_CHANNEL_IDS: readonly MessengerChannel[] = ["discord", "slack", "telegram"];

export class MessengerLinks {
  hooks = $state<Partial<Record<MessengerChannel, HookStatus | null>>>({ discord: null, slack: null });
  bots = $state<Record<BotChannel, BotStatus | null>>({ telegram: null, discord: null, slack: null });
  botErrors = $state<Record<BotChannel, string | null>>({ telegram: null, discord: null, slack: null });
  /** 펼친 채널 칸 — 짝짓기 요청이 오면 그 칸을 펼친다 */
  expanded = $state<MessengerChannel | null>(null);
  /** 설정 색인으로 펼칠 때 전이를 건너뛴다 — 펼친 줄이 그 자리에서 곧바로 재어지게 */
  instant = $state(false);
  /** 늦게 온 답이 새 답을 덮지 않게 */
  #botSeq: Record<BotChannel, number> = { telegram: 0, discord: 0, slack: 0 };

  connected = $derived(
    Object.fromEntries(MESSENGER_CHANNEL_IDS.map((c) => [c, channelConnected(c, this.hooks, this.bots)])) as Record<
      MessengerChannel,
      boolean
    >,
  );
  modes = $derived({
    discord: dualMode(this.hooks.discord ?? null, this.bots.discord),
    slack: dualMode(this.hooks.slack ?? null, this.bots.slack),
  } satisfies Record<DualChannel, ReturnType<typeof dualMode>>);

  expandForIndex(target: MessengerChannel): void {
    if (this.expanded !== target) this.instant = true;
    this.expanded = target;
    requestAnimationFrame(() => requestAnimationFrame(() => (this.instant = false)));
  }

  refreshHook(id: MessengerChannel): void {
    invoke<unknown>("messenger_status", { channel: id })
      .then((s) => (this.hooks[id] = parseHookStatus(s)))
      .catch(() => (this.hooks[id] = { configured: false, via: null }));
  }

  refreshHooks(): void {
    for (const c of DUAL_CHANNELS) this.refreshHook(c);
  }

  async refreshBot(channel: BotChannel): Promise<void> {
    const seq = ++this.#botSeq[channel];
    try {
      const next = parseBotStatus(await invoke<unknown>("messenger_bot_status", { channel }));
      if (seq !== this.#botSeq[channel]) return;
      this.#adoptBot(channel, next);
      this.botErrors[channel] = null;
    } catch (e) {
      if (seq !== this.#botSeq[channel]) return;
      this.botErrors[channel] = stripReason(e instanceof Error ? e.message : String(e));
    }
  }

  /** 몸통이 막 바꾼 봇 상태를 받는다 — 진행 중인 읽기는 버린다 */
  takeBot(channel: BotChannel, next: BotStatus): void {
    this.#botSeq[channel]++;
    this.botErrors[channel] = null;
    this.#adoptBot(channel, next);
  }

  #adoptBot(channel: BotChannel, next: BotStatus | null): void {
    const fresh = !!next?.pending && next.pending.code !== this.bots[channel]?.pending?.code;
    // 봇 토큰이 생기거나 사라지면 백엔드가 웹훅을 지웠을 수 있다 — `via` 를 다시 읽는다
    const tokenFlip = channel !== "telegram" && !!next?.configured !== !!this.bots[channel]?.configured;
    this.bots[channel] = next;
    if (fresh) this.expanded = channel;
    if (tokenFlip) this.refreshHook(channel);
  }

  /** 섹션이 보이는 동안만 봇 상태를 읽고 사건을 듣는다 — `$effect` 안에서 부르고 돌려준 함수로 걷는다. 사건의 `channel` 칸에 기대지 않는다 */
  watchBots(): () => void {
    for (const c of BOT_CHANNELS) void this.refreshBot(c);
    let stopped = false;
    let unlisten: (() => void) | null = null;
    listen("messenger-bot-event", () => {
      for (const c of BOT_CHANNELS) void this.refreshBot(c);
    })
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      stopped = true;
      unlisten?.();
    };
  }
}
