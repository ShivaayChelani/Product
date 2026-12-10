/** Page size for the Moments viewer. 20 ensures a rich, smooth feed buffer. */
export const REEL_FEED_PAGE_SIZE = 20;

/** Start the next request this many items before the end, so swipe never waits. */
export const REEL_FEED_PREFETCH_AT_REMAINING = 4;

export function feedOffsetForPage(page: number, pageSize = REEL_FEED_PAGE_SIZE): number {
  return Math.max(0, (Math.max(1, page) - 1) * pageSize);
}

/** Inverse of how `getReelsFeed` encodes the cursor (`lastDoc` = page * pageSize). */
export function pageFromFeedOffset(offset: unknown, pageSize = REEL_FEED_PAGE_SIZE): number {
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset <= 0) return 1;
  return Math.floor(offset / pageSize) + 1;
}

export function inferFeedHasMore(itemCount: number, pageSize = REEL_FEED_PAGE_SIZE): boolean {
  return itemCount >= pageSize;
}

/** Extracts the real underlying database ID by stripping any virtual loop suffix. */
export function getBaseReelId(id?: string | null): string {
  if (!id || typeof id !== 'string') return '';
  return id.replace(/__loop_.*$/, '');
}

export function appendUniqueReels<T extends { id?: string | null }>(prev: T[], incoming: T[]): T[] {
  if (!incoming.length) return prev;
  const existing = new Set(prev.map((r) => r.id).filter(Boolean) as string[]);
  const extra = incoming.filter((r) => !!r.id && !existing.has(r.id as string));
  if (!extra.length) return prev;
  return prev.concat(extra);
}

/**
 * When the server runs out of unviewed reels (or in smaller catalogs),
 * generates an endless batch from the existing master pool by assigning
 * unique loop IDs so FlashList can scroll infinitely like Instagram/TikTok.
 */
export function generateLoopReelBatch<T extends { id?: string | null }>(
  pool: T[],
  cycleCount: number,
  batchSize = 10,
): T[] {
  if (!pool.length || batchSize <= 0) return [];
  const batch: T[] = [];
  for (let i = 0; i < batchSize; i++) {
    const itemIndex = i % pool.length;
    const baseItem = pool[itemIndex];
    if (!baseItem) continue;
    const baseId = getBaseReelId(baseItem.id);
    batch.push({
      ...baseItem,
      id: `${baseId}__loop_${cycleCount}_${i}`,
    });
  }
  return batch;
}

export function shouldPrefetchNextReels(
  activeIndex: number,
  feedLength: number,
  hasMore: boolean,
  isBusy: boolean,
  remaining = REEL_FEED_PREFETCH_AT_REMAINING,
): boolean {
  if (!hasMore || isBusy || feedLength <= 0) return false;
  if (!Number.isFinite(activeIndex) || activeIndex < 0) return false;
  return activeIndex >= feedLength - remaining;
}
