import type { AddFavoritesResult } from "$lib/favorites";
import { droppedFavorites, type FavoriteDropKind } from "$lib/favorite-drop";
import { addFavorites } from "$lib/favorites.svelte.js";

/** `beforeKey` — 그 칸 앞에 끼운다 · `null` = 맨 뒤 */
export function addDroppedFavorites(
  kind: FavoriteDropKind,
  read: (type: string) => string,
  beforeKey: string | null,
): AddFavoritesResult {
  return addFavorites(droppedFavorites(kind, read), beforeKey);
}
