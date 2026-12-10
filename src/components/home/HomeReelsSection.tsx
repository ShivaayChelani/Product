import React, { useState, useEffect, memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Image,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/Ionicons';
import { getReelsFeed, getReelThumbnail } from '../../services/reelService';
import type { Reel } from '../../types';

const FALLBACK_REELS: Partial<Reel>[] = [
  {
    id: 'f-reel-1',
    title: 'Sunset boat ride at Bhedaghat Marble Rocks 🌅',
    description: 'Cruising through towering white marble canyons on river Narmada.',
    thumbnail: 'https://images.unsplash.com/photo-1544644181-1484b3fdfc62?w=500&q=80',
    likes: 1420,
    creator: { id: 'c1', username: 'aarav_travel', avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100', verified: true, userId: 'u1' },
  },
  {
    id: 'f-reel-2',
    title: 'Evening Aarti at Yamuna Riverfront Vrindavan ✨',
    description: 'Devotion, diyas, and temple bells echoing across the sacred ghats.',
    thumbnail: 'https://images.unsplash.com/photo-1595815771614-ade9d652a65d?w=500&q=80',
    likes: 2380,
    creator: { id: 'c2', username: 'sneha_patel', avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=100', verified: true, userId: 'u2' },
  },
  {
    id: 'f-reel-3',
    title: 'Hidden secret waterfall hike deep in Pachmarhi 🌿',
    description: 'Steep jungle trek leading to pristine emerald pools.',
    thumbnail: 'https://images.unsplash.com/photo-1432405972618-c60b0225b8f9?w=500&q=80',
    likes: 980,
    creator: { id: 'c3', username: 'rahul_explorer', avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=100', verified: false, userId: 'u3' },
  },
  {
    id: 'f-reel-4',
    title: 'Best street food in Old City bazaar — must try! 🍛',
    description: 'Crispy kachoris, jalebis, and sizzling chaat.',
    thumbnail: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?w=500&q=80',
    likes: 3120,
    creator: { id: 'c4', username: 'foodie_trail', avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100', verified: true, userId: 'u4' },
  },
];

type Props = {
  onSelectReel?: (reelId: string) => void;
  onViewAll?: () => void;
  onOpenReel?: (reelId: string) => void;
  onViewAllReels?: () => void;
};

export const HomeReelsSection = memo(function HomeReelsSection({
  onSelectReel,
  onViewAll,
  onOpenReel,
  onViewAllReels,
}: Props) {
  const [reels, setReels] = useState<Reel[]>([]);

  useEffect(() => {
    let cancelled = false;
    getReelsFeed(1, 6, 'TRAVEL')
      .then((feed) => {
        if (!cancelled && feed?.items && feed.items.length > 0) {
          setReels(feed.items);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePressReel = (id: string) => {
    onSelectReel?.(id);
    onOpenReel?.(id);
  };

  const handlePressViewAll = () => {
    onViewAll?.();
    onViewAllReels?.();
  };

  const displayList = reels.length > 0 ? reels : (FALLBACK_REELS as Reel[]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Icon name="videocam" size={18} color="#E0245E" />
          <Text style={styles.title}>Trending Travel Stories</Text>
        </View>
        <TouchableOpacity onPress={handlePressViewAll}>
          <Text style={styles.viewAll}>Watch all →</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {displayList.map((reel, idx) => {
          const thumb = getReelThumbnail(reel) || (reel as any).thumbnail || '';
          const creatorName = reel.creator?.username || 'PalSafar Creator';
          const likes = reel.likes || (idx + 1) * 350;

          return (
            <TouchableOpacity
              key={reel.id || idx}
              style={styles.card}
              onPress={() => handlePressReel(reel.id)}
              activeOpacity={0.9}
            >
              {thumb ? (
                <Image source={{ uri: thumb }} style={styles.image} resizeMode="cover" />
              ) : (
                <View style={[styles.image, { backgroundColor: '#1E2430' }]} />
              )}
              <LinearGradient
                colors={['rgba(0,0,0,0.3)', 'transparent', 'rgba(0,0,0,0.85)']}
                style={styles.gradient}
              />

              <View style={styles.playIconCircle}>
                <Icon name="play" size={14} color="#FFFFFF" style={{ marginLeft: 2 }} />
              </View>

              <View style={styles.bottomContent}>
                <Text style={styles.caption} numberOfLines={2}>
                  {reel.title || reel.description || 'Exploring India with PalSafar ✨'}
                </Text>
                <View style={styles.metaRow}>
                  <Text style={styles.creatorName} numberOfLines={1}>
                    @{creatorName.toLowerCase().replace(/\s+/g, '')}
                  </Text>
                  <View style={styles.likesRow}>
                    <Icon name="heart" size={11} color="#FF4B4B" />
                    <Text style={styles.likesText}>
                      {likes >= 1000 ? `${(likes / 1000).toFixed(1)}k` : likes}
                    </Text>
                  </View>
                </View>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    marginTop: 24,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
    color: '#000000',
  },
  viewAll: {
    fontSize: 13,
    fontWeight: '600',
    fontFamily: 'Inter-SemiBold',
    color: '#555555',
  },
  scroll: {
    paddingLeft: 20,
    paddingRight: 10,
    gap: 12,
  },
  card: {
    width: 140,
    height: 220,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#2A2724',
    position: 'relative',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 3,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  gradient: {
    ...StyleSheet.absoluteFillObject,
  },
  playIconCircle: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomContent: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 10,
  },
  caption: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter-SemiBold',
    lineHeight: 16,
    marginBottom: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  creatorName: {
    color: '#C7C2BB',
    fontSize: 10,
    fontFamily: 'Inter-Medium',
    flex: 1,
  },
  likesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  likesText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    fontFamily: 'Inter-Bold',
  },
});
