import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  StatusBar,
  Modal,
  Pressable,
  Alert,
} from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useUserContext } from '../context/UserContext';
import { Reel } from '../types';
import { getReelsFeed, trackReelView } from '../services/reelService';
import {
  appendUniqueReels,
  feedOffsetForPage,
  generateLoopReelBatch,
  getBaseReelId,
  REEL_FEED_PAGE_SIZE,
  shouldPrefetchNextReels,
} from '../components/reels/reelFeedPagination';
import { commitReelLikeToggle, applyReelLikeResult, mergeLikedIds, isReelCurrentlyLiked } from '../services/reels/reelLike';
import { shareReelAndRecord } from '../services/sharing/shareReel';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ReelFeed } from '../components/reels/ReelFeed';
import { ReelCommentsBottomSheet } from '../components/reels/ReelCommentsBottomSheet';
import { ReelsTopBar } from '../features/travelSocial/components/ReelsTopBar';
import { ReelActionRailPosition } from '../components/reels/reelLayout';
import Icon from 'react-native-vector-icons/Ionicons';
import { DEV_FLAGS } from '../config/devFlags';
import { extractCreatorHandle } from '../utils/creatorHandle';
import { socialApi } from '../services/api/social';
import { REEL_TAG_LABELS } from '../features/travelSocial/reelTags';
import type { RootStackParamList } from '../navigation/types';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { openInternalDirections } from '../features/mapExplore/utils/internalDirections';

const CATEGORIES = ['BUSINESS', 'TRAVEL', 'Following'] as const;
type ReelFilterCategory = (typeof CATEGORIES)[number];

const GOLD = '#111111';

/** Tune action rail vertical position: increase bottomAdjust to move rail up */
const REEL_ACTION_RAIL: ReelActionRailPosition = {
  bottomAdjust: 0,
  right: 14,
};

interface ReelsFeedScreenProps {
  onCreateReel?: () => void;
}

