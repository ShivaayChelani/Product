import React, { useMemo, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ImageBackground,
  StyleSheet,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/Ionicons';
import { stopDisplayName, type TripPlan, type TripPlanStop } from '../../services/api/trips';
import { BOTTOM_NAV_CLEARANCE } from '../navigation/BottomNavigation';
import { computeTripBudget, formatBudgetApprox } from '../../utils/tripBudget';
import { computeTripPalPoints, formatDurationOnly, formatTravellerGroup, resolveTravellerCount } from '../../utils/tripSummary';
import {
  normalizeTripDays,
  stopListKey,
} from '../../utils/normalizeTripPlan';
import { hasValidImageUrl, APP_IMAGE_HEADERS } from '../../utils/imageUrl';
import { useUserContext } from '../../context/UserContext';
import { ReliableImage } from '../ui/ReliableImage';

const HERO_FALLBACK_IMAGE = require('../../assets/trip-screen-cover.png');

const C = {
  bg: '#F7F6F1', // Warm cream surface matching PalSafar brand
  surface: '#FFFFFF',
  card: '#FFFFFF',
  ink: '#111111',
  text: '#111111',
  textSub: '#4A4640',
  textMuted: '#6B6B6B',
  border: 'rgba(183, 121, 31, 0.16)',
  softNeutral: '#F2F0EA',
  green: '#F2F2F2',
  greenText: '#111111',
  goldPill: 'rgba(183, 121, 31, 0.12)',
  goldText: '#B7791F', // Signature PalSafar warm bronze/gold
  heroGold: '#F5C451', // High-contrast gold for dark hero overlay
  darkBrown: '#111111',
  lightBrown: '#B7791F',
  lineBrown: 'rgba(183, 121, 31, 0.38)',
};

const serif = Platform.OS === 'ios' ? 'Georgia' : 'serif';
const H_PAD = 16;

export type ItineraryTab = 'itinerary' | 'map' | 'budget';

type Props = {
  trip: TripPlan;
  currentDay: number;
  onDayChange: (index: number) => void;
  activeTab: ItineraryTab;
  onTabChange: (tab: ItineraryTab) => void;
  onBack: () => void;
  onEditTrip: () => void;
  onShare: () => void;
  onReviewSave: () => void;
  onViewInsights: () => void;
  onAddDay: () => void;
  onAddPlace: () => void;
  onStopMenu: (stop: TripPlanStop) => void;
  onToggleBookmark: (stop: TripPlanStop) => void;
  onStopPress?: (stop: TripPlanStop) => void;
  onRegenerateDay?: (dayNumber: number) => void;
  onRegenerateItinerary?: () => void;
  regeneratingDay?: boolean;
  regeneratingItinerary?: boolean;
  renderMapTab?: () => React.ReactNode;
  renderBudgetTab?: () => React.ReactNode;
  reviewSaving?: boolean;
  showDestinationCard?: boolean;
  headerTitle?: string;
  primaryActionLabel?: string;
  footerNote?: string;
  showFooterOnBudget?: boolean;
  customizeMode?: boolean;
  onRemoveStop?: (stop: TripPlanStop) => void;
};

// ... Helper functions
function formatDuration(minutes?: number | null) {
  if (!minutes) return '';
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h}h ${m}m` : `${h} hr`;
  }
  return `${minutes} mins`;
}

/** "09:30" (24h HH:MM from the engine) -> minutes of day, or null. */
function parseTimeMinutes(time?: string | null): number | null {
  if (!time || !/^\d{1,2}:\d{2}$/.test(time)) return null;
  const [hStr, mStr] = time.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

/** "09:30" (24h HH:MM from the engine) -> "9:30 AM". Returns '' for invalid input. */
function formatTime12h(time?: string | null) {
  const mins = parseTimeMinutes(time);
  if (mins === null) return '';
  const h = Math.floor(mins / 60);
  const m = String(mins % 60).padStart(2, '0');
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${period}`;
}

function minutesToTime24h(mins: number): string {
  const clamped = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Realistic city stop-to-stop transition estimate (road detour + city traffic + parking/entry buffer). */
function estimateTransitMinutes(distanceKm?: number | null, transportation?: string[]): number | null {
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm <= 0) return null;
  const modes = (transportation || []).map((t) => t.toUpperCase());
  let roadFactor = 1.35;
  let speedKmh = distanceKm <= 6 ? 20 : 26;
  let bufferMins = distanceKm < 0.3 ? 5 : 8;
  if (modes.includes('WALKING')) {
    roadFactor = 1.25;
    speedKmh = 4.5;
    bufferMins = 4;
  } else if (modes.includes('BIKE')) {
    roadFactor = 1.3;
    speedKmh = distanceKm <= 6 ? 18 : 24;
    bufferMins = 6;
  } else if (modes.includes('TRAIN') || modes.includes('FLIGHT')) {
    roadFactor = 1.35;
    speedKmh = distanceKm <= 6 ? 20 : 32;
    bufferMins = 10;
  }
  const raw = ((distanceKm * roadFactor) / speedKmh) * 60 + bufferMins;
  const minFloor = distanceKm < 0.25 ? 5 : 10;
  return Math.max(minFloor, Math.ceil(raw / 5) * 5);
}

