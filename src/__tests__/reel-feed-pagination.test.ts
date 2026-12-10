import {
  REEL_FEED_PAGE_SIZE,
  REEL_FEED_PREFETCH_AT_REMAINING,
  feedOffsetForPage,
  pageFromFeedOffset,
  inferFeedHasMore,
  getBaseReelId,
  appendUniqueReels,
  generateLoopReelBatch,
  shouldPrefetchNextReels,
} from '../components/reels/reelFeedPagination';

describe('reelFeedPagination', () => {
  it('defines page size and prefetch window', () => {
    expect(REEL_FEED_PAGE_SIZE).toBe(20);
    expect(REEL_FEED_PREFETCH_AT_REMAINING).toBe(4);
  });

  it('calculates page offsets correctly', () => {
    expect(feedOffsetForPage(1, 20)).toBe(0);
    expect(feedOffsetForPage(2, 20)).toBe(20);
    expect(feedOffsetForPage(3, 20)).toBe(40);
    expect(feedOffsetForPage(0, 20)).toBe(0);
  });

  it('inverses feed offset to page number', () => {
    expect(pageFromFeedOffset(undefined, 20)).toBe(1);
    expect(pageFromFeedOffset(0, 20)).toBe(1);
    expect(pageFromFeedOffset(20, 20)).toBe(2);
    expect(pageFromFeedOffset(40, 20)).toBe(3);
  });

  it('infers hasMore correctly based on itemCount and pageSize', () => {
    expect(inferFeedHasMore(20, 20)).toBe(true);
    expect(inferFeedHasMore(19, 20)).toBe(false);
    expect(inferFeedHasMore(0, 20)).toBe(false);
  });

  it('strips loop virtual suffix in getBaseReelId', () => {
    expect(getBaseReelId('reel_123')).toBe('reel_123');
    expect(getBaseReelId('reel_123__loop_1_0')).toBe('reel_123');
    expect(getBaseReelId('reel_123__loop_42_9')).toBe('reel_123');
    expect(getBaseReelId('')).toBe('');
    expect(getBaseReelId(null)).toBe('');
  });

  it('appends unique reels without duplicates', () => {
    const prev = [{ id: 'a' }, { id: 'b' }];
    const incoming = [{ id: 'b' }, { id: 'c' }];
    const result = appendUniqueReels(prev, incoming);
    expect(result.map(r => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('generates endless loop batches from master pool', () => {
    const pool = [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }];
    const batch = generateLoopReelBatch(pool, 1, 5);
    expect(batch.length).toBe(5);
    expect(batch[0].id).toBe('r1__loop_1_0');
    expect(batch[1].id).toBe('r2__loop_1_1');
    expect(batch[2].id).toBe('r3__loop_1_2');
    expect(batch[3].id).toBe('r1__loop_1_3');
    expect(batch[4].id).toBe('r2__loop_1_4');

    // Stripping loop suffix recovers base ID
    expect(getBaseReelId(batch[0].id)).toBe('r1');
    expect(getBaseReelId(batch[3].id)).toBe('r1');
  });

  it('returns empty batch when pool is empty', () => {
    expect(generateLoopReelBatch([], 1, 5)).toEqual([]);
  });

  it('triggers prefetch when active index is near the end', () => {
    // feedLength = 20, prefetchAt = 4 -> trigger at activeIndex >= 16
    expect(shouldPrefetchNextReels(15, 20, true, false)).toBe(false);
    expect(shouldPrefetchNextReels(16, 20, true, false)).toBe(true);
    expect(shouldPrefetchNextReels(19, 20, true, false)).toBe(true);

    // If hasMore is false, no prefetch
    expect(shouldPrefetchNextReels(19, 20, false, false)).toBe(false);

    // If busy loading, no prefetch
    expect(shouldPrefetchNextReels(19, 20, true, true)).toBe(false);
  });
});
