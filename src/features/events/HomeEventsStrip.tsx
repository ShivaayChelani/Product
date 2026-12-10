/**
 * Home — compact live events strip.
 *
 * Implements production design for live events and professional empty state
 * matching the PalSafar home design system.
 */
import React, { memo, useCallback } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import Svg, { Path, Rect, G } from 'react-native-svg';
import type { CommunityEvent } from '../../services/api/events';
import { useFeaturedEvents } from './hooks';
import {
  EventCard,
  EVENT_COLORS,
  EVENT_STRIP_CARD_GAP,
  EVENT_STRIP_CARD_WIDTH,
} from './EventCard';

const STRIP_LIMIT = 6;

type Props = {
  onOpenEvent: (eventIdOrSlug: string) => void;
  onViewAll: () => void;
  onViewMap?: () => void;
  edgePadding?: number;
  /** Current GPS fix; lets the strip fall back to radius search when there is
   *  no curated event so "Events Near You" stays true to its name. */
  latitude?: number | null;
  longitude?: number | null;
};

/**
 * Vector calendar illustration aligned with the warm charcoal/cream Home palette.
 */
function EmptyCalendarIllustration() {
  return (
    <View style={styles.calendarWrap}>
      <Svg width={64} height={60} viewBox="0 0 64 60" fill="none">
        {/* Calendar Body */}
        <Rect
          x="10"
          y="10"
          width="40"
          height="38"
          rx="8"
          fill="#FFFFFF"
          stroke="#111111"
          strokeWidth="2.4"
        />

        {/* Top Header Bar */}
        <Path
          d="M10 18C10 13.5817 13.5817 10 18 10H42C46.4183 10 50 13.5817 50 18V21H10V18Z"
          fill="#111111"
        />

        {/* Binder Clips / Rings */}
        <Rect x="18" y="5" width="4" height="9" rx="2" fill="#6B5B4E" />
        <Rect x="38" y="5" width="4" height="9" rx="2" fill="#6B5B4E" />

        {/* Date Grid Cells (3x2) */}
        <G fill="#E2E0DB">
          <Rect x="16" y="26" width="5" height="5" rx="1.5" />
          <Rect x="25" y="26" width="5" height="5" rx="1.5" />
          <Rect x="34" y="26" width="5" height="5" rx="1.5" />

          <Rect x="16" y="34" width="5" height="5" rx="1.5" />
          <Rect x="25" y="34" width="5" height="5" rx="1.5" />
          <Rect x="34" y="34" width="5" height="5" rx="1.5" />
        </G>

        {/* Subtle Accent Rays on Top Right */}
        <Path
          d="M54 13L60 9"
          stroke="#6B5B4E"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <Path
          d="M55 20L61 21"
          stroke="#6B5B4E"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

/**
 * Soft warm sand landscape tree & rolling hill decoration at bottom of card
 */
function LandscapeTreeDecoration() {
  return (
    <View style={styles.landscapeContainer} pointerEvents="none">
      <Svg width="100%" height={38} viewBox="0 0 340 38" preserveAspectRatio="none">
        {/* Rolling Hills Base */}
        <Path
          d="M0 38 L0 24 C50 14 110 32 170 20 C230 10 290 28 340 18 L340 38 Z"
          fill="#EFECE4"
        />
        <Path
          d="M0 38 L0 28 C60 20 120 34 180 24 C240 16 300 30 340 22 L340 38 Z"
          fill="#E7E3D9"
        />

        {/* Left Side Trees */}
        <Path d="M26 28 L23 28 L23 32 L26 32 Z" fill="#9D9589" />
        <Path d="M24.5 12 L18 20 H31 Z" fill="#D4CFC4" />
        <Path d="M24.5 16 L16 25 H33 Z" fill="#D4CFC4" />
        <Path d="M24.5 21 L15 28 H34 Z" fill="#D4CFC4" />

        <Path d="M42 30 L40 30 L40 34 L42 34 Z" fill="#9D9589" />
        <Path d="M41 18 L36 24 H46 Z" fill="#DFDBD1" />
        <Path d="M41 22 L34 28 H48 Z" fill="#DFDBD1" />
        <Path d="M41 25 L33 30 H49 Z" fill="#DFDBD1" />

        {/* Right Side Trees */}
        <Path d="M298 30 L296 30 L296 34 L298 34 Z" fill="#9D9589" />
        <Path d="M297 18 L292 24 H302 Z" fill="#DFDBD1" />
        <Path d="M297 22 L290 28 H304 Z" fill="#DFDBD1" />
        <Path d="M297 25 L289 30 H305 Z" fill="#DFDBD1" />

        <Path d="M316 28 L313 28 L313 32 L316 32 Z" fill="#9D9589" />
        <Path d="M314.5 12 L308 20 H321 Z" fill="#D4CFC4" />
        <Path d="M314.5 16 L306 25 H323 Z" fill="#D4CFC4" />
        <Path d="M314.5 21 L305 28 H324 Z" fill="#D4CFC4" />
      </Svg>
    </View>
  );
}

function HomeEventsStripComponent({
  onOpenEvent,
  onViewAll,
  onViewMap: _onViewMap,
  edgePadding = 20,
  latitude,
  longitude,
}: Props) {
  const { events, isLoading, isError, refresh } = useFeaturedEvents(STRIP_LIMIT, {
    latitude,
    longitude,
  });

  const openEvent = useCallback(
    (event: CommunityEvent) => onOpenEvent(event.slug || event.id),
    [onOpenEvent],
  );
  const onRetry = useCallback(() => {
    void refresh();
  }, [refresh]);

  if (isLoading) {
    return (
      <View style={[styles.section, { paddingHorizontal: edgePadding }]}>
        <View style={styles.loadingCard}>
          <ActivityIndicator size="small" color={EVENT_COLORS.accent} />
          <Text style={styles.statusText}>Loading live events…</Text>
        </View>
      </View>
    );
  }

  if (isError) {
    return (
      <View style={[styles.section, { paddingHorizontal: edgePadding }]}>
        <View style={styles.errorCard}>
          <Text style={styles.statusText}>Could not load live events.</Text>
          <TouchableOpacity
            onPress={onRetry}
            style={styles.retryButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (!events.length) {
    return (
      <View style={[styles.section, { paddingHorizontal: edgePadding }]}>
        <View style={styles.headerRow}>
          <View style={styles.badgeRow}>
            <Icon name="calendar" size={18} color="#111111" />
            <Text style={styles.title}>Events Near You</Text>
          </View>
          <TouchableOpacity
            onPress={onViewAll}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Explore events"
          >
            <Text style={styles.viewAll}>Explore Events →</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.emptyCard}>
          <EmptyCalendarIllustration />
          <Text style={styles.emptyHeading}>No Events Right Now</Text>
          <Text style={styles.emptySubtitle}>
            There are no upcoming events in your area.{'\n'}Check back soon for new events!
          </Text>
          <LandscapeTreeDecoration />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.section, { paddingHorizontal: edgePadding }]}>
      <View style={styles.headerRow}>
        <View style={styles.badgeRow}>
          <Icon name="calendar" size={18} color="#111111" />
          <Text style={styles.title}>Events Near You</Text>
        </View>
        <TouchableOpacity
          onPress={onViewAll}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Explore events"
        >
          <Text style={styles.viewAll}>Explore Events →</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={EVENT_STRIP_CARD_WIDTH + EVENT_STRIP_CARD_GAP}
        decelerationRate="fast"
        contentContainerStyle={styles.stripScrollContent}
        accessibilityLabel="Events near you"
      >
        {events.map((event) => (
          <EventCard
            key={event.id || event.slug}
            event={event}
            onPress={openEvent}
            layout="strip"
          />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: 20,
    marginBottom: 24
  },
  stripScrollContent: {
    gap: EVENT_STRIP_CARD_GAP,
    paddingBottom: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    fontWeight: '700',
    color: '#000000',
  },
  viewAll: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6B5B4E',
  },

  // Loading & Error States
  loadingCard: {
    backgroundColor: '#F7F6F1',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E0DB',
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  errorCard: {
    backgroundColor: '#F7F6F1',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E0DB',
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  statusText: {
    color: EVENT_COLORS.textSecondary,
    fontSize: 13,
  },
  retryButton: {
    backgroundColor: '#111111',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // Empty State Card
  emptyCard: {
    backgroundColor: '#F7F6F1',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E0DB',
    paddingTop: 28,
    paddingBottom: 38,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  calendarWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyHeading: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111111',
    textAlign: 'center',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#6B6B6B',
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: 16,
    zIndex: 2,
  },
  landscapeContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 38,
    zIndex: 1,
  },
});

export const HomeEventsStrip = memo(HomeEventsStripComponent);