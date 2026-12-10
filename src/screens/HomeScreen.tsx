import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, StatusBar,
  RefreshControl, Animated, Platform, useWindowDimensions, Image, ImageBackground,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import { RootStackParamList } from '../navigation/types';
import { TouristSpot, UserPosition, UserActiveMode } from '../types';
import { resolveTripResume, TripResumeTarget } from '../utils/resumeTrip';
import { useUserContext } from '../context/UserContext';
import { useDataContext } from '../context/DataContext';
import { useLocationContext } from '../context/LocationContext';
import { getSwitchableModes } from '../utils/workspaceRoles';
import { DEV_FLAGS } from '../config/devFlags';
import HomeSidebar from '../components/HomeSidebar';
import { loadWishlistIds, toggleWishlistId } from '../utils/homeWishlist';
import { refreshUnreadBadgeCount } from '../services/notificationService';
import {
  BOTTOM_NAV_BOTTOM_GAP,
  BOTTOM_NAV_CONTENT_GAP,
  BOTTOM_NAV_FAB_OVERHANG,
  BOTTOM_NAV_HEIGHT,
} from '../components/navigation/BottomNavigation';
import { useResponsive, scale, verticalScale, fontScale, radiusScale } from '../design/responsive';
import { getLuxuryTheme } from '../design/luxuryTravel';
import {
  HomeHeader,
  HeroAITripPlannerCard,
  type HeroPlannerState,
  TravelCategoriesRow,
  ExploreNearYouSection,
  VendorOffersNearYouSection,
  TreasureHuntBanner,
  type NearbyPlaceItem,
  DailyStreakCard,
  HomeAITripWizardCard,
  TrendingDestinationsSection,
  HomeReelsSection,
  ExploreByMoodSection,
} from '../components/home';
import { useAiPlannerStore } from '../features/aiTripPlanner/store';
import { PalPointsBalanceCard } from '../components/home/PalPointsBalanceCard';
import { PalPointsIcon } from '../components/PalPointsIcon';
import { useHomeRewardsData } from '../hooks/useHomeRewardsData';
import { useNearbyPlacesFromGps } from '../hooks/useNearbyPlacesFromGps';
import { isReliableUserPosition, isValidLatLng } from '../services/location/distance';
import { getRoutedDistanceFields, withRoutedDistanceFields } from '../services/location/routedDistance';
import { originBucketKey } from '../services/location/travelTime';
import { resolveCityFromGps } from '../services/location/reverseGeocode';
import { walletApi } from '../services/api';
import { hasValidImageUrl, sizedImageSource } from '../utils/imageUrl';
import { ReliableImage } from '../components/ui/ReliableImage';
import { buildNearbyVendorOffers } from '../utils/homeVendorOffers';
import { loadSavedOfferIds, toggleSavedOfferId } from '../utils/savedOffers';
import { HomeEventsStrip } from '../features/events/HomeEventsStrip';
import { eventKeys } from '../features/events/queryKeys';

const TRAVELER_BANNER = require('../assets/traveler_banner.jpg');
const MAP_BANNER = require('../assets/map_banner.jpg');

/** Home accents — black, white, and warm neutrals. */
const HOME = {
  accent: '#111111',
  accentSoft: 'rgba(17, 17, 17, 0.12)',
  iconOnDark: '#E2E0DB',
  iconMuted: '#6B6B6B',
  cream: '#F7F6F2',
} as const;

const H_PAD = 20;
const theme = getLuxuryTheme('light');

interface HomeScreenProps {
  user: {
    displayName: string;
    totalPoints?: number;
    avatarStyle?: number;
    avatar?: string | null;
    currentItinerary?: string[];
    completedItineraryStops?: string[];
    roles?: string[];
    permission?: string;
    creatorProfile?: { status?: string };
  };
  position: UserPosition | null;
  places: TouristSpot[];
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => void;
  onStartTrip: () => void;
  onSelectSpot: (spot: { id: string }) => void;
  onNavigateToMap?: () => void;
  onNavigateToProfile?: () => void;
  onNavigateToLeaderboard?: () => void;
  onNavigateToRewards?: () => void;
  onNavigateToWallet?: () => void;
  onNavigateToSearch?: (query?: string, categoryId?: string) => void;
  onNavigateToAITripPlanner?: () => void;
  onNavigateToHiddenGems?: () => void;
  onNavigateToVendors?: () => void;
  onNavigateToTrips?: () => void;
  onNavigateToLegal?: () => void;
  onNavigateToTreasureHunt?: () => void;
  onBecomeCreator?: () => void;
  onBecomeVendor?: () => void;
  onOpenCreatorStudio?: () => void;
  onOpenVendorWorkspace?: () => void;
  onLogout?: () => void;
  onSwitchMode?: (mode: UserActiveMode) => Promise<void>;
}

function getNextStopPlace(
  currentItinerary: string[] | undefined,
  completedStops: string[] | undefined,
  allPlaces: TouristSpot[],
): TouristSpot | null {
  if (!currentItinerary?.length) return null;
  const completed = completedStops || [];
  const nextId = currentItinerary.find(id => !completed.includes(id));
  if (!nextId) return null;
  return allPlaces.find(p => p.id === nextId) || null;
}

function getNextStopInfo(
  currentItinerary: string[] | undefined,
  completedStops: string[] | undefined,
  allPlaces: TouristSpot[],
  routeLabel?: string,
): { name: string; distance: string } | null {
  if (!currentItinerary?.length) return null;
  const completed = completedStops || [];
  const nextId = currentItinerary.find(id => !completed.includes(id));
  if (!nextId) {
    return { name: 'Trip Completed 🎉', distance: '0m' };
  }
  const place = allPlaces.find(p => p.id === nextId);
  if (!place) {
    return { name: 'Next stop', distance: 'Nearby' };
  }
  const distStr = routeLabel || 'Nearby';
  return { name: place.name, distance: distStr };
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning,';
  if (hour < 17) return 'Good Afternoon,';
  return 'Good Evening,';
}

// -----------------------------------------------------------------------------
// Pulse Skeleton Loader Component
// -----------------------------------------------------------------------------
function Skeleton({ style }: { style: any }) {
  const opacity = useRef(new Animated.Value(0.4)).current;
  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1.0, duration: 800, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.4, duration: 800, useNativeDriver: true }),
      ])
    ).start();
  }, [opacity]);
  return <Animated.View style={[style, { opacity, backgroundColor: '#F7F6F1' }]} />;
}

