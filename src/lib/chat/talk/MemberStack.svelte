<script lang="ts">
  import ArtistAvatar from "$lib/orchestration/player/ArtistAvatar.svelte";
  import { personaById } from "$lib/app/side-chat-personas.svelte.js";
  import { talk } from "$lib/app/side-chat-rooms.svelte.js";
  import type { Room, RoomMember } from "$lib/side-chat-room";
  import { stackFaces } from "./member-stack";

  let { room, phone }: { room: Room; phone: boolean } = $props();
  const statusOf = (m: RoomMember) => talk.memberStatuses[m.personaId]?.status;
  const active = (m: RoomMember) => statusOf(m) === "running" || statusOf(m) === "permission";
  // 도는 동안은 [중지]가 제목 자리를 나눠 쓴다 — 폰에서는 말하는 얼굴 하나만 남긴다
  const alone = $derived(phone && talk.running);
  const stack = $derived(stackFaces(room.members, active, alone ? 1 : talk.running && room.members.length > 3 ? 2 : 3));
</script>

<span class="stack" data-faces="head">
  {#each stack.faces as m, i (m.chatId)}
    {@const profile = personaById(m.personaId)}
    <span class="face" data-face={m.chatId} data-status={statusOf(m)} class:below-next={i < stack.top} class:below-prev={i > stack.top}>
      <ArtistAvatar cli={profile?.cli ?? m.cli ?? ""} {profile} size={24} />
    </span>
  {/each}
  {#if stack.more && !alone}<span class="more">+{stack.more}</span>{/if}
</span>

<style>
  .stack { --d: 24px; --lap: 7px; display: flex; flex: none; align-items: center; }
  .face { position: relative; display: flex; border-radius: 50%; }
  .face + .face { margin-left: calc(-1 * var(--lap)); }
  /* 겹친 가장자리는 바탕색 테가 아니라 오려낸다 — 독 바탕이 평면 · 유리로 다르고 올리면 색이 바뀐다 */
  .below-next { --at: calc(var(--d) * 1.5 - var(--lap)); }
  .below-prev { --at: calc(var(--d) * -0.5 + var(--lap)); }
  .below-next, .below-prev {
    --cut: calc(var(--d) / 2 + 1.5px);
    mask: radial-gradient(circle at var(--at) 50%, transparent var(--cut), #000 calc(var(--cut) + 0.5px));
  }
  .face[data-status="running"]::after, .face[data-status="permission"]::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 50%;
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .face[data-status="permission"]::after { box-shadow: inset 0 0 0 2px var(--warn); }
  .more { margin-left: 4px; color: var(--fg-2); font-size: var(--t-xs); font-variant-numeric: tabular-nums; }
</style>
