import { likeReel, unlikeReel } from '../reelService';
import { getBaseReelId } from '../../components/reels/reelFeedPagination';
import type { ReelLikeResult } from './reelLikeState';

export type { ReelLikeSnapshot, ReelLikeResult } from './reelLikeState';
export {
  applyReelLikeResult,
  mergeLikedIds,
  isReelCurrentlyLiked,
} from './reelLikeState';

const pendingReelLikes = new Set<string>();

export function isReelLikePending(reelId: string): boolean {
  return pendingReelLikes.has(getBaseReelId(reelId));
}

/**
 * Toggle like on the server, then report the committed result.
 * Does not update UI. Callers must apply the result only after this resolves.
 */
export async function commitReelLikeToggle(
  reelId: string,
  currentlyLiked: boolean,
  userId: string,
): Promise<ReelLikeResult> {
  const baseId = getBaseReelId(reelId);
  if (!baseId || !userId) {
    throw new Error('Reel like requires a reel id and an authenticated user.');
  }
  if (pendingReelLikes.has(baseId)) {
    throw new Error('Like already in progress.');
  }
  pendingReelLikes.add(baseId);
  try {
    if (currentlyLiked) {
      await unlikeReel(baseId, userId);
      return { isLiked: false, delta: -1 };
    }
    await likeReel(baseId, userId);
    return { isLiked: true, delta: 1 };
  } finally {
    pendingReelLikes.delete(baseId);
  }
}
