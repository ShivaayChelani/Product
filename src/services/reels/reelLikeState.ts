import { getBaseReelId } from '../../components/reels/reelFeedPagination';

export type ReelLikeSnapshot = {
  id: string;
  likes?: number;
  isLiked?: boolean;
};

export type ReelLikeResult = {
  isLiked: boolean;
  delta: 1 | -1;
};

export function applyReelLikeResult<T extends ReelLikeSnapshot>(
  reels: T[],
  reelId: string,
  result: ReelLikeResult,
): T[] {
  const targetBase = getBaseReelId(reelId);
  return reels.map(r => {
    if (getBaseReelId(r.id) !== targetBase) return r;
    const current = Math.max(0, r.likes ?? 0);
    return {
      ...r,
      isLiked: result.isLiked,
      likes: Math.max(0, current + result.delta),
    };
  });
}

export function mergeLikedIds(
  likedIds: string[],
  reelId: string,
  isLiked: boolean,
): string[] {
  const baseId = getBaseReelId(reelId);
  if (isLiked) {
    const set = new Set(likedIds);
    set.add(baseId);
    set.add(reelId);
    return Array.from(set);
  }
  return likedIds.filter(id => id !== reelId && getBaseReelId(id) !== baseId);
}

export function isReelCurrentlyLiked(
  reelId: string,
  likedIds: string[],
  reelIsLiked?: boolean,
): boolean {
  const baseId = getBaseReelId(reelId);
  return likedIds.includes(reelId) || likedIds.includes(baseId) || !!reelIsLiked;
}
