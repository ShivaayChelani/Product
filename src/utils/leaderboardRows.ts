import type { LeaderboardEntry } from '../services/api/gamification';

export interface VisibleLeaderboardResult {
  /** Top entries starting from Rank #1 (up to `topCount`). */
  topEntries: LeaderboardEntry[];
  /** Nearby entries around the current user when ranked outside `topEntries`. */
  nearbyEntries: LeaderboardEntry[];
  /** True when there is a rank gap between `topEntries` and `nearbyEntries`. */
  hasGap: boolean;
}

/**
 * Build visible leaderboard rows starting from Rank #1 so top leaders are never
 * sliced off by a sliding window around `myRank`. If the signed-in user is ranked
 * outside the top `topCount`, returns `nearbyEntries` with `hasGap` indicating
 * whether a separator should be rendered between the two blocks.
 */
export function buildVisibleLeaderboard(
  leaderboard: LeaderboardEntry[],
  currentUserId?: string | null,
  isGuest: boolean = false,
  topCount: number = 10,
): VisibleLeaderboardResult {
  const sorted = [...leaderboard].sort((a, b) => a.rank - b.rank);
  const topEntries = sorted.slice(0, topCount);

  if (isGuest || !currentUserId) {
    return { topEntries, nearbyEntries: [], hasGap: false };
  }

  const myIndex = sorted.findIndex((item) => item.userId === currentUserId);
  if (myIndex === -1 || myIndex < topCount) {
    return { topEntries, nearbyEntries: [], hasGap: false };
  }

  const nearbyStart = Math.max(topCount, myIndex - 1);
  const nearbyEnd = Math.min(sorted.length, myIndex + 2);
  const nearbyEntries = sorted.slice(nearbyStart, nearbyEnd);

  return {
    topEntries,
    nearbyEntries,
    hasGap: nearbyStart > topCount,
  };
}