export default function ReelsFeedScreen({ onCreateReel: _onCreateReel }: ReelsFeedScreenProps) {
  const isFocused = useIsFocused();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, setUser, isGuest, onLogout } = useUserContext();

  const [reels, setReels] = useState<Reel[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [activeCategory, setActiveCategory] = useState<ReelFilterCategory>('TRAVEL');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [commentReelId, setCommentReelId] = useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [followingCreatorIds, setFollowingCreatorIds] = useState<string[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  const masterPoolRef = useRef<Reel[]>([]);
  const serverHasMoreRef = useRef(true);
  const loopCycleRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const fetchGenRef = useRef(0);
  const pageRef = useRef(1);
  const hasMoreRef = useRef(true);
  const initialLoadingRef = useRef(false);
  const reelsLengthRef = useRef(0);

  const insets = useSafeAreaInsets();

  const loadFeed = useCallback(async (reset = false, customCategory = activeCategory, customTag = activeTag) => {
    if (!reset && (loadingMoreRef.current || !hasMoreRef.current || initialLoadingRef.current)) return;
    const gen = reset ? ++fetchGenRef.current : fetchGenRef.current;
    if (reset) {
      initialLoadingRef.current = true;
      pageRef.current = 1;
      serverHasMoreRef.current = true;
      loopCycleRef.current = 0;
      hasMoreRef.current = true;
      setPage(1);
      setHasMore(true);
      setLoading(true);
      setLoadingMore(false);
      loadingMoreRef.current = false;
    } else {
      loadingMoreRef.current = true;
      setLoadingMore(true);
    }

    const targetPage = reset ? 1 : pageRef.current;
    try {
      if (serverHasMoreRef.current) {
        const result = await getReelsFeed(
          reset ? undefined : feedOffsetForPage(targetPage),
          REEL_FEED_PAGE_SIZE,
          customCategory,
          undefined,
          customTag || undefined,
        );

        if (fetchGenRef.current !== gen) return;

        const serverItems = result.items || [];
        if (reset) {
          masterPoolRef.current = serverItems;
          serverHasMoreRef.current = result.hasMore && serverItems.length >= REEL_FEED_PAGE_SIZE;
          pageRef.current = 2;

          let initialList = [...serverItems];
          // If server has no more pages (e.g. small catalog), immediately prime with loop batch
          // so the user can swipe continuously without hitting an abrupt end.
          if (!serverHasMoreRef.current && serverItems.length > 0) {
            loopCycleRef.current = 1;
            const loopBatch = generateLoopReelBatch(serverItems, 1, 10);
            initialList = initialList.concat(loopBatch);
          }
          reelsLengthRef.current = initialList.length;
          setReels(initialList);
          hasMoreRef.current = serverItems.length > 0;
          setHasMore(serverItems.length > 0);
          setError(null);
        } else {
          if (serverItems.length > 0) {
            masterPoolRef.current = appendUniqueReels(masterPoolRef.current, serverItems);
            serverHasMoreRef.current = result.hasMore && serverItems.length >= REEL_FEED_PAGE_SIZE;
            pageRef.current = targetPage + 1;
            setReels(prev => {
              const merged = appendUniqueReels(prev, serverItems);
              reelsLengthRef.current = merged.length;
              return merged;
            });
            hasMoreRef.current = true;
            setHasMore(true);
          } else {
            // Server catalog exhausted — seamlessly generate next loop batch
            serverHasMoreRef.current = false;
            if (masterPoolRef.current.length > 0) {
              loopCycleRef.current += 1;
              const loopBatch = generateLoopReelBatch(masterPoolRef.current, loopCycleRef.current, 10);
              setReels(prev => {
                const next = prev.concat(loopBatch);
                reelsLengthRef.current = next.length;
                return next;
              });
              hasMoreRef.current = true;
              setHasMore(true);
            } else {
              hasMoreRef.current = false;
              setHasMore(false);
            }
          }
        }
      } else {
        // Endless loop generation for unlimited swiping
        if (fetchGenRef.current !== gen) return;
        if (masterPoolRef.current.length > 0) {
          loopCycleRef.current += 1;
          const loopBatch = generateLoopReelBatch(masterPoolRef.current, loopCycleRef.current, 10);
          setReels(prev => {
            const next = prev.concat(loopBatch);
            reelsLengthRef.current = next.length;
            return next;
          });
          hasMoreRef.current = true;
          setHasMore(true);
        } else {
          hasMoreRef.current = false;
          setHasMore(false);
        }
      }
    } catch {
      if (fetchGenRef.current !== gen) return;
      if (reset) setError('Failed to load Moments. Check your connection and try again.');
    } finally {
      if (fetchGenRef.current === gen) {
        if (reset) {
          initialLoadingRef.current = false;
          setLoading(false);
        } else {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      } else if (!reset) {
        loadingMoreRef.current = false;
      }
    }
  }, [activeCategory, activeTag]);

  useEffect(() => {
    loadFeed(true, activeCategory, activeTag);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory, activeTag]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadFeed(true, activeCategory, activeTag);
    setRefreshing(false);
  }, [loadFeed, activeCategory, activeTag]);

  useEffect(() => {
    const fromFeed = reels
      .filter(r => r.isFollowingCreator && r.creator?.id)
      .map(r => r.creator!.id);
    if (fromFeed.length === 0) return;
    setFollowingCreatorIds(prev => [...new Set([...prev, ...fromFeed])]);
  }, [reels]);

  const promptGuestAuth = useCallback((actionName: string) => {
    Alert.alert(
      'Sign In Required',
      `Please sign in to your account to ${actionName}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign In', onPress: () => onLogout() },
      ],
    );
  }, [onLogout]);

  const handleLike = useCallback(async (reelId: string) => {
    if (isGuest || user?.uid === 'guest-user' || !user) {
      promptGuestAuth('like Moments');
      return;
    }
    const baseId = getBaseReelId(reelId);
    const target = reels.find(r => getBaseReelId(r.id) === baseId);
    const currentlyLiked = isReelCurrentlyLiked(baseId, user.likedReels || [], target?.isLiked);
    try {
      const result = await commitReelLikeToggle(baseId, currentlyLiked, user.uid);
      setUser(prev => prev ? {
        ...prev,
        likedReels: mergeLikedIds(prev.likedReels || [], baseId, result.isLiked),
      } : prev);
      setReels(prev => applyReelLikeResult(prev, reelId, result));
    } catch {
      /* UI stays on last confirmed server state */
    }
  }, [user, setUser, isGuest, promptGuestAuth, reels]);

  const handleShare = useCallback(async (reel: Reel) => {
    const baseId = getBaseReelId(reel.id);
    const result = await shareReelAndRecord(reel);
    if (result === 'unavailable') {
      Alert.alert('Unavailable', 'This Moment cannot be shared.');
      return;
    }
    if (result !== 'shared') return;
    setReels(prev => prev.map(r =>
      getBaseReelId(r.id) === baseId ? { ...r, shares: (r.shares || 0) + 1 } : r,
    ));
  }, []);

  /**
 * Route to a vendor reel's business.
 *
 * The coordinate check lives here rather than in `ReelCard` so a vendor without
 * a location yields `null` from the shared helper and simply produces no
 * Direction affordance — `isValidLatLng` rejects `(0,0)`, swapped pairs and
 * out-of-range values, none of which should route a user into the ocean.
 */
  const handleVendorDirections = useCallback((reel: Reel) => {
    const vendor = reel.vendor;
    openInternalDirections({
      navigation,
      destination: {
        latitude: vendor?.latitude,
        longitude: vendor?.longitude,
        label: vendor?.businessName || null,
      },
      context: 'reel_vendor_card',
      initialMapTab: 'vendors',
    });
  }, [navigation]);

  const handleReelViewed = useCallback((reelId: string) => {
    const baseId = getBaseReelId(reelId);
    void trackReelView(baseId).then((recorded) => {
      if (!recorded) return;
      setReels(prev => prev.map(r =>
        getBaseReelId(r.id) === baseId ? { ...r, views: (r.views || 0) + 1 } : r,
      ));
    });
  }, []);

  const handleReport = useCallback(async (reelId: string) => {
    if (isGuest || user?.uid === 'guest-user' || !user) {
      promptGuestAuth('report Moments');
      return;
    }
    const baseId = getBaseReelId(reelId);
    if (!DEV_FLAGS.USE_SERVER_API) {
      Alert.alert('Unavailable', 'Reporting requires a live server connection.');
      return;
    }
    try {
      const { socialApi } = require('../services/api/social') as typeof import('../services/api/social');
      await socialApi.reportReel(baseId, 'Inappropriate content');
      Alert.alert('Reported', 'Thank you. Our team will review this Moment.');
    } catch (err: any) {
      Alert.alert('Could not report', err?.message || 'Please try again later.');
    }
  }, [isGuest, user, promptGuestAuth]);

  const handleFollow = useCallback(async (creatorProfileId: string, currentlyFollowing: boolean) => {
    if (isGuest || user?.uid === 'guest-user' || !user) {
      promptGuestAuth('follow creators');
      return;
    }

    setFollowingCreatorIds(prev => (
      currentlyFollowing
        ? prev.filter(id => id !== creatorProfileId)
        : [...new Set([...prev, creatorProfileId])]
    ));

    if (!DEV_FLAGS.USE_SERVER_API) return;

    try {
      if (currentlyFollowing) await socialApi.unfollowCreator(creatorProfileId);
      else await socialApi.followCreator(creatorProfileId);
    } catch {
      setFollowingCreatorIds(prev => (
        currentlyFollowing
          ? [...new Set([...prev, creatorProfileId])]
          : prev.filter(id => id !== creatorProfileId)
      ));
      Alert.alert('Error', 'Could not update follow status. Please try again.');
    }
  }, [isGuest, user, promptGuestAuth]);

  const handlePressAuthor = useCallback((reel: Reel) => {
    const vendor = reel.vendor;
    const creator = reel.creator;
    // A self-serve vendor reel is projected with creator.id === vendor.id (the
    // server synthesizes the creator object from the vendor row). A creator reel
    // that merely tags a vendor keeps its own creator id, so this still routes
    // to the creator. Routing the vendor reel to CreatorProfile would open a
    // profile that cannot exist (its "username" is the business name).
    if (vendor?.id && (!creator?.id || creator.id === vendor.id)) {
      navigation.navigate('VendorProfile', { vendorId: vendor.id });
      return;
    }
    const username = extractCreatorHandle(creator?.username);
    if (!username) return;
    navigation.navigate('CreatorProfile', { username });
  }, [navigation]);

  const handleCommentAdded = useCallback((reelId: string, newComment: any) => {
    const baseId = getBaseReelId(reelId);
    setReels(prev => prev.map(r => {
      if (getBaseReelId(r.id) === baseId) {
        const existingComments = Array.isArray(r.comments) ? r.comments : [];
        const currentCount = typeof (r as any).commentsCount === 'number'
          ? (r as any).commentsCount
          : existingComments.length;
        return {
          ...r,
          comments: [newComment, ...existingComments],
          commentsCount: currentCount + 1,
        };
      }
      return r;
    }));
  }, []);

  const handleCategorySelect = (cat: ReelFilterCategory) => {
    setCategoryOpen(false);
    if (cat === 'Following' && (isGuest || user?.uid === 'guest-user' || !user)) {
      promptGuestAuth('see Moments from creators you follow');
      return;
    }
    setActiveCategory(cat);
    setActiveTag(null);
  };

  const handleTagSelect = (tag: string) => {
    setCategoryOpen(false);
    setActiveTag(prevTag => (prevTag === tag ? null : tag));
  };

  const topPad = Math.max(insets.top, 44);
  const filterLabel = activeTag ? `#${activeTag}` : activeCategory;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <ReelsTopBar
        paddingTop={topPad}
        variant="feed"
        filterLabel={filterLabel}
        onFilter={() => setCategoryOpen(true)}
      />

      <ReelFeed
        reels={reels}
        loading={loading}
        error={error}
        hasMore={hasMore}
        likedReelIds={Array.from(new Set([
          ...(user?.likedReels || []).map(getBaseReelId),
          ...reels.filter(r => r.isLiked).map(r => getBaseReelId(r.id)),
        ]))}
        followingCreatorIds={followingCreatorIds}
        currentUserId={user?.uid}
        onLoadMore={() => loadFeed(false)}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        onLike={handleLike}
        onComment={reelId => {
          if (isGuest || user?.uid === 'guest-user') {
            promptGuestAuth('comment on Moments');
            return;
          }
          setCommentReelId(getBaseReelId(reelId));
        }}
        onShare={handleShare}
        onFollow={handleFollow}
        onVendorDirections={handleVendorDirections}
        onPressAuthor={handlePressAuthor}
        onReport={handleReport}
        onRetry={() => loadFeed(true)}
        isTabFocused={isFocused}
        onReelViewed={handleReelViewed}
        onActiveIndexChange={(index) => {
          if (shouldPrefetchNextReels(
            index,
            reelsLengthRef.current,
            hasMoreRef.current,
            loadingMoreRef.current || initialLoadingRef.current,
          )) {
            loadFeed(false);
          }
        }}
        actionRailPosition={REEL_ACTION_RAIL}
      />

      <ReelCommentsBottomSheet
        reelId={commentReelId}
        visible={!!commentReelId}
        onClose={() => setCommentReelId(null)}
        onCommentAdded={handleCommentAdded}
      />

      {/* Category picker */}
      <Modal visible={categoryOpen} transparent animationType="fade" onRequestClose={() => setCategoryOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setCategoryOpen(false)}>
          <View style={[styles.categorySheet, { marginTop: topPad + 48 }]}>
            <Text style={styles.sheetTitle}>Filter Moments</Text>
            {CATEGORIES.map(cat => (
              <TouchableOpacity
                key={cat}
                style={[styles.sheetRow, cat === activeCategory && styles.sheetRowActive]}
                onPress={() => handleCategorySelect(cat)}
              >
                <Text style={[styles.sheetRowText, cat === activeCategory && styles.sheetRowTextActive]}>
                  {cat}
                </Text>
                {cat === activeCategory && <Icon name="checkmark" size={18} color={GOLD} />}
              </TouchableOpacity>
            ))}
            <Text style={styles.sheetTagsTitle}>Browse by tag</Text>
            <View style={styles.tagChips}>
              {REEL_TAG_LABELS.map(tag => (
                <TouchableOpacity
                  key={tag}
                  style={[styles.tagChip, activeTag === tag && styles.tagChipActive]}
                  onPress={() => handleTagSelect(tag)}
                >
                  <Text style={[styles.tagChipText, activeTag === tag && styles.tagChipTextActive]}>
                    {tag}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 10,
    gap: 10,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 100,
  },
  backHit: {
    padding: 4,
  },
  topTitle: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '800',
    marginHorizontal: 2,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  cameraBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 40,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  categorySheet: {
    marginHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 8,
    overflow: 'hidden',
  },
  sheetTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#6B6B6B',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  sheetRowActive: {
    backgroundColor: 'rgba(183,121,31,0.1)',
  },
  sheetRowText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000000',
  },
  sheetRowTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
  sheetTagsTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#6B6B6B',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    paddingTop: 4,
  },
  tagChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  tagChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#F7F6F1',
    borderWidth: 1,
    borderColor: '#E5E5EA',
  },
  tagChipActive: {
    backgroundColor: '#E5E5EA',
    borderColor: '#111111',
  },
  tagChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#000000',
  },
  tagChipTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
});
