<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";
  import UiIcon from "$lib/UiIcon.svelte";

  /**
   * 지난 대화를 여는 단추 하나(터미널 · 채팅 · 타일로 가기) — 줄 단추(`ConvoRowActions`)와 기록 보기 창이 같이 쓴다.
   * 아이콘 + 글자, Enter 로 열리는 길은 강조색(사용자 결정 A안). 이름은 글자가 걷혀도 늘 `aria-label` · 말풍선에 있다.
   * 좁은 목록에서는 글자를 걷고 아이콘만 — 판정은 기기가 아니라 둘러싼 `convo-list` 컨테이너의 폭이다(폰 · 좁은 타일 · 좁은 팝업이 같은 규칙).
   * 문턱 440px = 글자 단추 둘이 서도 제목이 한글 12자(135px) + 가장 긴 알약("밖에서 열림")만큼 남는 폭 — 글자 단추 줄은 제목 밖에 214px 를 쓴다(2026-12-01 잼).
   */
  let {
    kind,
    primary = false,
    text,
    ...rest
  }: {
    kind: "terminal" | "chat" | "goto";
    primary?: boolean;
    /** 보이는 글자 — 이름(`aria-label`)은 `rest` 로 받는다 */
    text: string;
  } & HTMLButtonAttributes = $props();

  const ICON = { terminal: "terminal", chat: "chat", goto: "arrow-right" } as const;
</script>

<button type="button" class="btn {primary ? 'btn-primary' : 'btn-secondary'} btn-sm open" {...rest}
  ><UiIcon name={ICON[kind]} size={14} /><span class="txt">{text}</span></button
>

<style>
  .open {
    flex: 0 0 auto;
  }

  @container convo-list (max-width: 439px) {
    .open {
      width: 26px;
      padding: 0;
    }

    .txt {
      display: none;
    }
  }
</style>