/** Ensure displayed stop times never show physically impossible short hops (e.g. 5 min for 2.6 km). */
function buildCoherentDayStops(stops: TripPlanStop[], transportation?: string[]): TripPlanStop[] {
  if (stops.length <= 1) return stops;
  const result: TripPlanStop[] = [stops[0]];
  let cumulativeShift = 0;

  for (let i = 1; i < stops.length; i++) {
    const prevAdjusted = result[i - 1];
    const curr = stops[i];
    const prevRawEnd = parseTimeMinutes(stops[i - 1]?.endTime);
    const currRawStart = parseTimeMinutes(curr.startTime);
    const currRawEnd = parseTimeMinutes(curr.endTime);

    if (prevRawEnd === null || currRawStart === null) {
      result.push(curr);
      continue;
    }

    const prevAdjEnd = parseTimeMinutes(prevAdjusted?.endTime) ?? (prevRawEnd + cumulativeShift);
    const minTransit = estimateTransitMinutes(curr.distanceFromPrev, transportation) ?? 10;
    const rawGap = Math.max(0, currRawStart - prevRawEnd);
    const desiredStart = prevAdjEnd + Math.max(rawGap, minTransit);
    const shiftedStart = desiredStart;
    cumulativeShift = shiftedStart - currRawStart;
    const visitDur =
      currRawEnd !== null && currRawEnd > currRawStart
        ? currRawEnd - currRawStart
        : Math.max(30, curr.duration || 60);

    result.push({
      ...curr,
      startTime: minutesToTime24h(shiftedStart),
      endTime: minutesToTime24h(shiftedStart + visitDur),
    });
  }
  return result;
}

function periodLabelFromTime(time?: string | null): string {
  const mins = parseTimeMinutes(time);
  if (mins === null) return '';
  if (mins < 12 * 60) return 'Morning';
  if (mins < 16 * 60 + 30) return 'Afternoon';
  if (mins < 18 * 60 + 30) return 'Golden Hour';
  return 'Evening';
}

/** Honest entry-fee label — reflects the stored fee basis, never assumes. */
function feeLabel(entryFee?: number | string | null, basis?: string): string {
  const numericFee = typeof entryFee === 'string' ? parseInt(entryFee.replace(/\D/g, ''), 10) : entryFee;
  const fee = numericFee && numericFee > 0 ? `₹${Math.round(numericFee)}` : null;
  switch ((basis || '').toUpperCase()) {
    case 'FREE':
      return 'Free Entry';
    case 'PER_PERSON':
      return fee ? `${fee}/person entry` : 'Free Entry';
    case 'PER_VEHICLE':
      return fee ? `${fee}/vehicle` : 'Free Entry';
    case 'PER_GROUP':
      return fee ? `${fee}/group` : 'Free Entry';
    case 'FLAT_RATE':
      return fee ? `${fee} flat` : 'Free Entry';
    case 'UNKNOWN':
      return fee ? `${fee} entry (type unverified)` : 'Entry free?';
    default:
      // No basis stored: legacy rows with amounts were per-person by contract.
      return fee ? `${fee}/person entry` : 'Free Entry';
  }
}

/** Prefer live destination + stop highlights; never show a stale other-city theme. */
function resolveDayTheme(
  trip: TripPlan,
  day?: { dayNumber?: number; theme?: string | null; stops?: TripPlanStop[] } | null,
): string {
  const dest = (trip.destination || 'Local').split(',')[0].trim();
  const destKey = dest.toLowerCase();
  const theme = (day?.theme || '').trim();
  const stale =
    !theme
    || /srinagar|kashmir/i.test(theme) && !/srinagar|kashmir/i.test(destKey)
    || (/arrival\s*&\s*local sightseeing/i.test(theme)
      && theme.toLowerCase().indexOf(destKey) < 0);

  if (!stale) return theme;

  const stops = day?.stops || [];
  const highlights = stops
    .map((s) => s.place?.name || s.event?.title || s.reason)
    .filter(Boolean)
    .slice(0, 2) as string[];
  if (highlights.length >= 2) {
    const short = (n: string) => n.replace(/\b(Temple|Mandir|Fort|Falls|Palace|Museum|Ghat|Dargah|Cathedral)\b/gi, '').trim().split(/\s+/).slice(0, 2).join(' ') || n;
    return `${short(highlights[0])}, ${short(highlights[1])} & ${dest} Highlights`;
  }
  if (highlights.length === 1) {
    return `${highlights[0]} · ${dest} Exploration`;
  }
  return `${dest} City Exploration`;
}

function dayTabMetaLabel(stopCount: number, points?: number): string {
  if (stopCount <= 0) return 'Open day';
  if (points && points > 0) return `${stopCount} stops · +${points}`;
  return `${stopCount} stop${stopCount === 1 ? '' : 's'}`;
}

