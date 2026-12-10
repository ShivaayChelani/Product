import { buildVisibleLeaderboard } from '../utils/leaderboardRows';
import type { LeaderboardEntry } from '../services/api/gamification';

function makeEntries(count: number): LeaderboardEntry[] {
  return Array.from({ length: count }, (_, idx) => ({
    rank: idx + 1,
    userId: `u${idx + 1}`,
    name: `User ${idx + 1}`,
    palPoints: 1000 - idx * 20,
    roleLabel: 'Traveler',
  }));
}

describe('buildVisibleLeaderboard', () => {
  it('always starts from Rank 1 when current user is Rank 5 (no skipped Rank 1)', () => {
    const entries = makeEntries(15);
    const result = buildVisibleLeaderboard(entries, 'u5', false, 10);

    expect(result.topEntries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(result.nearbyEntries).toEqual([]);
    expect(result.hasGap).toBe(false);
  });

  it('returns top 10 starting from Rank 1 for guest or unranked users', () => {
    const entries = makeEntries(12);
    const guestResult = buildVisibleLeaderboard(entries, null, true, 10);
    expect(guestResult.topEntries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(guestResult.nearbyEntries).toEqual([]);
    expect(guestResult.hasGap).toBe(false);
  });

  it('appends nearby entries without a gap divider when user is at Rank 11 or 12', () => {
    const entries = makeEntries(15);
    const result = buildVisibleLeaderboard(entries, 'u11', false, 10);

    expect(result.topEntries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(result.hasGap).toBe(false);
    expect(result.nearbyEntries.map((e) => e.rank)).toEqual([11, 12]);
  });

  it('sets hasGap=true and includes surrounding window when user is well below Top 10', () => {
    const entries = makeEntries(25);
    const result = buildVisibleLeaderboard(entries, 'u20', false, 10);

    expect(result.topEntries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(result.hasGap).toBe(true);
    expect(result.nearbyEntries.map((e) => e.rank)).toEqual([19, 20, 21]);
  });

  it('sorts unsorted entries by rank ascending before slicing', () => {
    const entries = makeEntries(8).reverse();
    const result = buildVisibleLeaderboard(entries, 'u5', false, 10);

    expect(result.topEntries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