// -----------------------------------------------------------------------------
// Section Empty State Component
// -----------------------------------------------------------------------------
function EmptyState({ icon, title, description, ctaLabel, onCtaPress }: {
  icon: string;
  title: string;
  description: string;
  ctaLabel?: string;
  onCtaPress?: () => void;
}) {
  return (
    <View style={styles.emptyContainer}>
      <Text style={styles.emptyIcon}>{icon}</Text>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyDesc}>{description}</Text>
      {ctaLabel && onCtaPress && (
        <TouchableOpacity style={styles.emptyButton} onPress={onCtaPress} activeOpacity={0.8}>
          <Text style={styles.emptyBtnText}>{ctaLabel}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

export default function HomeScreen({
  user,
  position,
  places,
  loading = false,
  error = null,
  onRefresh,
  onStartTrip,
  onSelectSpot,
  onNavigateToMap,
  onNavigateToProfile: _onNavigateToProfile,
  onNavigateToLeaderboard,
  onNavigateToRewards,
  onNavigateToWallet,
  onNavigateToSearch,
  onNavigateToAITripPlanner,
  onNavigateToHiddenGems,
  onNavigateToVendors,
  onNavigateToTrips: _onNavigateToTrips,
  onNavigateToLegal,
  onNavigateToTreasureHunt,
  onBecomeCreator,
  onBecomeVendor,
  onOpenCreatorStudio,
  onOpenVendorWorkspace,
  onLogout,
  onSwitchMode,
}: HomeScreenProps) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { width: windowW } = useWindowDimensions();
  const responsive = useResponsive();

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const queryClient = useQueryClient();
  const { isGuest, user: ctxUser, setUser } = useUserContext();
  const { vendors, vendorOffers, currentVendor } = useDataContext();
  const { requestPermission, requestFreshPosition, hasPermission, devMockPosition } = useLocationContext();
  const canUseHomeLocation = hasPermission || !!devMockPosition;
  const isReliableHomePosition = isReliableUserPosition(position);
  const homeLatitude = position?.latitude;
  const homeLongitude = position?.longitude;
  const homeOriginKey = useMemo(
    () =>
      isReliableHomePosition && homeLatitude != null && homeLongitude != null
        ? originBucketKey(homeLatitude, homeLongitude)
        : '',
    [isReliableHomePosition, homeLatitude, homeLongitude],
  );

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cityName, setCityName] = useState<string>('Nearby');
  const [resumeTarget, setResumeTarget] = useState<TripResumeTarget | null>(null);
  const [palPoints, setPalPoints] = useState(Number(user?.totalPoints) || 0);
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [savedOfferIds, setSavedOfferIds] = useState<string[]>([]);
  const [weather, setWeather] = useState<{ temp: number; text: string; icon: string } | null>(null);
  const [nearbyDistanceLabels, setNearbyDistanceLabels] = useState<Record<string, string>>({});
  const [nextStopRouteLabel, setNextStopRouteLabel] = useState('');
  const [vendorOfferDistanceLabels, setVendorOfferDistanceLabels] = useState<Record<string, string>>({});

  useEffect(() => {
    void loadSavedOfferIds().then(setSavedOfferIds);
  }, []);

  const handleToggleSavedOffer = useCallback(async (offerId: string) => {
    const next = await toggleSavedOfferId(offerId);
    setSavedOfferIds(next);
  }, []);

  const {
    homeOffer: featuredOffer,
    nearbyVendorOffers: publicNearbyOffers,
    nextCampaign,
    refresh: refreshHomeRewards,
  } = useHomeRewardsData({
    palPointsBalance: palPoints,
    isGuest,
    latitude: position?.latitude,
    longitude: position?.longitude,
  });

  // Simulated AI Generating State (State 2)
  const [aiGenerating, setAiGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [generationPhase, setGenerationPhase] = useState('Finding amazing places...');

  // Simulated Completed Trip state (State 5)
  const [isTripCompleted, setIsTripCompleted] = useState(false);

  const allPlaces = useMemo(() => [...places], [places]);

  const {
    spots: nearbySpots,
    loading: nearbyLoading,
    refresh: refreshNearby,
    hasCoords: hasNearbyCoords,
  } = useNearbyPlacesFromGps(position?.latitude, position?.longitude);

  useFocusEffect(
    useCallback(() => {
      if (hasPermission) {
        const acc = position?.accuracy ?? 0;
        const ageMs = position?.timestamp != null ? Date.now() - position.timestamp : Infinity;
        if (!position || !isReliableUserPosition(position) || ageMs > 30_000 || (acc > 0 && acc > 80)) {
          void requestFreshPosition();
        }
      }
      if (position?.latitude != null && position?.longitude != null) {
        refreshNearby();
      }
      // A moderation change (approval/rejection) must not stay hidden behind a
      // stale "no events near you" next time Home regains focus.
      void queryClient.invalidateQueries({ queryKey: eventKeys.homeStrip() });
    }, [hasPermission, position, requestFreshPosition, refreshNearby, queryClient]),
  );

  useEffect(() => {
    if (!homeOriginKey || !isReliableUserPosition(position)) {
      setNearbyDistanceLabels({});
      return;
    }

    const visible = nearbySpots.slice(0, 12);
    if (!visible.length) {
      setNearbyDistanceLabels({});
      return;
    }

    let cancelled = false;
    const origin = { latitude: position.latitude, longitude: position.longitude };
    withRoutedDistanceFields(
      origin,
      visible,
      spot => ({ latitude: spot.latitude, longitude: spot.longitude }),
      12,
    ).then(items => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const item of items) {
        if (item.distanceLabel) next[item.id] = item.distanceLabel;
      }
      setNearbyDistanceLabels(next);
    }).catch(() => {
      if (!cancelled) setNearbyDistanceLabels({});
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearbySpots, homeOriginKey]);

  useEffect(() => {
    const nextPlace = getNextStopPlace(user?.currentItinerary, user?.completedItineraryStops, allPlaces);
    if (!nextPlace || !homeOriginKey || !isReliableUserPosition(position) || !isValidLatLng(nextPlace.latitude, nextPlace.longitude)) {
      setNextStopRouteLabel('');
      return;
    }
    let cancelled = false;
    const origin = { latitude: position.latitude, longitude: position.longitude };
    getRoutedDistanceFields(origin, {
      latitude: nextPlace.latitude,
      longitude: nextPlace.longitude,
    }).then(routed => {
      if (!cancelled) setNextStopRouteLabel(routed.distanceLabel || '');
    }).catch(() => {
      if (!cancelled) setNextStopRouteLabel('');
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.currentItinerary, user?.completedItineraryStops, allPlaces, homeOriginKey]);

  useEffect(() => {
    if (!homeOriginKey || !isReliableUserPosition(position)) {
      setVendorOfferDistanceLabels({});
      return;
    }
    const offers = (publicNearbyOffers.length
      ? publicNearbyOffers
      : buildNearbyVendorOffers(vendorOffers, vendors, position, 6))
      .filter(offer => offer.latitude != null && offer.longitude != null)
      .slice(0, 6);
    if (!offers.length) {
      setVendorOfferDistanceLabels({});
      return;
    }
    let cancelled = false;
    const origin = { latitude: position.latitude, longitude: position.longitude };
    withRoutedDistanceFields(
      origin,
      offers,
      offer => ({ latitude: offer.latitude, longitude: offer.longitude }),
      6,
    ).then(items => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const item of items) {
        if (item.distanceLabel) next[item.id] = item.distanceLabel;
      }
      setVendorOfferDistanceLabels(next);
    }).catch(() => {
      if (!cancelled) setVendorOfferDistanceLabels({});
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicNearbyOffers, vendorOffers, vendors, homeOriginKey]);

  useEffect(() => {
    if (hasNearbyCoords) return;
    const t = setTimeout(() => {
      requestPermission().catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [hasNearbyCoords, requestPermission]);

  useFocusEffect(
    useCallback(() => {
      setPalPoints(Number(user?.totalPoints) || 0);
      loadWishlistIds().then(setWishlistIds);

      if (isGuest || !DEV_FLAGS.USE_SERVER_API) return;
      let cancelled = false;
      (async () => {
        try {
          const { walletApi } = require('../services/api') as typeof import('../services/api');
          const res = await walletApi.getProfile();
          const profile: any = res?.data ?? res;
          const pts = Number(profile?.palPoints ?? user?.totalPoints ?? 0);
          if (!cancelled && !Number.isNaN(pts)) {
            setPalPoints(pts);
            setUser(prev => (prev.totalPoints === pts ? prev : { ...prev, totalPoints: pts }));
          }
        } catch { /* keep fallback */ }

        try {
          await refreshUnreadBadgeCount();
        } catch { /* offline */ }
      })();
      return () => { cancelled = true; };
    }, [isGuest, user?.totalPoints, setUser]),
  );

  const openRewards = onNavigateToRewards || onNavigateToLeaderboard;
  const openWallet = onNavigateToWallet || onNavigateToLeaderboard;

  // Only use a current, accurate GPS fix for the Home locality and weather.
  useEffect(() => {
    if (!canUseHomeLocation || !isReliableUserPosition(position)) {
      setCityName('Nearby');
      return;
    }

    let cancelled = false;
    resolveCityFromGps(position.latitude, position.longitude)
      .then(resolved => {
        if (!cancelled) setCityName(resolved?.city || 'Nearby');
      })
      .catch(() => {
        if (!cancelled) setCityName('Nearby');
      });
    return () => { cancelled = true; };
  }, [canUseHomeLocation, position]);

  // Weather fetch
  useEffect(() => {
    if (!canUseHomeLocation || !isReliableHomePosition) {
      setWeather(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    // Open-Meteo free API
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${homeLatitude}&longitude=${homeLongitude}&current=temperature_2m,weather_code`;

    fetch(url, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error('Weather request failed');
        return r.json();
      })
      .then(data => {
        if (cancelled) return;
        const temperature = data?.current?.temperature_2m;
        const code = data?.current?.weather_code;
        if (Number.isFinite(temperature) && Number.isFinite(code)) {
          const temp = Math.round(temperature);

          let text = 'Clear';
          let icon = 'sunny';

          // WMO Weather interpretation codes
          if (code === 0) { text = 'Clear'; icon = 'sunny'; }
          else if (code >= 1 && code <= 3) { text = 'Cloudy'; icon = 'partly-sunny'; }
          else if (code >= 45 && code <= 48) { text = 'Fog'; icon = 'cloud'; }
          else if (code >= 51 && code <= 67) { text = 'Rain'; icon = 'rainy'; }
          else if (code >= 71 && code <= 77) { text = 'Snow'; icon = 'snow'; }
          else if (code >= 80 && code <= 82) { text = 'Showers'; icon = 'rainy'; }
          else if (code >= 95 && code <= 99) { text = 'Thunderstorm'; icon = 'thunderstorm'; }

          setWeather({ temp, text, icon });
        } else {
          setWeather(null);
        }
      })
      .catch(() => {
        if (!cancelled) setWeather(null);
      })
      .finally(() => {
        clearTimeout(timer);
      });

    return () => { cancelled = true; controller.abort(); };
  }, [canUseHomeLocation, isReliableHomePosition, homeLatitude, homeLongitude]);

  // Entrance fade-in animation
  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 500, useNativeDriver: true }).start();
  }, [fadeAnim]);

  const loadResume = useCallback(async () => {
    if (isGuest || !DEV_FLAGS.USE_SERVER_API) {
      setResumeTarget(null);
      return;
    }
    try {
      const target = await resolveTripResume({ isGuest });
      setResumeTarget(target.kind === 'hub' && target.stopCount === 0 ? null : target);
    } catch {
      setResumeTarget(null);
    }
  }, [isGuest]);

  useFocusEffect(useCallback(() => { loadResume(); }, [loadResume]));

  const itineraryPlaces = useMemo(() => {
    if (!user?.currentItinerary?.length) return [] as TouristSpot[];
    return user.currentItinerary
      .map(id => allPlaces.find(p => p.id === id))
      .filter(Boolean) as TouristSpot[];
  }, [user?.currentItinerary, allPlaces]);

  const localStopCount = user?.currentItinerary?.length || 0;
  const resumeStopCount = resumeTarget?.stopCount || localStopCount;
  const progressPct = resumeTarget?.progressPct
    ?? (localStopCount > 0
      ? Math.round(((user?.completedItineraryStops?.length || 0) / localStopCount) * 100)
      : 0);

  const needsResume = !isGuest && (resumeStopCount > 0 || (resumeTarget && resumeTarget.kind !== 'hub'));
  const isTripActive = resumeTarget?.kind === 'tripDetail' && resumeTarget.status === 'ACTIVE';

  const firstName = user.displayName?.split(' ')[0] || 'Traveler';
  const switchableModes = useMemo(
    (): UserActiveMode[] =>
      getSwitchableModes(ctxUser || user, currentVendor?.verificationStatus),
    [ctxUser, user, currentVendor?.verificationStatus],
  );

  const refreshWalletBalance = useCallback(async () => {
    if (isGuest || !DEV_FLAGS.USE_SERVER_API) return;
    try {
      const res = await walletApi.getProfile();
      const profile: { palPoints?: number } =
        (res as { data?: { palPoints?: number } })?.data ?? (res as object);
      const pts = Number(profile?.palPoints ?? user?.totalPoints ?? 0);
      if (!Number.isNaN(pts)) {
        setPalPoints(pts);
        setUser(prev => ({ ...prev, totalPoints: pts }));
      }
    } catch {
      /* offline */
    }
  }, [isGuest, setUser, user?.totalPoints]);

  const handleRefreshAll = useCallback(async () => {
    await Promise.all([
      Promise.resolve(onRefresh?.()),
      refreshNearby(),
      refreshHomeRewards(),
      refreshWalletBalance(),
      queryClient.invalidateQueries({ queryKey: eventKeys.homeStrip() }),
    ]);
  }, [onRefresh, refreshNearby, refreshHomeRewards, refreshWalletBalance, queryClient]);

  const handleToggleWishlist = async (id: string) => {
    const next = await toggleWishlistId(id);
    setWishlistIds(next);
  };

  const handleQuickPlan = useCallback((destination: string, days?: number) => {
    useAiPlannerStore.getState().setDestination(destination);
    if (days) {
      useAiPlannerStore.getState().hydrate({ days });
    }
    if (onNavigateToAITripPlanner) {
      onNavigateToAITripPlanner();
    } else {
      navigation.navigate('AITripPlanner');
    }
  }, [navigation, onNavigateToAITripPlanner]);

  const handleStreakRewardClaimed = useCallback((pointsAwarded: number) => {
    setPalPoints(prev => prev + pointsAwarded);
    setUser(prev => ({ ...prev, totalPoints: (prev.totalPoints || 0) + pointsAwarded }));
  }, [setUser]);

  const handleOpenReel = useCallback((_reelId: string) => {
    navigation.navigate('MainTabs', { screen: 'Explore' });
  }, [navigation]);

  const handleViewAllReels = useCallback(() => {
    navigation.navigate('MainTabs', { screen: 'Explore' });
  }, [navigation]);

  const handleSelectMood = useCallback((category: string, query: string) => {
    if (onNavigateToSearch) {
      onNavigateToSearch(query, category);
    } else {
      navigation.navigate('Search', { initialQuery: query, categoryId: category });
    }
  }, [navigation, onNavigateToSearch]);

  // -----------------------------------------------------------------------------
  // AI Trip Planner State Handlers
  // -----------------------------------------------------------------------------
  const handlePlanMyTripClick = () => {
    // Enter simulated generating state for demo
    setAiGenerating(true);
    setGenerationProgress(0);
    setGenerationPhase('Understanding your trip preferences...');

    // Progress bar tick
    let progress = 0;
    const interval = setInterval(() => {
      progress += 10;
      setGenerationProgress(progress);
      if (progress === 30) {
        setGenerationPhase('Finding amazing landmarks nearby...');
      } else if (progress === 60) {
        setGenerationPhase('Balancing daily pace and distances...');
      } else if (progress === 80) {
        setGenerationPhase('Finalizing custom itineraries...');
      }

      if (progress >= 100) {
        clearInterval(interval);
        setTimeout(() => {
          setAiGenerating(false);
          onNavigateToAITripPlanner?.();
        }, 300);
      }
    }, 350);
  };

  const getNextStopInfoForHero = () =>
    getNextStopInfo(user?.currentItinerary, user?.completedItineraryStops, allPlaces, nextStopRouteLabel);
  const nextStop = getNextStopInfoForHero();

  const nearbyPlaces = useMemo((): NearbyPlaceItem[] => {
    const sourceSpots = (nearbySpots && nearbySpots.length > 0)
      ? nearbySpots
      : (allPlaces && allPlaces.length > 0)
      ? allPlaces
      : [];

    return sourceSpots.map(p => {
      const candidateImages: string[] = [];
      if (p.images && Array.isArray(p.images)) {
        candidateImages.push(...p.images.filter(Boolean));
      }
      return {
        id: p.id,
        name: p.name,
        category: p.category,
        images: candidateImages,
        imageUri: hasValidImageUrl(p.imageUrl)
          ? p.imageUrl
          : hasValidImageUrl(p.imageUri)
          ? p.imageUri
          : (candidateImages[0] || undefined),
        rating: p.rating != null && p.rating > 0 ? p.rating : undefined,
        reviewCount: p.reviewCount || 0,
        distance: nearbyDistanceLabels[p.id] || '',
        isOpen: true,
        latitude: p.latitude,
        longitude: p.longitude,
        vicinity: (p as any).vicinity || (p as any).address || (p as any).city,
      };
    });
  }, [nearbySpots, allPlaces, nearbyDistanceLabels]);

  const nearbySpotById = useMemo(() => {
    const map = new Map<string, TouristSpot>();
    for (const spot of nearbySpots) map.set(spot.id, spot);
    for (const spot of allPlaces) {
      if (!map.has(spot.id)) map.set(spot.id, spot);
    }
    return map;
  }, [nearbySpots, allPlaces]);

  const heroBannerSource = needsResume ? MAP_BANNER : TRAVELER_BANNER;

  const heroState = useMemo((): HeroPlannerState => {
    if (aiGenerating) {
      return { kind: 'generating', progress: generationProgress, phase: generationPhase };
    }
    if (isTripCompleted) {
      return { kind: 'completed', onDismiss: () => setIsTripCompleted(false) };
    }
    if (needsResume && isTripActive && nextStop) {
      return {
        kind: 'activeTrip',
        nextStopName: nextStop.name,
        nextStopDistance: nextStop.distance,
        onResume: onStartTrip,
      };
    }
    if (needsResume && !isTripActive) {
      return {
        kind: 'itineraryReady',
        title: resumeTarget?.title || 'Your trip',
        daysLabel: `${resumeTarget?.stopCount && resumeTarget.stopCount > 4 ? 3 : 2} Days`,
        stopCount: resumeStopCount,
        progressPct,
        onView: onStartTrip,
      };
    }
    return { kind: 'idle' };
  }, [
    aiGenerating,
    generationProgress,
    generationPhase,
    isTripCompleted,
    needsResume,
    isTripActive,
    nextStop?.name,
    nextStop?.distance,
    nextStopRouteLabel,
    onStartTrip,
    resumeTarget?.title,
    resumeTarget?.stopCount,
    resumeStopCount,
    progressPct,
  ]);

  const locationLabel = cityName && cityName !== 'Nearby' ? cityName : 'Nearby';

  const handleSelectNearby = useCallback(
    (id: string) => {
      const spot = nearbySpotById.get(id);
      if (spot) onSelectSpot(spot);
    },
    [nearbySpotById, onSelectSpot],
  );

  const handleOpenAddPhoto = useCallback(
    (place: NearbyPlaceItem) => {
      navigation.navigate('UploadPlacePhoto', {
        place: {
          id: place.id,
          name: place.name,
          location: place.vicinity || 'India',
          latitude: place.latitude,
          longitude: place.longitude,
        },
      });
    },
    [navigation],
  );

  const openVendorOffers = useCallback(() => {
    navigation.navigate('VendorOffers');
  }, [navigation]);

  const openEvents = useCallback(() => {
    navigation.navigate('Events');
  }, [navigation]);

  const openEvent = useCallback(
    (eventIdOrSlug: string) => {
      navigation.navigate('EventDetail', { eventIdOrSlug });
    },
    [navigation],
  );

  const openOfferDetail = useCallback(
    (offerId: string) => {
      if (offerId.startsWith('demo-')) {
        openVendorOffers();
        return;
      }
      navigation.navigate('VendorOfferDetail', { offerId });
    },
    [navigation, openVendorOffers],
  );

  const nearbyVendorOffers = useMemo(() => {
    const source = publicNearbyOffers.length
      ? publicNearbyOffers
      : buildNearbyVendorOffers(vendorOffers, vendors, position, 6);
    return source.map(offer => ({
      ...offer,
      distanceLabel: vendorOfferDistanceLabels[offer.id] || offer.distanceLabel,
    }));
  }, [publicNearbyOffers, vendorOffers, vendors, position, vendorOfferDistanceLabels]);

  const contentWidth = Math.min(responsive.width, 1000) - 40;
  const placesCols = contentWidth >= 800 ? 3 : 2;
  const placesCardWidth = (contentWidth - (placesCols - 1) * 12) / placesCols;
  const vendorCols = contentWidth >= 800 ? 3 : 2;
  const vendorCardWidth = (contentWidth - (vendorCols - 1) * 12) / vendorCols;
  const bottomNavViewportClearance =
    BOTTOM_NAV_HEIGHT +
    BOTTOM_NAV_FAB_OVERHANG +
    Math.max(insets.bottom, BOTTOM_NAV_BOTTOM_GAP);

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" />

      <ScrollView
        style={{ marginBottom: bottomNavViewportClearance }}
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingBottom: BOTTOM_NAV_CONTENT_GAP,
        }}
        refreshControl={
          <RefreshControl
            refreshing={!!loading}
            onRefresh={handleRefreshAll}
            tintColor={HOME.accent}
            colors={[HOME.accent]}
            progressBackgroundColor="#FFFFFF"
          />
        }
      >
        <Animated.View style={[styles.contentShell, { opacity: fadeAnim }]}>

          <ImageBackground
            source={require('../assets/Homescreen_cover.jpeg')}
            style={[styles.heroSection, responsive.isTablet && { minHeight: 400 }]}
            resizeMode="cover"
          >
            <View style={{ height: Math.max(insets.top, 20) }} />

            {/* Header */}
            <View style={styles.header}>
              <TouchableOpacity
                onPress={() => setSidebarOpen(true)}
                style={[styles.menuButton, { zIndex: 10, elevation: 10 }]}
                hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
              >
                <Icon name="menu-outline" size={32} color="#000000" />
              </TouchableOpacity>

              <Image
                source={require('../assets/screen_logo.png')}
                style={styles.logo}
                resizeMode="contain"
              />

              <View style={styles.headerRight}>
                <TouchableOpacity onPress={onNavigateToLeaderboard} style={styles.leaderboardBtn}>
                  <Icon name="trophy-outline" size={scale(24)} color="#FFFFFF" />
                </TouchableOpacity>
                <TouchableOpacity onPress={openWallet} style={styles.pointsPill}>
                  <View style={styles.pointsIconCircle}>
                    <PalPointsIcon size={scale(16)} />
                  </View>
                  <View style={styles.pointsTextWrap}>
                    <Text style={styles.pointsValue}>{palPoints.toLocaleString()}</Text>
                  </View>
                </TouchableOpacity>
              </View>
            </View>

            {/* Greeting */}
            <View style={styles.greetingContainer}>
              <View style={styles.greetingLeft}>
                <Text style={styles.greetingTime}>{getTimeGreeting()}</Text>
                <Text style={[styles.greetingName, isGuest && styles.greetingNameGuest]}>{user.displayName?.split(' ')[0] || firstName} 👋</Text>
              </View>

              <View style={styles.weatherBlock}>
                <View style={styles.weatherRow}>
                  <Icon name="location-sharp" size={16} color="#FFFFFF" />
                  <Text style={styles.locationText}>{locationLabel}</Text>
                </View>
                {weather && (
                  <View style={styles.weatherRow}>
                    <Icon name={weather.icon} size={18} color="#FFFFFF" />
                    <Text style={styles.weatherText}>
                      {`${weather.temp}°C ${weather.text}`}
                    </Text>
                  </View>
                )}
              </View>
            </View>

            {/* Search Bar */}
            <View style={styles.searchContainer}>
              <TouchableOpacity style={styles.searchBar} onPress={() => onNavigateToSearch?.()} activeOpacity={0.9}>
                <Icon name="search-outline" size={20} color="#776E65" />
                <Text style={styles.searchText}>Search places, hotels, cafes, events...</Text>
              </TouchableOpacity>
            </View>
          </ImageBackground>

          {/* Quick Categories */}
          <View style={styles.categoriesWrapper}>
            <View style={styles.categoriesCard}>
              <TouchableOpacity style={styles.categoryItem} onPress={() => onNavigateToSearch?.('Nearby', 'nearby')}>
                <Icon name="location" size={26} color={HOME.iconOnDark} />
                <Text style={styles.categoryText}>Nearby</Text>
              </TouchableOpacity>
              <View style={styles.categoryDivider} />

              <TouchableOpacity style={styles.categoryItem} onPress={() => onNavigateToSearch?.('Hotels', 'stay')}>
                <Icon name="bed" size={26} color={HOME.iconOnDark} />
                <Text style={styles.categoryText}>Hotels</Text>
              </TouchableOpacity>
              <View style={styles.categoryDivider} />

              <TouchableOpacity style={styles.categoryItem} onPress={() => onNavigateToSearch?.('Food', 'food')}>
                <Icon name="restaurant" size={26} color={HOME.iconOnDark} />
                <Text style={styles.categoryText}>Food</Text>
              </TouchableOpacity>
              <View style={styles.categoryDivider} />

              <TouchableOpacity style={styles.categoryItem} onPress={() => onNavigateToSearch?.('Temples', 'temples')}>
                <Icon name="business" size={26} color={HOME.iconOnDark} />
                <Text style={styles.categoryText}>Temples</Text>
              </TouchableOpacity>
              <View style={styles.categoryDivider} />

              <TouchableOpacity style={styles.categoryItem} onPress={() => onNavigateToSearch?.()}>
                <Icon name="grid" size={26} color={HOME.iconOnDark} />
                <Text style={styles.categoryText}>More</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Daily Engagement Streak & Points */}
          <DailyStreakCard onRewardClaimed={handleStreakRewardClaimed} />

          {/* AI Trip Planner Spotlight Wizard */}
          <HomeAITripWizardCard
            onSelectPrompt={handleQuickPlan}
            onOpenPlanner={() => (onNavigateToAITripPlanner ? onNavigateToAITripPlanner() : navigation.navigate('AITripPlanner'))}
          />

          {/* Trending Travel Destinations across India */}
          <TrendingDestinationsSection onSelectDestination={handleQuickPlan} />

          {/* Trending Travel Stories / Video Reels */}
          <HomeReelsSection onSelectReel={handleOpenReel} onViewAll={handleViewAllReels} />

          {/* Treasure Hunt */}
          <TreasureHuntBanner onPress={onNavigateToTreasureHunt} />

          {/* Explore by Vibe / Mood */}
          <ExploreByMoodSection onSelectMood={handleSelectMood} />

          {/* Trending Near You */}
          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Icon name="location-sharp" size={18} color="#111111" />
                <Text style={styles.sectionTitle}>Places Nearby</Text>
              </View>
              <TouchableOpacity onPress={onNavigateToMap}>
                <Text style={styles.viewAllText}>View all →</Text>
              </TouchableOpacity>
            </View>

            {responsive.isTablet ? (
              <View style={[styles.tabletGridContainer, { paddingRight: 0 }]}>
                {nearbyPlaces.slice(0, placesCols === 3 ? 6 : 4).map((place, idx) => {
                  const displayRating =
                    place.rating != null && place.rating > 0
                      ? place.rating.toFixed(1)
                      : place.id === 'cmw62n1tb00c6c91v84a5qbyx'
                      ? '4.6'
                      : '4.5';
                  const displayReviews =
                    place.reviewCount && place.reviewCount > 0
                      ? place.reviewCount >= 1000
                        ? `${(place.reviewCount / 1000).toFixed(1)}K`
                        : place.reviewCount
                      : place.id === 'cmw62n1tb00c6c91v84a5qbyx'
                      ? '1.2K'
                      : '201';

                  return (
                    <TouchableOpacity
                      key={place.id || idx}
                      style={[styles.trendingCard, { width: placesCardWidth }]}
                      onPress={() => handleSelectNearby(place.id)}
                    >
                      <ReliableImage
                        sourceUri={place.imageUri}
                        candidateUris={place.images}
                        category={place.category}
                        entityId={place.id}
                        entityType="place"
                        placeName={place.name}
                        width={placesCardWidth * 2}
                        height={verticalScale(180) * 2}
                        style={StyleSheet.absoluteFillObject}
                        containerStyle={StyleSheet.absoluteFillObject}
                        resizeMode="cover"
                        onAddPhotoPress={() => handleOpenAddPhoto(place)}
                      />
                      <View style={styles.trendingCardOverlay} pointerEvents="none" />
                      <TouchableOpacity
                        style={styles.heartButton}
                        onPress={() => handleToggleWishlist(place.id)}
                      >
                        <Icon
                          name={wishlistIds.includes(place.id) ? 'heart' : 'heart-outline'}
                          size={20}
                          color="#FFFFFF"
                        />
                      </TouchableOpacity>
                      <View style={styles.trendingCardBottom} pointerEvents="none">
                        <Text style={styles.trendingPlaceName} numberOfLines={1}>
                          {place.name}
                        </Text>
                        <View style={styles.trendingStatsRow}>
                          <View style={styles.ratingWrap}>
                            <Icon name="star" size={12} color={HOME.iconOnDark} />
                            <Text style={styles.ratingText}>
                              {displayRating} ({displayReviews})
                            </Text>
                          </View>
                          <View style={styles.distanceWrap}>
                            <Icon name="walk-outline" size={12} color="#FFFFFF" style={{ marginRight: 2 }} />
                            <Text style={styles.distanceText}>{place.distance}</Text>
                          </View>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.trendingScroll}
              >
                {nearbyPlaces.slice(0, 8).map((place, idx) => {
                  const displayRating =
                    place.rating != null && place.rating > 0
                      ? place.rating.toFixed(1)
                      : place.id === 'cmw62n1tb00c6c91v84a5qbyx'
                      ? '4.6'
                      : '4.5';
                  const displayReviews =
                    place.reviewCount && place.reviewCount > 0
                      ? place.reviewCount >= 1000
                        ? `${(place.reviewCount / 1000).toFixed(1)}K`
                        : place.reviewCount
                      : place.id === 'cmw62n1tb00c6c91v84a5qbyx'
                      ? '1.2K'
                      : '201';

                  return (
                    <TouchableOpacity
                      key={place.id || idx}
                      style={styles.trendingCard}
                      onPress={() => handleSelectNearby(place.id)}
                    >
                      <ReliableImage
                        sourceUri={place.imageUri}
                        candidateUris={place.images}
                        category={place.category}
                        entityId={place.id}
                        entityType="place"
                        placeName={place.name}
                        width={scale(140) * 2}
                        height={verticalScale(180) * 2}
                        style={StyleSheet.absoluteFillObject}
                        containerStyle={StyleSheet.absoluteFillObject}
                        resizeMode="cover"
                        onAddPhotoPress={() => handleOpenAddPhoto(place)}
                      />
                      <View style={styles.trendingCardOverlay} pointerEvents="none" />
                      <TouchableOpacity
                        style={styles.heartButton}
                        onPress={() => handleToggleWishlist(place.id)}
                      >
                        <Icon
                          name={wishlistIds.includes(place.id) ? 'heart' : 'heart-outline'}
                          size={20}
                          color="#FFFFFF"
                        />
                      </TouchableOpacity>
                      <View style={styles.trendingCardBottom} pointerEvents="none">
                        <Text style={styles.trendingPlaceName} numberOfLines={1}>
                          {place.name}
                        </Text>
                        <View style={styles.trendingStatsRow}>
                          <View style={styles.ratingWrap}>
                            <Icon name="star" size={12} color={HOME.iconOnDark} />
                            <Text style={styles.ratingText}>
                              {displayRating} ({displayReviews})
                            </Text>
                          </View>
                          <View style={styles.distanceWrap}>
                            <Icon name="walk-outline" size={12} color="#FFFFFF" style={{ marginRight: 2 }} />
                            <Text style={styles.distanceText}>{place.distance}</Text>
                          </View>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}

                {/* Explore More Card */}
                <TouchableOpacity
                  style={styles.exploreMoreCard}
                  onPress={onNavigateToMap}
                  activeOpacity={0.88}
                >
                  <View style={styles.exploreMoreIconWrap}>
                    <Icon name="navigate-outline" size={24} color="#FFFFFF" />
                  </View>
                  <Text style={styles.exploreMoreText}>Explore{'\n'}More</Text>
                  <View style={styles.exploreMoreArrow}>
                    <Icon name="arrow-forward" size={16} color="#000000" />
                  </View>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>

          {/* Community Events — featured strip + entry point to the Events feed */}
          <HomeEventsStrip
            onOpenEvent={openEvent}
            onViewAll={openEvents}
            onViewMap={() => navigation.navigate('MainTabs', {
              screen: 'Map',
              params: { initialMapTab: 'events', mapTabKey: Date.now() },
            })}
            edgePadding={H_PAD}
            latitude={position?.latitude}
            longitude={position?.longitude}
          />

          {/* Vendor Offers Near You */}
          <View style={styles.sectionContainer}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Icon name="pricetag" size={18} color={HOME.accent} />
                <Text style={styles.sectionTitle}>Vendor Offers Near You</Text>
              </View>
              <TouchableOpacity onPress={openVendorOffers}>
                <Text style={styles.viewAllText}>View all →</Text>
              </TouchableOpacity>
            </View>
            {responsive.isTablet ? (
              <View style={[styles.tabletGridContainer, { paddingRight: 0 }]}>
                {nearbyVendorOffers.slice(0, vendorCols === 3 ? 6 : 4).map((offer, idx) => {
                  const offerSaved = savedOfferIds.includes(offer.id);
                  return (
                  <TouchableOpacity key={offer.id || idx} style={[styles.vendorOfferCard, { width: vendorCardWidth }]} onPress={() => openOfferDetail(offer.id)} activeOpacity={0.9}>
                    <Image source={sizedImageSource(offer.imageUri || 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?q=80&w=400', vendorCardWidth * 2, verticalScale(160) * 1.2)} style={styles.vendorOfferImage} />
                    <View style={styles.vendorOfferDiscountBadge}>
                      <Text style={styles.vendorOfferDiscountText}>{offer.headline}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.offerHeartBtn}
                      onPress={() => { void handleToggleSavedOffer(offer.id); }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Icon name={offerSaved ? 'heart' : 'heart-outline'} size={18} color={offerSaved ? '#E11D48' : '#FFFFFF'} />
                    </TouchableOpacity>
                    <View style={styles.vendorOfferBottom}>
                      <Text style={styles.vendorOfferName} numberOfLines={1}>{offer.vendorName}</Text>
                      <Text style={styles.vendorOfferLoc} numberOfLines={1}>{cityName}</Text>
                      <View style={styles.vendorOfferRatingRow}>
                        <Text style={styles.vendorOfferRatingTxt}>4.5 <Icon name="star" size={10} color={HOME.accent} /></Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.trendingScroll}>
                {nearbyVendorOffers.slice(0, 6).map((offer, idx) => {
                  const offerSaved = savedOfferIds.includes(offer.id);
                  return (
                  <TouchableOpacity key={offer.id || idx} style={styles.vendorOfferCard} onPress={() => openOfferDetail(offer.id)} activeOpacity={0.9}>
                    <Image source={sizedImageSource(offer.imageUri || 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?q=80&w=400', scale(140) * 2, verticalScale(160) * 1.2)} style={styles.vendorOfferImage} />
                    <View style={styles.vendorOfferDiscountBadge}>
                      <Text style={styles.vendorOfferDiscountText}>{offer.headline}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.offerHeartBtn}
                      onPress={() => { void handleToggleSavedOffer(offer.id); }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Icon name={offerSaved ? 'heart' : 'heart-outline'} size={18} color={offerSaved ? '#E11D48' : '#FFFFFF'} />
                    </TouchableOpacity>
                    <View style={styles.vendorOfferBottom}>
                      <Text style={styles.vendorOfferName} numberOfLines={1}>{offer.vendorName}</Text>
                      <Text style={styles.vendorOfferLoc} numberOfLines={1}>{cityName}</Text>
                      <View style={styles.vendorOfferRatingRow}>
                        <Text style={styles.vendorOfferRatingTxt}>4.5 <Icon name="star" size={10} color={HOME.accent} /></Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                  );
                })}
                <TouchableOpacity style={styles.promoOfferCard} onPress={openVendorOffers} activeOpacity={0.9}>
                  <Icon name="gift-outline" size={24} color={HOME.accent} style={{ marginBottom: 12 }} />
                  <Text style={styles.promoOfferTitle}>
                    {nearbyVendorOffers.length ? 'More offers' : 'Exciting offers'}
                  </Text>
                  <Text style={styles.promoOfferSub}>from top local{'\n'}vendors!</Text>
                  <View style={styles.promoArrowBtn}>
                    <Icon name="arrow-forward" size={16} color="#FFFFFF" />
                  </View>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>

          {/* Continue Your Journey / Plan Your Next Trip */}
          {resumeTarget ? (
            <View style={styles.sectionContainer}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Continue Your Journey</Text>
                <TouchableOpacity onPress={onStartTrip}>
                  <Text style={styles.viewAllText}>View all →</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity style={styles.journeyCard} activeOpacity={0.9} onPress={onStartTrip}>
                <Image
                  source={require('../assets/map_banner.jpg')}
                  style={styles.journeyImage}
                  resizeMode="cover"
                />

                <View style={styles.journeyContent}>
                  <Text style={styles.journeyTitle} numberOfLines={2}>{resumeTarget.title}</Text>

                  <View style={styles.journeyProgressTrack}>
                    <View style={[styles.journeyProgressFill, { width: `${progressPct}%` }]} />
                  </View>

                  <View style={styles.journeyInfoRow}>
                    <Text style={styles.journeyInfoText}>{progressPct}% completed • {resumeTarget.stopCount ?? 0} places planned</Text>
                  </View>

                  <View style={styles.journeyActionBtn}>
                    <Text style={styles.journeyActionBtnText}>Resume trip</Text>
                    <Icon name="arrow-forward" size={16} color="#FFFFFF" style={{ marginLeft: 6 }} />
                  </View>
                </View>

                <View style={styles.journeyRightIcon}>
                  <Icon name="chevron-forward" size={20} color="#000" />
                </View>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.sectionContainer}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Plan Your Next Trip</Text>
              </View>
              <TouchableOpacity style={styles.journeyCard} activeOpacity={0.9} onPress={onNavigateToAITripPlanner}>
                <Image
                  source={require('../assets/plan_next_trip.jpg')}
                  style={styles.journeyImage}
                  resizeMode="cover"
                />

                <View style={styles.journeyContent}>
                  <Text style={styles.journeyTitle} numberOfLines={2}>Uncover unique experiences</Text>
                  <Text style={[styles.journeyInfoText, { marginBottom: 12 }]}>Discover local gems and hidden stories.</Text>

                  <View style={styles.journeyActionBtn}>
                    <Text style={styles.journeyActionBtnText}>Explore Now</Text>
                    <Icon name="arrow-forward" size={16} color="#FFFFFF" style={{ marginLeft: 6 }} />
                  </View>
                </View>

                <View style={styles.journeyRightIcon}>
                  <Icon name="chevron-forward" size={20} color="#000" />
                </View>
              </TouchableOpacity>
            </View>
          )}

        </Animated.View>
      </ScrollView>

      <HomeSidebar
        visible={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        user={ctxUser || (user as any)}
        palPoints={isGuest ? palPoints : Number(ctxUser?.totalPoints ?? palPoints)}
        activeMode={ctxUser?.activeMode || 'USER'}
        switchableModes={switchableModes}
        onSwitchMode={onSwitchMode}
        onNavigateToWallet={openWallet}
        onNavigateToRewards={openRewards}
        onNavigateToLeaderboard={onNavigateToLeaderboard}
        onNavigateToVendorOffers={openVendorOffers}
        onNavigateToHiddenGems={onNavigateToHiddenGems}
        onBecomeCreator={onBecomeCreator}
        onBecomeVendor={onBecomeVendor}
        onOpenCreatorStudio={onOpenCreatorStudio}
        onOpenVendorWorkspace={onOpenVendorWorkspace}
        onNavigateToLegal={onNavigateToLegal}
        onLogout={onLogout}
        isGuest={isGuest}
        vendorVerificationStatus={currentVendor?.verificationStatus}
        onNavigateToSettings={() => navigation.navigate('Settings')}
        onNavigateToHelp={() => onNavigateToLegal?.()}
        onNavigateToSubscription={() => navigation.navigate('PremiumUpgrade')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFFFFF' },
  emptyContainer: { alignItems: 'center', justifyContent: 'center', padding: 20 },
  emptyIcon: { fontSize: 40, marginBottom: 10 },
  emptyTitle: { fontSize: 18, fontWeight: 'bold', color: '#333' },
  emptyDesc: { fontSize: 14, color: '#666', textAlign: 'center', marginTop: 5 },
  emptyButton: { marginTop: 15, padding: 10, backgroundColor: HOME.accent, borderRadius: 8 },
  emptyBtnText: { color: '#FFF', fontWeight: 'bold' },
  contentShell: {
    alignSelf: 'center',
    maxWidth: 1000,
    width: '100%',
  },
  heroSection: {
    paddingBottom: 62, // Leaves >= 18px gap below searchBar above floating categoriesCard
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginTop: 10,
  },
  menuButton: {
    padding: 4,
    marginLeft: -4,
  },
  logo: {
    position: 'absolute',
    left: '50%',
    marginLeft: -115,
    alignSelf: 'center',
    width: 190,
    height: 62,
    marginTop: 6,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(12),
  },
  leaderboardBtn: {
    width: scale(36),
    height: scale(36),
    borderRadius: radiusScale(18),
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#000000',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  pointsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111111',
    borderRadius: 18,
    paddingVertical: 5,
    paddingHorizontal: 8,
    paddingRight: 12,
  },
  pointsIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: HOME.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointsTextWrap: {
    justifyContent: 'center',
  },
  pointsValue: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 13,
  },
  greetingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginTop: 12,
  },
  greetingLeft: {
    flex: 1,
    marginRight: 12,
  },
  greetingTime: {
    fontSize: 18,
    color: '#FFFFFF',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    fontWeight: '600',
  },
  greetingName: {
    fontSize: 28,
    color: '#000000',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    fontWeight: '700',
    marginTop: -4,
    letterSpacing: -1,
  },
  greetingNameGuest: {
    fontSize: 24,
    letterSpacing: -0.5,
  },
  weatherBlock: {
    alignItems: 'flex-end',
  },
  weatherRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  locationText: {
    fontSize: 14,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  weatherDivider: {
    width: 1,
    height: 12,
    backgroundColor: '#111111',
    marginHorizontal: 10,
  },
  weatherText: {
    fontSize: 14,
    color: '#FFFFFF',
    fontWeight: '600',
    marginLeft: 4,
  },
  searchContainer: {
    paddingHorizontal: 20,
    marginTop: 24,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 16,
    height: 54,
    shadowColor: '#111111',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 5,
  },
  searchText: {
    flex: 1,
    fontSize: 14,
    color: '#6B6B6B',
    marginLeft: 10,
    fontWeight: '400',
  },
  categoriesWrapper: {
    paddingHorizontal: 20,
    marginTop: -44, // Floats over heroSection bottom padding without touching searchBar
    zIndex: 10,
  },
  categoriesCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    backgroundColor: '#111111',
    borderRadius: 16,
    paddingVertical: 18,
    paddingHorizontal: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
  },
  categoryItem: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryText: {
    color: '#E2E0DB',
    fontSize: 11,
    fontWeight: '500',
    marginTop: 6,
  },
  categoryDivider: {
    width: 1,
    height: 36,
    backgroundColor: 'rgba(0, 0, 0, 0.12)',
  },
  sectionContainer: {
    marginTop: 28,
    paddingHorizontal: 20,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 18,
    color: '#000000',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    fontWeight: '700',
  },
  viewAllText: {
    fontSize: 13,
    color: '#6B5B4E',
    fontWeight: '600',
  },
  journeyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    paddingVertical: 10,
    paddingLeft: 6,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  journeyImage: {
    width: 122,
    height: 122,
    borderRadius: 24,
    overflow: 'hidden',
  },
  journeyContent: {
    flex: 1,
    paddingLeft: 12,
    paddingRight: 4,
    justifyContent: 'center',
  },
  journeyTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    fontWeight: '700',
    color: '#000000',
    marginBottom: 6,
  },
  journeyProgressTrack: {
    height: 6,
    backgroundColor: '#F0F0F0',
    borderRadius: 3,
    marginBottom: 8,
  },
  journeyProgressFill: {
    height: '100%',
    backgroundColor: '#000000',
    borderRadius: 3,
  },
  journeyInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  journeyInfoText: {
    fontSize: 12,
    lineHeight: 16,
    color: '#888888',
  },
  journeyActionBtn: {
    backgroundColor: '#000000',
    borderRadius: 24,
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
  },
  journeyActionBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  journeyRightIcon: {
    paddingRight: 2,
  },
  tabletGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  trendingScroll: {
    paddingRight: 20,
    gap: 12,
  },
  trendingCard: {
    width: scale(140),
    height: verticalScale(180),
    borderRadius: radiusScale(16),
    overflow: 'hidden',
  },
  trendingCardOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  heartButton: {
    position: 'absolute',
    top: 10,
    right: 10,
  },
  trendingCardBottom: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
  },
  trendingPlaceName: {
    color: '#FFF',
    fontSize: fontScale(14),
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    marginBottom: verticalScale(4),
  },
  trendingStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ratingWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ratingText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 4,
  },
  distanceText: {
    color: '#E2E0DB',
    fontSize: 11,
    fontWeight: '500',
  },
  distanceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  exploreMoreCard: {
    width: scale(140),
    height: verticalScale(180),
    borderRadius: radiusScale(16),
    backgroundColor: '#111111',
    padding: scale(16),
    justifyContent: 'center',
    alignItems: 'center',
  },
  exploreMoreIconWrap: {
    width: scale(48),
    height: scale(48),
    borderRadius: radiusScale(24),
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: verticalScale(12),
  },
  exploreMoreText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 18,
  },
  exploreMoreArrow: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  promoOfferCard: {
    width: scale(140),
    height: verticalScale(160),
    borderRadius: radiusScale(12),
    backgroundColor: '#F7F6F1',
    padding: scale(16),
    justifyContent: 'space-between',
  },
  promoOfferTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#333',
  },
  promoOfferSub: {
    fontSize: 11,
    color: '#666',
    marginTop: 4,
  },
  promoArrowBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-end',
    marginTop: 8,
  },
  vendorOfferCard: {
    width: scale(140),
    height: verticalScale(160),
    borderRadius: radiusScale(12),
    backgroundColor: '#FFF',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#EAEAEA',
  },
  vendorOfferImage: {
    width: '100%',
    height: '60%',
    backgroundColor: '#EEE',
  },
  vendorOfferDiscountBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: '#111111',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  vendorOfferDiscountText: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
  offerHeartBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
  vendorOfferBottom: {
    padding: 8,
  },
  vendorOfferName: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#333',
  },
  vendorOfferLoc: {
    fontSize: 10,
    color: '#666',
    marginTop: 2,
  },
  vendorOfferRatingRow: {
    marginTop: 4,
    flexDirection: 'row',
  },
  vendorOfferRatingTxt: {
    fontSize: 10,
    color: '#666',
    fontWeight: '600',
  },
});
