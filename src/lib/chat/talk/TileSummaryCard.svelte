<script lang="ts">
  import UiIcon from "$lib/UiIcon.svelte";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import type { TileRef } from "$lib/side-chat-room";
  import { revealTile, tileTarget } from "./actions";
  let { tile }: { tile: TileRef } = $props();
  const target = $derived(tileTarget(tile.tileId, tile.tileKind));
</script>

<div class="talk-card">
  <div class="line">
    <UiIcon name={tile.status === "done" ? "check" : "alert-caution"} size={17} />
    <strong class="grow">{tile.tileName}</strong>
    <span class="perm-badge">{t(tile.status === "done" ? "app.talk.done" : "app.talk.failed")}</span>
  </div>
  <div class="actions">
    <button class="btn btn-secondary btn-sm" disabled={!target} onclick={() => target && revealTile(target)}>{t("app.talk.go")}</button>
  </div>
</div>