export default function TripItineraryView({
  trip,
  currentDay,
  onDayChange,
  activeTab = 'itinerary',
  onTabChange,
  onBack,
  onEditTrip,
  onShare,
  onViewInsights,
  onAddPlace,
  onStopMenu,
  onStopPress,
  onRegenerateDay,
  onRegenerateItinerary,
  regeneratingDay = false,
  regeneratingItinerary = false,
  renderMapTab,
  renderBudgetTab,
  showDestinationCard = true,
  customizeMode = false,
  onRemoveStop,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { user } = useUserContext();
  const isWide = width > 768;
  const [heroImageFailed, setHeroImageFailed] = React.useState(false);
  const [scrolledPastHero, setScrolledPastHero] = React.useState(false);

  const days = useMemo(() => normalizeTripDays(trip.tripDays), [trip.tripDays]);
  const currentDayData = days[currentDay];
  const rawStops = useMemo(() => currentDayData?.stops || [], [currentDayData?.stops]);
  const stops = useMemo(
    () => buildCoherentDayStops(rawStops, trip.transportation),
    [rawStops, trip.transportation],
  );
  const palPointsSummary = useMemo(
    () => computeTripPalPoints({ ...trip, tripDays: days }),
    [trip, days],
  );
  const currentDayPoints = palPointsSummary.byDay[currentDay];
  const currentDayStopCount =
    currentDayPoints?.stopCount ?? stops.filter(s => !s.skippedAt).length;
  const currentDayPotential =
    currentDayPoints?.potentialPoints ?? currentDayStopCount * palPointsSummary.perVisitPoints;
  const travellerCount = resolveTravellerCount(trip);

  const coverImage = useMemo(() => {
    for (const day of days) {
      for (const stop of day.stops || []) {
        const img = stop.place?.thumbnail || stop.place?.images?.[0] || stop.event?.coverImage;
        if (hasValidImageUrl(img)) return img;
      }
    }
    return null;
  }, [days]);

  useEffect(() => {
    setHeroImageFailed(false);
  }, [coverImage]);

  const budgetSummary = useMemo(
    () => computeTripBudget({ ...trip, tripDays: days }, { travelerCity: user?.city }),
    [trip, days, user?.city],
  );

  const isManualTrip = String(trip.generationSource || '').toUpperCase() === 'MANUAL';
  const showAiBanner = !isManualTrip;

  const dayRhythmSummary = useMemo(() => {
    if (!stops.length) return '';
    const firstStart = formatTime12h(stops[0]?.startTime);
    const lastEnd = formatTime12h(stops[stops.length - 1]?.endTime);
    const totalDayKm = stops.reduce((sum, s) => sum + (s.distanceFromPrev || 0), 0);
    const parts = [`${stops.length} stop${stops.length === 1 ? '' : 's'}`];
    if (firstStart && lastEnd) parts.push(`${firstStart} – ${lastEnd}`);
    if (totalDayKm > 0.2) parts.push(`~${totalDayKm.toFixed(1)} km`);
    return parts.join('  ·  ');
  }, [stops]);

  const renderTimeline = () => {
    let stopSequence = 0;
    return (
      <View style={styles.timeline}>
        {stops.length === 0 ? (
          <View style={styles.emptyDay}>
            <Text style={styles.emptyDayEmoji}>📅</Text>
            <Text style={styles.emptyDayTitle}>Day {currentDay + 1} is empty</Text>
            <Text style={styles.emptyDaySub}>Add places or refresh this day to build your route.</Text>
          </View>
        ) : (
          stops.map((stop, i) => {
            const img = stop.place?.thumbnail || stop.place?.images?.[0] || stop.event?.coverImage;
            const stopName = stopDisplayName(stop);
            const nameLower = stopName.toLowerCase();
            const isLunch = nameLower.includes('lunch') || nameLower.includes('restaurant');
            const isCheckIn = nameLower.includes('check-in') || nameLower.includes('hotel') || nameLower.includes('rest');
            const isVisited = Boolean(stop.visitedAt);
            if (!isLunch && !isCheckIn) {
              stopSequence += 1;
            }
            const stepLabel = stopSequence;
            const prevStop = i > 0 ? stops[i - 1] : null;
            const prevEndMins = parseTimeMinutes(prevStop?.endTime);
            const currStartMins = parseTimeMinutes(stop.startTime);
            const hasLunchGap =
              prevEndMins !== null &&
              currStartMins !== null &&
              currStartMins - prevEndMins >= 38 &&
              currStartMins >= 12 * 60 + 30 &&
              prevEndMins <= 14 * 60 + 30;
            const scheduledGapMins =
              prevEndMins !== null && currStartMins !== null && !hasLunchGap && currStartMins > prevEndMins
                ? currStartMins - prevEndMins
                : null;
            const estDriveMins =
              scheduledGapMins ?? estimateTransitMinutes(stop.distanceFromPrev, trip.transportation);
            const slotName = periodLabelFromTime(stop.startTime);
            const timeRange = formatTime12h(stop.startTime)
              ? `${formatTime12h(stop.startTime)}${formatTime12h(stop.endTime) ? ` – ${formatTime12h(stop.endTime)}` : ''}`
              : '';

            return (
              <React.Fragment key={stopListKey(stop, i)}>
                {i > 0 && (stop.distanceFromPrev != null || hasLunchGap) ? (
                  <View style={styles.connectorRow}>
                    <View style={styles.connectorRailCol}>
                      <View style={styles.connectorRailLine} />
                    </View>
                    <View style={styles.connectorBadgesWrap}>
                      {stop.distanceFromPrev != null ? (
                        <View style={styles.transitChip}>
                          <Icon name={stop.distanceFromPrev < 0.8 ? 'walk-outline' : 'car-outline'} size={12} color={C.goldText} />
                          <Text style={styles.transitChipText}>
                            {stop.distanceFromPrev < 1
                              ? `${Math.round(stop.distanceFromPrev * 1000)} m`
                              : `${stop.distanceFromPrev.toFixed(1)} km`}
                            {estDriveMins ? ` · ~${estDriveMins} min` : ''}
                          </Text>
                        </View>
                      ) : null}
                      {hasLunchGap ? (
                        <View style={styles.lunchBreakChip}>
                          <Icon name="restaurant-outline" size={11} color="#8A5A12" />
                          <Text style={styles.lunchBreakText}>Midday lunch break</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                ) : null}

                <View style={styles.timelineRow}>
                  {/* Left Column: Numbered Gold / Charcoal Rail */}
                  <View style={styles.railCol}>
                    <View
                      style={[
                        styles.railNode,
                        (isLunch || isCheckIn) && styles.railNodeMuted,
                        isVisited && styles.railNodeVisited,
                      ]}
                    >
                      {isVisited ? (
                        <Icon name="checkmark" size={12} color="#FFF" />
                      ) : isCheckIn ? (
                        <Icon name="bed-outline" size={11} color={C.ink} />
                      ) : isLunch ? (
                        <Icon name="restaurant-outline" size={11} color={C.ink} />
                      ) : (
                        <Text style={styles.railNodeText}>{stepLabel}</Text>
                      )}
                    </View>
                    {i < stops.length - 1 && <View style={styles.railLine} />}
                  </View>

                  {/* Right Column: Interactive Stop Card */}
                  <View style={styles.cardCol}>
                    <TouchableOpacity
                      style={[styles.stopCard, customizeMode && styles.stopCardEdit]}
                      activeOpacity={0.86}
                      onPress={() => (onStopPress ? onStopPress(stop) : onStopMenu?.(stop))}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${stopName}`}
                    >
                      {isCheckIn ? (
                        <View style={styles.checkinImgFallback}>
                          <Icon name="bed-outline" size={26} color={C.heroGold} />
                        </View>
                      ) : isLunch && !img ? (
                        <View style={styles.checkinImgFallback}>
                          <Icon name="restaurant-outline" size={26} color={C.heroGold} />
                        </View>
                      ) : (
                        <ReliableImage
                          sourceUri={img}
                          candidateUris={stop.place?.images}
                          category={stop.place?.category}
                          entityId={stop.place?.id || stop.id}
                          entityType="place"
                          placeName={stopName}
                          width={240}
                          height={280}
                          containerStyle={styles.stopThumb}
                          style={styles.stopThumbImg}
                          resizeMode="cover"
                          showAddPhotoFallback={false}
                        />
                      )}

                      <View style={styles.stopBody}>
                        <View style={styles.stopTopRow}>
                          <Text style={styles.stopName} numberOfLines={2}>{stopName}</Text>
                          <View style={styles.stopTopActions}>
                            {stop.isPinned ? (
                              <Icon name="lock-closed" size={13} color={C.goldText} />
                            ) : null}
                            {!isManualTrip && !isLunch && !isCheckIn && (
                              <Icon name="sparkles" size={13} color={C.goldText} />
                            )}
                            {customizeMode && onRemoveStop ? (
                              <TouchableOpacity
                                onPress={() => onRemoveStop(stop)}
                                hitSlop={8}
                                accessibilityRole="button"
                                accessibilityLabel={`Remove ${stopName}`}
                              >
                                <Icon name="trash-outline" size={18} color="#C94A4A" />
                              </TouchableOpacity>
                            ) : onStopMenu ? (
                              <TouchableOpacity
                                onPress={() => onStopMenu(stop)}
                                hitSlop={8}
                                style={styles.stopMenuBtn}
                                accessibilityRole="button"
                                accessibilityLabel={`Options for ${stopName}`}
                              >
                                <Icon name="ellipsis-horizontal" size={16} color={C.textMuted} />
                              </TouchableOpacity>
                            ) : null}
                          </View>
                        </View>

                        {timeRange ? (
                          <View style={styles.stopTimeRow}>
                            <Icon name="time-outline" size={11} color={C.goldText} />
                            <Text style={styles.stopTimeText} numberOfLines={1}>
                              {timeRange}{slotName ? ` · ${slotName}` : ''}
                            </Text>
                          </View>
                        ) : (
                          <Text style={styles.stopLocText} numberOfLines={1}>
                            {stop.place?.city || stop.event?.city || trip.destination || 'Nearby'}
                          </Text>
                        )}

                        <Text style={styles.stopDescText} numberOfLines={2}>
                          {stop.reason || stop.place?.description || stop.event?.shortDescription || 'Explore this curated stop along your route.'}
                        </Text>

                        <View style={styles.stopPills}>
                          {formatDuration(stop.duration) ? (
                            <View style={styles.pillItem}>
                              <Icon name="hourglass-outline" size={11} color={C.goldText} />
                              <Text style={styles.pillText}>{formatDuration(stop.duration)}</Text>
                            </View>
                          ) : null}
                          {!isManualTrip && !stop.skippedAt ? (
                            <View style={[styles.pillItem, styles.pillItemGold]}>
                              <Icon name="star" size={10} color={C.goldText} />
                              <Text style={styles.pillTextGold}>+{palPointsSummary.perVisitPoints} pts</Text>
                            </View>
                          ) : null}
                          {!isCheckIn && (
                            <View style={styles.pillItem}>
                              <Text style={styles.pillText}>{feeLabel(stop.entryFee, (stop.place as { ticketPrice?: { basis?: string } } | null)?.ticketPrice?.basis)}</Text>
                            </View>
                          )}
                        </View>
                      </View>
                    </TouchableOpacity>
                  </View>
                </View>
              </React.Fragment>
            );
          })
        )}

        <TouchableOpacity style={styles.addPlanBtn} onPress={onAddPlace} activeOpacity={0.85}>
          <Icon name="add-circle-outline" size={18} color={C.goldText} />
          <Text style={styles.addPlanBtnText}>Add Place to Day {currentDay + 1}</Text>
        </TouchableOpacity>

        <View style={{ flexDirection: 'row', gap: 12, marginTop: 18, marginBottom: BOTTOM_NAV_CLEARANCE + 16 }}>
          <TouchableOpacity
            style={styles.navBtnOutline}
            onPress={onRegenerateItinerary}
            disabled={regeneratingItinerary || regeneratingDay || !onRegenerateItinerary}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel="Regenerate itinerary"
          >
            {regeneratingItinerary ? (
              <ActivityIndicator size="small" color={C.goldText} />
            ) : (
              <Icon name="refresh" size={18} color={C.goldText} />
            )}
            <Text style={styles.navBtnOutlineText}>
              {regeneratingItinerary ? 'Regenerating…' : 'Regenerate'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.navBtnFilled} onPress={onEditTrip} activeOpacity={0.88}>
            <Icon name={customizeMode ? 'checkmark' : 'create-outline'} size={18} color="#FFF" />
            <Text style={styles.navBtnFilledText}>{customizeMode ? 'Done' : 'Customize'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const hasSecondaryTabs = Boolean(renderMapTab || renderBudgetTab) && Boolean(onTabChange);

  return (
    <View style={styles.container}>
      {/* Fixed Safe-Area Top Header Bar — keeps status bar legible & buttons always reachable */}
      <View
        style={[
          styles.stickyHeader,
          { paddingTop: insets.top + 8 },
          scrolledPastHero && styles.stickyHeaderSolid,
        ]}
      >
        <TouchableOpacity style={styles.headerBtnRound} onPress={onBack} accessibilityRole="button" accessibilityLabel="Go back">
          <Icon name="arrow-back" size={20} color="#FFF" />
        </TouchableOpacity>
        {scrolledPastHero ? (
          <Text style={styles.stickyTitle} numberOfLines={1}>
            {trip.title || `${trip.destination || 'Trip'} Escape`}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {onViewInsights ? (
          <TouchableOpacity style={styles.headerBtnGold} onPress={onViewInsights}>
            <Icon name="sparkles-outline" size={14} color={C.heroGold} />
            <Text style={styles.headerBtnText}>AI Refine</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={styles.headerBtnDark} onPress={onShare}>
          <Icon name="share-social-outline" size={16} color="#FFF" />
          <Text style={styles.headerBtnText}>Share</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + BOTTOM_NAV_CLEARANCE + 40 }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const past = e.nativeEvent.contentOffset.y > 170;
          if (past !== scrolledPastHero) setScrolledPastHero(past);
        }}
      >
        {/* Hero Section */}
        {showDestinationCard ? (
          <ImageBackground
            source={
              coverImage && !heroImageFailed
                ? { uri: coverImage, headers: APP_IMAGE_HEADERS }
                : HERO_FALLBACK_IMAGE
            }
            onError={() => setHeroImageFailed(true)}
            style={[styles.heroBg, { minHeight: insets.top + 332 }]}
            resizeMode="cover"
          >
            <View style={[styles.heroOverlay, { paddingTop: insets.top + 58, paddingBottom: 46 }]}>
              {/* Title & Info */}
              <View style={styles.heroInfo}>
                {showAiBanner && (
                  <View style={styles.aiBadge}>
                    <Icon name="sparkles" size={12} color={C.heroGold} />
                    <Text style={styles.aiBadgeText}>AI RECOMMENDED</Text>
                  </View>
                )}
                <Text style={styles.heroTitle} numberOfLines={2}>
                  {trip.title || `${trip.destination || 'Trip'} Escape`} <Text style={{ color: C.heroGold }}>✨</Text>
                </Text>
                <View style={styles.heroLocRow}>
                  <Icon name="location" size={14} color={C.heroGold} />
                  <Text style={styles.heroLocText}>{trip.destination || 'Your destination'}</Text>
                </View>

                {/* Stats Row */}
                <View style={styles.heroStatsGrid}>
                  <View style={styles.heroStatItem}>
                    <Icon name="calendar-outline" size={18} color={C.heroGold} style={styles.heroStatIcon} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.heroStatVal}>{formatDurationOnly(trip)}</Text>
                      <Text style={styles.heroStatLbl}>Trip Duration</Text>
                    </View>
                  </View>
                  
                  <View style={styles.heroStatItem}>
                    <Icon name="people-outline" size={18} color={C.heroGold} style={styles.heroStatIcon} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.heroStatVal}>{formatTravellerGroup(trip.travelers)}</Text>
                      <Text style={styles.heroStatLbl}>Companions</Text>
                    </View>
                  </View>
                  
                  <TouchableOpacity 
                    style={styles.heroStatItem}
                    onPress={() => {
                      const msg = trip.customBudgetAmount 
                        ? `Your budget was ₹${trip.customBudgetAmount.toLocaleString('en-IN')}.\n\nThis trip's estimated cost is ₹${budgetSummary.grandTotal.toLocaleString('en-IN')} (entry fees + transport — food is a separate estimate and is not included in the total).`
                        : `This is calculated from the itinerary places. Entry fees are multiplied by traveller count. Transport is estimated once for the route at ₹8/km. Food is a separate estimate and is not included in the total.`;
                      Alert.alert('Trip Budget Estimate', msg);
                    }}
                    activeOpacity={0.75}
                  >
                    <Icon name="wallet-outline" size={18} color={C.heroGold} style={styles.heroStatIcon} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.heroStatVal}>
                        {budgetSummary.grandTotal > 0 ? `₹${Math.round(budgetSummary.grandTotal / budgetSummary.travellerCount).toLocaleString('en-IN')}/pp` : 'No cost yet'}
                      </Text>
                      <Text style={styles.heroStatLbl}>
                        {budgetSummary.grandTotal > 0 ? `Total: ₹${budgetSummary.grandTotal.toLocaleString('en-IN')}` : `${budgetSummary.scopeLabel} ⓘ`}
                      </Text>
                    </View>
                  </TouchableOpacity>
                  
                  {!isManualTrip && (
                    <View style={styles.heroStatItem}>
                      <View style={styles.starCircle}>
                        <Icon name="star" size={11} color="#111111" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.heroStatVal}>+{palPointsSummary.totalPotential}</Text>
                        <Text style={styles.heroStatLbl}>Potential PalPoints</Text>
                      </View>
                    </View>
                  )}
                </View>
              </View>
            </View>
          </ImageBackground>
        ) : (
          <View style={[styles.header, { paddingTop: insets.top + 56 }]} />
        )}

        {/* Main Sheet Container */}
        <View style={styles.mainSheet}>
          {/* Dedicated unclipped Trip Progress bar + optional View Switcher */}
          <View style={styles.progressBanner}>
            <View style={styles.progressBannerTop}>
              <Text style={styles.progressTabTitle}>
                Day {currentDay + 1} of {Math.max(days.length, 1)}
              </Text>
              <Text style={styles.progressBannerMeta}>
                {Math.round(((currentDay + 1) / Math.max(days.length, 1)) * 100)}% of journey
              </Text>
            </View>
            <View style={styles.progressTrackFull}>
              <View style={[styles.progressFill, { width: `${((currentDay + 1) / Math.max(days.length, 1)) * 100}%` }]} />
            </View>
          </View>

          {hasSecondaryTabs ? (
            <View style={styles.viewModeRow}>
              {(
                [
                  { key: 'itinerary', label: 'Itinerary', icon: 'list-outline' },
                  ...(renderMapTab ? [{ key: 'map', label: 'Route', icon: 'map-outline' }] : []),
                  ...(renderBudgetTab ? [{ key: 'budget', label: 'Budget', icon: 'wallet-outline' }] : []),
                ] as Array<{ key: ItineraryTab; label: string; icon: string }>
              ).map((tab) => {
                const selected = activeTab === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[styles.viewModeBtn, selected && styles.viewModeBtnActive]}
                    onPress={() => onTabChange?.(tab.key)}
                    activeOpacity={0.85}
                  >
                    <Icon name={tab.icon} size={14} color={selected ? '#FFF' : C.ink} />
                    <Text style={[styles.viewModeText, selected && styles.viewModeTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          <View style={styles.tabsWrapper}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsContainer}>
              {days.map((day, i) => {
                const active = currentDay === i;
                const dayPoints = palPointsSummary.byDay[i];
                const stopCount = day.stops?.length || 0;
                return (
                  <TouchableOpacity key={i} style={[styles.tabBtn, active && styles.tabBtnActive]} onPress={() => onDayChange(i)}>
                    <Text style={[styles.tabDayText, active && styles.tabDayTextActive]}>DAY {day.dayNumber}</Text>
                    <Text style={[styles.tabDateText, active && styles.tabDateTextActive]}>
                      {isManualTrip
                        ? (stopCount > 0 ? `${stopCount} stops` : 'Open day')
                        : dayTabMetaLabel(stopCount, dayPoints?.potentialPoints)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          {activeTab === 'map' && renderMapTab ? (
            <View style={{ marginTop: 18 }}>{renderMapTab()}</View>
          ) : activeTab === 'budget' && renderBudgetTab ? (
            <View style={{ marginTop: 18 }}>{renderBudgetTab()}</View>
          ) : (
            <View style={[styles.contentWrapper, isWide && styles.contentWrapperWide]}>
              {/* Left: Timeline Area */}
              <View style={styles.timelineColMain}>
                {/* Day Header */}
                <View style={styles.dayHeader}>
                  <View style={styles.dayTitleWrap}>
                    <Text style={styles.dayTitle}>Day {currentDayData?.dayNumber || 1}  •  {resolveDayTheme(trip, currentDayData)}</Text>
                    {dayRhythmSummary ? (
                      <Text style={styles.dayRhythmText}>{dayRhythmSummary}</Text>
                    ) : null}
                    {!isManualTrip && (
                      <Text style={styles.dayPointsText}>
                        Earn +{currentDayPotential} PalPoints today
                        {currentDayStopCount ? ` (${currentDayStopCount} places × ${palPointsSummary.perVisitPoints})` : ''}
                      </Text>
                    )}
                  </View>
                  {onRegenerateDay ? (
                    <TouchableOpacity
                      style={styles.shuffleDayBtn}
                      onPress={() => onRegenerateDay(currentDayData?.dayNumber || currentDay + 1)}
                      disabled={regeneratingDay || regeneratingItinerary}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityLabel={`Shuffle Day ${currentDayData?.dayNumber || currentDay + 1}`}
                    >
                      {regeneratingDay ? (
                        <ActivityIndicator size="small" color={C.goldText} />
                      ) : (
                        <Icon name="shuffle-outline" size={15} color={C.goldText} />
                      )}
                      <Text style={styles.shuffleDayText}>
                        {regeneratingDay ? 'Updating' : 'Refresh Day'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {renderTimeline()}
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  scroll: { flex: 1 },
  header: { paddingBottom: 16 },

  // Hero & Sticky Header
  stickyHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: H_PAD,
    paddingBottom: 10,
    gap: 8,
    backgroundColor: 'rgba(14, 12, 10, 0.34)',
  },
  stickyHeaderSolid: {
    backgroundColor: '#161412',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(245, 196, 81, 0.22)',
  },
  stickyTitle: {
    flex: 1,
    fontSize: 15,
    fontFamily: serif,
    fontWeight: '700',
    color: '#FFF',
    marginHorizontal: 6,
  },
  heroBg: {
    justifyContent: 'flex-start',
    backgroundColor: '#1A1816',
  },
  heroOverlay: {
    flex: 1,
    backgroundColor: 'rgba(14, 12, 10, 0.58)',
  },
  headerBtnRound: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(17, 17, 17, 0.65)',
    borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center', justifyContent: 'center',
  },
  headerBtnDark: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(17, 17, 17, 0.65)',
    borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.18)',
    paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: 20,
  },
  headerBtnGold: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(17, 17, 17, 0.72)',
    borderWidth: 1, borderColor: 'rgba(245, 196, 81, 0.45)',
    paddingHorizontal: 12, paddingVertical: 8,
    borderRadius: 20,
  },
  headerBtnText: { color: '#FFF', fontSize: 12, fontFamily: 'Inter-SemiBold' },
  
  heroInfo: {
    paddingHorizontal: H_PAD,
    paddingTop: 8,
  },
  aiBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(17, 17, 17, 0.72)',
    paddingHorizontal: 10, paddingVertical: 5,
    borderRadius: 14, alignSelf: 'flex-start',
    marginBottom: 8, borderWidth: 1, borderColor: 'rgba(245, 196, 81, 0.55)',
  },
  aiBadgeText: { fontSize: 10, fontFamily: 'Inter-Bold', color: '#F5C451', letterSpacing: 0.4 },
  heroTitle: { fontSize: 28, lineHeight: 34, fontFamily: serif, fontWeight: '700', color: '#FFF', marginBottom: 4 },
  heroLocRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 14 },
  heroLocText: { fontSize: 14, fontFamily: 'Inter-Medium', color: 'rgba(255,255,255,0.92)' },
  
  heroStatsGrid: {
    flexDirection: 'row', 
    flexWrap: 'wrap', 
    justifyContent: 'space-between',
    rowGap: 10,
    paddingTop: 4,
  },
  heroStatItem: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    gap: 8, 
    width: '48.5%',
    backgroundColor: 'rgba(17, 15, 12, 0.52)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(245, 196, 81, 0.24)',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  heroStatIcon: { opacity: 0.95 },
  starCircle: {
    width: 20, height: 20, borderRadius: 10, backgroundColor: '#F5C451',
    alignItems: 'center', justifyContent: 'center',
  },
  heroStatVal: { fontSize: 12, fontFamily: 'Inter-Bold', color: '#FFF' },
  heroStatLbl: { fontSize: 10, fontFamily: 'Inter-Medium', color: 'rgba(255,255,255,0.78)', marginTop: 2 },

  // Main Sheet
  mainSheet: {
    backgroundColor: C.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -26,
    paddingTop: 18,
    minHeight: 600,
  },
  progressBanner: {
    marginHorizontal: H_PAD,
    marginBottom: 12,
    backgroundColor: C.surface,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: C.border,
  },
  progressBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  progressBannerMeta: {
    fontSize: 11,
    fontFamily: 'Inter-SemiBold',
    color: C.goldText,
  },
  progressTrackFull: {
    height: 6,
    backgroundColor: C.softNeutral,
    borderRadius: 3,
    overflow: 'hidden',
  },
  viewModeRow: {
    flexDirection: 'row',
    marginHorizontal: H_PAD,
    marginBottom: 12,
    backgroundColor: C.softNeutral,
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  viewModeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 9,
  },
  viewModeBtnActive: {
    backgroundColor: C.ink,
  },
  viewModeText: {
    fontSize: 12,
    fontFamily: 'Inter-SemiBold',
    color: C.ink,
  },
  viewModeTextActive: {
    color: '#FFF',
  },
  tabsWrapper: {
    paddingHorizontal: H_PAD,
  },
  tabsContainer: {
    gap: 6,
    backgroundColor: C.surface,
    borderRadius: 16,
    padding: 6,
    borderWidth: 1, borderColor: C.border,
    flexDirection: 'row', alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  tabBtn: {
    paddingVertical: 9, paddingHorizontal: 14,
    alignItems: 'center', borderRadius: 12,
    minWidth: 82,
  },
  tabBtnActive: { backgroundColor: C.darkBrown },
  tabDayText: { fontSize: 12, fontFamily: 'Inter-Bold', color: C.ink },
  tabDayTextActive: { color: '#FFF' },
  tabDateText: { fontSize: 10, fontFamily: 'Inter-Medium', color: C.goldText, marginTop: 3 },
  tabDateTextActive: { color: '#F5C451' },
  
  progressTabTitle: { fontSize: 12, fontFamily: 'Inter-Bold', color: C.ink },
  progressFill: { height: 6, backgroundColor: C.goldText, borderRadius: 3 },

  contentWrapper: { flexDirection: 'column' },
  contentWrapperWide: { flexDirection: 'row', paddingHorizontal: H_PAD },

  timelineColMain: { flex: 1 },
  rewardColMain: { width: '100%', paddingHorizontal: H_PAD, marginTop: 20, paddingBottom: 20 },

  // Day Header
  dayHeader: {
    flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
    paddingHorizontal: H_PAD, marginTop: 18, marginBottom: 14,
  },
  dayTitleWrap: { flex: 1, paddingRight: 10 },
  dayTitle: { fontSize: 17, lineHeight: 23, fontFamily: serif, fontWeight: '700', color: C.ink },
  dayRhythmText: { fontSize: 11, fontFamily: 'Inter-Medium', color: C.textSub, marginTop: 4 },
  dayPointsText: { fontSize: 11, fontFamily: 'Inter-SemiBold', color: C.goldText, marginTop: 3 },
  shuffleDayBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: C.surface,
    borderWidth: 1, borderColor: C.border,
    paddingHorizontal: 11, paddingVertical: 7,
    borderRadius: 20,
  },
  shuffleDayText: { fontSize: 11, fontFamily: 'Inter-Bold', color: C.goldText },

  // Timeline
  timeline: { paddingHorizontal: H_PAD },
  connectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 30,
  },
  connectorRailCol: {
    width: 32,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  connectorRailLine: {
    width: 2,
    flex: 1,
    backgroundColor: C.lineBrown,
  },
  connectorBadgesWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 8,
  },
  transitChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  transitChipText: {
    fontSize: 10,
    fontFamily: 'Inter-SemiBold',
    color: C.textSub,
  },
  lunchBreakChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F8F0E1',
    borderWidth: 1,
    borderColor: 'rgba(183, 121, 31, 0.28)',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  lunchBreakText: {
    fontSize: 10,
    fontFamily: 'Inter-SemiBold',
    color: '#8A5A12',
  },
  timelineRow: { flexDirection: 'row', alignItems: 'stretch' },
  
  railCol: { width: 32, alignItems: 'center' },
  railNode: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: C.darkBrown,
    borderWidth: 1.5, borderColor: C.goldText,
    alignItems: 'center', justifyContent: 'center',
    marginTop: 14, zIndex: 1,
  },
  railNodeMuted: {
    backgroundColor: '#F8F0E1',
    borderColor: C.border,
  },
  railNodeVisited: {
    backgroundColor: C.goldText,
    borderColor: C.goldText,
  },
  railNodeText: {
    fontSize: 10,
    fontFamily: 'Inter-Bold',
    color: '#F5C451',
  },
  railLine: {
    width: 2, flex: 1, backgroundColor: C.lineBrown,
    marginTop: -2,
  },
  
  cardCol: { flex: 1, paddingBottom: 10 },
  stopCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: C.surface,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1, borderColor: C.border,
    gap: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  stopCardEdit: {
    borderColor: C.goldText,
    borderWidth: 1.5,
  },
  stopThumb: {
    width: 92,
    height: 116,
    borderRadius: 12,
    backgroundColor: C.softNeutral,
    overflow: 'hidden',
  },
  stopThumbImg: {
    width: '100%',
    height: '100%',
  },
  checkinImgFallback: {
    width: 92,
    height: 116,
    borderRadius: 12,
    backgroundColor: '#1A1816',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1, borderColor: 'rgba(245, 196, 81, 0.25)',
  },
  
  stopBody: { flex: 1, justifyContent: 'flex-start', paddingVertical: 1 },
  stopTopRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 },
  stopTopActions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 1 },
  stopMenuBtn: {
    width: 24, height: 24, borderRadius: 12,
    backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center',
  },
  stopName: { fontSize: 15, lineHeight: 20, fontFamily: 'Inter-SemiBold', fontWeight: '600', color: C.ink, flex: 1 },
  stopLocText: { fontSize: 11, fontFamily: 'Inter-Medium', color: C.textMuted, marginTop: 3 },
  stopTimeRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  stopTimeText: { fontSize: 11, fontFamily: 'Inter-SemiBold', color: C.goldText },
  stopDescText: { fontSize: 11.5, fontFamily: 'Inter-Regular', color: C.textSub, lineHeight: 16, marginTop: 5, marginBottom: 8 },
  
  stopPills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  pillItem: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: C.bg, paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 8, borderWidth: 1, borderColor: C.border,
  },
  pillItemGold: {
    backgroundColor: '#F8F0E1',
    borderColor: 'rgba(183, 121, 31, 0.28)',
  },
  pillText: { fontSize: 10, fontFamily: 'Inter-Medium', color: C.ink },
  pillTextGold: { fontSize: 10, fontFamily: 'Inter-Bold', color: '#8A5A12' },

  addPlanBtn: {
    marginVertical: 10, paddingVertical: 14,
    backgroundColor: C.surface, borderRadius: 14,
    borderWidth: 1, borderColor: C.border,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  addPlanBtnText: { fontSize: 14, fontFamily: 'Inter-Bold', color: C.goldText },

  emptyDay: { paddingVertical: 40, alignItems: 'center' },
  emptyDayEmoji: { fontSize: 32, marginBottom: 12 },
  emptyDayTitle: { fontSize: 16, fontFamily: serif, fontWeight: '700', color: C.ink, marginBottom: 4 },
  emptyDaySub: { fontSize: 12, fontFamily: 'Inter-Medium', color: C.textSub },


  // Inline Footer Actions
  navBtnOutline: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderWidth: 1.5, borderColor: C.goldText, backgroundColor: C.surface,
    paddingVertical: 14, borderRadius: 14,
  },
  navBtnOutlineText: { fontSize: 14, fontFamily: 'Inter-Bold', color: C.goldText },
  
  navBtnFilled: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: C.darkBrown,
    paddingVertical: 14, borderRadius: 14,
  },
  navBtnFilledText: { fontSize: 14, fontFamily: 'Inter-Bold', color: '#FFF' },
});
