import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Animated,
  ActivityIndicator,
  ScrollView, StatusBar, Linking, Alert,
  Keyboard, useWindowDimensions, Image, Platform,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { SafeWebView, type SafeWebViewRef } from '../components/SafeWebView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/Ionicons';
import Pal from '../design/DesignSystem';
import { getMainTabBarClearance, MAIN_TAB_CONTENT_GAP } from '../design/tabBarLayout';
import { useResponsive } from '../design/responsive';
import { palette } from '../config/theme';

import { launchImageLibrary } from 'react-native-image-picker';
import { useLocationContext } from '../context/LocationContext';
import { useDataContext } from '../context/DataContext';
import { useUserContext } from '../context/UserContext';
import { useToast } from '../context/ToastContext';
import type { TouristSpot, UserProfile, VendorBusiness, UserPosition } from '../types';
import { placesApi, searchApi, uploadApi, vendorsApi } from '../services/api';
import { getPlaceById } from '../services/placesService';
import { userPlaceImagesApi } from '../services/api/userPlaceImages';
import { DEV_FLAGS } from '../config/devFlags';
import RideOptionsSheet from '../components/RideOptionsSheet';
import MapPlaceDetailCard from '../components/MapPlaceDetailCard';
import MapVendorDetailCard from '../components/MapVendorDetailCard';
import MapEventDetailCard from '../components/MapEventDetailCard';
import { MapExploreSearchBar } from '../features/mapExplore/components/MapExploreSearchBar';
import { MapCategoryChips } from '../features/mapExplore/components/MapCategoryChips';
import { MapSegmentControl } from '../features/mapExplore/components/MapSegmentControl';
import { buildMapCategoryChips } from '../features/mapExplore/constants/categoryChips';
import { placeMatchesMapFilter, toMapFeedQueryParams } from '../features/mapExplore/utils/mapPlaceCategory';
import { MapFloatingControls } from '../features/mapExplore/components/MapFloatingControls';
import { MapExploreTheme } from '../features/mapExplore/theme';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/types';
import {
  resolveExplicitMapTab,
  shouldOpenRoutedPlaceOnMap,
  shouldRestoreSavedMapTab,
  type MapLayerTab,
} from '../navigation/vendorReviewFlow';
import { toEventMarkers } from '../features/events/eventMapMarkers';
import { eventsApi } from '../services/api/events';
import { generateLeafletHtml } from '../utils/leafletMapHtml';
import { parseJsonObject } from '../utils/safeJson';
import {
  INDIA_OVERVIEW,
  getMarkerColor,
  getMarkerEmoji,
  getMarkerLabelPriority,
  getMarkerSublabel,
  getMapMarkerConfig,
  normalizeCategory,
  isCommercialPlaceCategory,
  dedupeMapMarkers,
} from '../utils/mapMarkerUtils';
import { cacheItineraryPlace } from '../utils/itineraryPlacesCache';
import { getCachedMapFeed, setCachedMapFeed, getLastMapFeed, setLastMapFeed } from '../utils/mapPlacesCache';
import {
  buildViewportKey,
  getMemoryCachedMapFeed,
  setMemoryCachedMapFeed,
  getMapLimitForZoom,
  viewportsSimilar,
  saveMapSession,
  loadMapSession,
  getMemoryCachedVendors,
  setMemoryCachedVendors,
  getVendorMapVersion,
} from '../utils/mapViewportManager';
import NetInfo from '@react-native-community/netinfo';
import {
  quickAddPlaceToTrip,
  seedDraftTripCache,
  DRAFT_TRIP_ID_KEY,
  isPlaceInItinerary,
  loadItineraryPlaceIdSet,
} from '../utils/quickAddPlace';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { tripsApi } from '../services/api/trips';
import { recordSearchedPlace } from '../utils/passportPlaces';
import {
  formatDistanceFromYou,
  parseLatLng,
  isValidLatLng,
  isInsideIndiaLatLng,
  clampToIndiaLatLng,
  isReliableUserPosition,
  isNavigableUserPosition,
  describeUserPositionRejection,
  NAVIGATION_ACCURACY_MAX_M,
} from '../services/location/distance';
import { useTravelTime } from '../services/location/useTravelTime';
import { originBucketKey } from '../services/location/travelTime';
import { getOSRMRoute } from '../services/routing/osrmService';
import { getTrafficAwareDrivingRoute } from '../services/routing/directionsService';
import { formatDistance, formatDuration } from '../services/location/distance';
import { withRoutedDistanceFields } from '../services/location/routedDistance';
import {
  INTERNAL_ROUTE_CASING_COLOR,
  INTERNAL_ROUTE_COLOR,
} from '../design/directionsTheme';
import { resolveInternalDirectionsDestination } from '../features/mapExplore/utils/internalDirections';
import { mergeMarkersPreservingSelection } from '../features/mapExplore/utils/mapSelectionLifecycle';
import {
  logMapNavigate,
  MAP_NAVIGATE_MESSAGES,
  planMapPlaceNavigate,
} from '../features/mapExplore/utils/mapPlaceNavigate';

/** Street-level zoom for opening Map tab and GPS recenter (good for turn-by-turn context) */
const MAP_TAB_ZOOM = 17;
const MARKER_FOCUS_ZOOM = 16;
const CITY_ZOOM = 13;
const CACHE_TTL = 5 * 60 * 1000;

const MAP_HTML = generateLeafletHtml();

interface MarkerData {
  id: string;
  name: string;
  lat: number;
  lng: number;
  category: string;
  type: 'place' | 'vendor' | 'cluster' | 'event';
  image?: string | null;
  rating?: number;
  reviewCount?: number;
  description?: string;
  shortDescription?: string;
  city?: string;
  state?: string;
  color: string;
  emoji: string;
  sublabel: string;
  distanceKm?: string;
  tags?: string[];
  views?: number;
  businessType?: string;
  phone?: string;
  contactPhone?: string;
  website?: string;
  /** Synthetic row: overview of all DB places in a city */
  isCityGroup?: boolean;
  cityPlaceCount?: number;
  /** Precomputed for zoom-aware labels in the Leaflet WebView */
  labelPriority?: number;
  distance?: string;
  needsImage?: boolean;
  offerBadge?: string | null;
  linkedSpotIds?: string[];
  clusterCount?: number;
  placeIds?: string[];
  entryFee?: number | null;
  estimatedDuration?: number | null;
  likes?: number | null;
  isOpen?: boolean | null;
  /** Community Events layer */
  startDate?: string;
  startTime?: string | null;
  endTime?: string | null;
  isFeatured?: boolean;
  /** Slug or cuid — what EventDetail and share links need. */
  eventIdOrSlug?: string;
}

interface MapScreenProps {
  places?: TouristSpot[];
  vendors?: VendorBusiness[];
  user?: Partial<UserProfile>;
  error?: string | null;
  onRetry?: () => void;
  onSelectSpot?: (spot: { id: string }) => void;
  onSelectVendor?: (vendorId: string) => void;
  onViewVendorContent?: (vendorId: string, vendorName: string, tab?: 'offers' | 'reels') => void;
  onNavigateToMap?: () => void;
  onNavigateToTripBuilder?: () => void;
  onViewItinerary?: (placeId?: string) => void;
  selectedPlaceId?: string;
  selectedPlaceKey?: number;
  selectedVendorId?: string;
  initialMapTab?: MapLayerTab;
  mapTabKey?: number;
  reviewMode?: boolean;
  /**
   * Internal directions request. Every non-ride "take me there" affordance routes
   * through this param so the app reuses the one OSRM + Leaflet pipeline instead
   * of launching an external maps app.
   */
  directions?: {
    latitude: number;
    longitude: number;
    label?: string | null;
    context?: string;
  } | null;
  /** Monotonic token so the same destination can be re-routed on purpose. */
  directionsKey?: number;
}

function getCategoryColor(cat?: string) {
  const c = (cat || '').toLowerCase().trim();
  if (c.includes('forest') || c.includes('nature') || c.includes('park') || c.includes('wildlife')) {
    return { text: '#111111', bg: '#F2F2F2', icon: 'leaf-outline' };
  }
  if (c.includes('adventure') || c.includes('trek') || c.includes('cable') || c.includes('boating')) {
    return { text: '#B84A14', bg: '#FDEEE5', icon: 'compass-outline' };
  }
  if (c.includes('water') || c.includes('lake') || c.includes('fall') || c.includes('beach')) {
    return { text: '#1A4B8C', bg: '#EEF2FB', icon: 'water-outline' };
  }
  if (c.includes('temple') || c.includes('fort') || c.includes('monument') || c.includes('palace')) {
    return { text: '#8A5217', bg: '#FAF0E6', icon: 'location-outline' };
  }
  return { text: '#8A5217', bg: '#FAF0E6', icon: 'location-outline' };
}

function getPlacePillTag(item: MarkerData) {
  const cat = (item.category || '').toLowerCase();
  if (cat.includes('cable') || cat.includes('family') || cat.includes('park')) {
    return { label: 'Family Friendly', icon: 'people', color: '#C2410C' };
  }
  if (item.rating && item.rating >= 4.5) {
    return { label: 'Must Visit', icon: 'star', color: '#B7791F' };
  }
  return { label: 'Popular', icon: 'flame', color: palette.primary };
}

function parsePlaceEntryFee(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (typeof raw !== 'object') return null;
  const ticket = raw as { adult?: unknown; foreigner?: unknown; child?: unknown };
  for (const value of [ticket.adult, ticket.foreigner, ticket.child]) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  }
  return null;
}

export default function MapScreen({
  places: propPlaces,
  vendors: propVendors,
  error: _propError,
  onRetry,
  onSelectSpot: _onSelectSpot,
  onSelectVendor: _onSelectVendor,
  onViewVendorContent,
  onNavigateToTripBuilder: _onNavigateToTripBuilder,
  onViewItinerary: _onViewItinerary,
  selectedPlaceId,
  selectedPlaceKey,
  selectedVendorId,
  initialMapTab,
  mapTabKey,
  reviewMode = false,
  directions,
  directionsKey,
}: MapScreenProps) {
  // useTheme intentionally omitted — unused
  const insets = useSafeAreaInsets();
  const { width: _screenW, height: SCREEN_H } = useWindowDimensions();
  const responsive = useResponsive();
  const tabClearance = getMainTabBarClearance(insets.bottom);
  const { effectivePosition, requestPermission, requestFreshPosition, hasPermission, openLocationSettings } =
    useLocationContext();
  const { vendors: contextVendors } = useDataContext();
  const { user, setUser, isGuest } = useUserContext();
  const { showSuccess, showError } = useToast();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const webViewRef = useRef<SafeWebViewRef>(null);
  const _placesCacheRef = useRef<{ data: MarkerData[]; ts: number } | null>(null);
  const vendorsCache = useRef<{ data: MarkerData[]; ts: number } | null>(null);
  const lastVendorVersionRef = useRef(getVendorMapVersion());
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const effectivePositionRef = useRef<UserPosition | null>(null);
  /** When false, map stays on user search/selection until GPS button is pressed */
  const allowAutoRecenterRef = useRef(true);
  const hasInitialCenteredRef = useRef(false);

  const [selectedMarker, setSelectedMarker] = useState<MarkerData | null>(null);
  const selectedMarkerRef = useRef<MarkerData | null>(null);
  useEffect(() => {
    selectedMarkerRef.current = selectedMarker;
  }, [selectedMarker]);

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [webViewKey, setWebViewKey] = useState(0);
  const [locationRequested, setLocationRequested] = useState(false);
  const [selectedMapCategory, setSelectedMapCategory] = useState('');
  const [mapCategoryChips, setMapCategoryChips] = useState<ReturnType<typeof buildMapCategoryChips>>(
    () => buildMapCategoryChips([]),
  );
  const [mapApiCategoryKeys, setMapApiCategoryKeys] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<MapLayerTab>(
    resolveExplicitMapTab(initialMapTab, reviewMode) ?? 'places',
  );
  const [showFilters, setShowFilters] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [remoteSuggestions, setRemoteSuggestions] = useState<MarkerData[]>([]);
  const [suggestionDistanceLabels, setSuggestionDistanceLabels] = useState<Record<string, string>>({});
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [_placesCache, _setPlacesCache] = useState<Record<string, MarkerData[]>>({});
  const [allPlaces, setAllPlaces] = useState<MarkerData[]>([]);
  const [allVendors, setAllVendors] = useState<MarkerData[]>([]);
  const [allEvents, setAllEvents] = useState<MarkerData[]>([]);
  const [_isLoading, setIsLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isMapFetching, setIsMapFetching] = useState(false);
  const [loadChip, setLoadChip] = useState<{ visible: boolean; message: string }>({ visible: false, message: '' });
  const loadChipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [savedPlaceIds, setSavedPlaceIds] = useState<Set<string>>(new Set());
  const [_placeSavingId, setPlaceSavingId] = useState<string | null>(null);
  const sessionRestoredRef = useRef(false);
  const skipSessionTabRestoreRef = useRef(
    resolveExplicitMapTab(initialMapTab, reviewMode) != null,
  );
  const reviewModeRef = useRef(reviewMode);
  const initialMapTabRef = useRef(initialMapTab);
  const selectedPlaceIdRef = useRef(selectedPlaceId);
  const selectedVendorIdRef = useRef(selectedVendorId);
  reviewModeRef.current = reviewMode;
  initialMapTabRef.current = initialMapTab;
  selectedPlaceIdRef.current = selectedPlaceId;
  selectedVendorIdRef.current = selectedVendorId;
  const pendingSessionMarkerIdRef = useRef<string | null>(null);
  const isOfflineRef = useRef(false);
  const [_loadError, setLoadError] = useState<string | null>(null);
  
  const fetchCounterRef = useRef(0);
  const vendorFetchCounterRef = useRef(0);
  const eventFetchCounterRef = useRef(0);
  const searchGenRef = useRef(0);
  const viewportDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBoundsRef = useRef<{ north: number; south: number; east: number; west: number } | null>(null);
  const lastFetchedBoundsRef = useRef<{ north: number; south: number; east: number; west: number } | null>(null);
  const lastFetchKeyRef = useRef<string | null>(null);
  const lastFetchTsRef = useRef(0);
  const currentZoomRef = useRef(12);
  const tabFetchedForRef = useRef<MapLayerTab | null>(null);
  const mapCursorRef = useRef<string | null>(null);
  const [isNavigating, setIsNavigating] = useState(false);
  const [rideSheetVisible, setRideSheetVisible] = useState(false);
  const [route, setRoute] = useState<{
    distanceMeters: number;
    durationSeconds: number;
    geometry: [number, number][];
    /** Destination name for the internal directions summary. */
    label?: string | null;
    /** Token colour the polyline was painted with. */
    color?: string;
  } | null>(null);
  const [_routeStatus, setRouteStatus] = useState<'idle' | 'loading' | 'success' | 'error' | 'no-route' | 'no-location'>('idle');
  const [_routeCardVisible, setRouteCardVisible] = useState(false);
  const routeFromSelectionRef = useRef(false);
  const routeRequestIdRef = useRef(0);
  const setRouteFromSelectionRef = () => { routeFromSelectionRef.current = true; };
  const [_routeLastOrigin, setRouteLastOrigin] = useState<UserPosition | null>(null);
  const [_routeLastDest, setRouteLastDest] = useState<{lat: number, lng: number} | null>(null);
  const [_routeLastProfile, setRouteLastProfile] = useState<'driving' | 'walking' | 'cycling'>('driving');
  /** Name of the destination being routed to, for the directions summary. */
  const routeDestinationLabelRef = useRef<string | null>(null);

  const [addedPlaceIds, setAddedPlaceIds] = useState<Set<string>>(new Set());
  const [addingPlaceId, setAddingPlaceId] = useState<string | null>(null);
  const pendingItineraryAddsRef = useRef<Set<string>>(new Set());

  // ── Events layer: one-shot live-GPS anchor ─────────────────────────────────
  /** 'permission' | 'gps' — why the Events layer could not anchor on the device. */
  const [eventsLocationNotice, setEventsLocationNotice] = useState<'permission' | 'gps' | null>(null);
  const [eventsGpsRetryTick, setEventsGpsRetryTick] = useState(0);
  /** Terminal for every settled attempt (anchored, denied, no fix). Retry clears it. */
  const eventsGpsInitDoneRef = useRef(false);
  const eventsGpsPendingRef = useRef(false);
  const eventsGpsSeqRef = useRef(0);
  /** Bounds changed inside this window came from our own flyTo/restoreView. */
  const programmaticMoveUntilRef = useRef(0);
  const activeTabRef = useRef(activeTab);
  const directionsRef = useRef(directions);
  const routeRef = useRef(route);
  activeTabRef.current = activeTab;
  directionsRef.current = directions;
  routeRef.current = route;

  const postToWebView = useCallback((data: any) => {
    const json = JSON.stringify(data);
    webViewRef.current?.postMessage(json);

    // Also inject — more reliable on Android WebView than postMessage alone
    if (data?.type === 'flyTo' && data.lat != null && data.lng != null) {
      const z = data.zoom ?? MAP_TAB_ZOOM;
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap)window.__palMap.flyTo(${Number(data.lat)},${Number(data.lng)},${Number(z)});}catch(e){}true;})();`,
      );
    } else if (data?.type === 'fitBounds' && Array.isArray(data.bounds) && data.bounds.length) {
      const boundsJson = JSON.stringify(data.bounds);
      const maxZ = data.maxZoom ?? CITY_ZOOM;
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap)window.__palMap.fitBounds(${boundsJson},${Number(maxZ)});}catch(e){}true;})();`,
      );
    } else if (data?.type === 'setUserLocation' && data.lat != null && data.lng != null) {
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap)window.__palMap.setUserLocation(${Number(data.lat)},${Number(data.lng)});}catch(e){}true;})();`,
      );
    } else if (data?.type === 'panTo' && data.lat != null && data.lng != null) {
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap)window.__palMap.panTo(${Number(data.lat)},${Number(data.lng)});}catch(e){}true;})();`,
      );
    } else if (data?.type === 'restoreView' && data.lat != null && data.lng != null) {
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap)window.__palMap.restoreView(${Number(data.lat)},${Number(data.lng)},${Number(data.zoom ?? 12)});}catch(e){}true;})();`,
      );
    } else if (data?.type === 'drawRoute' && Array.isArray(data.coords) && data.coords.length) {
      const coordsJson = JSON.stringify(data.coords);
      // Pass the token colour through, validated against a literal hex so a
      // malformed value can never be injected as arbitrary JS.
      const colorJson = /^#[0-9a-fA-F]{6}$/.test(String(data.color ?? ''))
        ? JSON.stringify(data.color)
        : JSON.stringify(INTERNAL_ROUTE_COLOR);
      const casingColorJson = /^#[0-9a-fA-F]{6}$/.test(String(data.casingColor ?? ''))
        ? JSON.stringify(data.casingColor)
        : JSON.stringify(INTERNAL_ROUTE_CASING_COLOR);
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap&&window.__palMap.drawRoute)window.__palMap.drawRoute(${coordsJson},${colorJson},${casingColorJson});}catch(e){}true;})();`,
      );
    } else if (data?.type === 'clearRoute') {
      webViewRef.current?.injectJavaScript(
        `(function(){try{if(window.__palMap&&window.__palMap.clearRoute)window.__palMap.clearRoute();}catch(e){}true;})();`,
      );
    }
  }, []);

  const pushUserLocationToMap = useCallback((pos?: UserPosition | null) => {
    const p = pos ?? effectivePositionRef.current;
    if (p?.latitude == null || p?.longitude == null) return;
    postToWebView({
      type: 'setUserLocation',
      lat: p.latitude,
      lng: p.longitude,
    });
  }, [postToWebView]);

  // Calculate driving route using OSRM and draw the road polyline on the map.
  const calculateRoute = useCallback(async (
    destLat: number,
    destLng: number,
    profile: 'driving' | 'walking' | 'cycling' = 'driving',
    // Internal directions (map card, vendor, event, trip, itinerary) all share
    // one blue. Ride booking never reaches this function — it hands off to a
    // provider app and draws nothing — so it cannot be recoloured by accident.
    routeColor: string = INTERNAL_ROUTE_COLOR,
  ) => {
    const requestId = ++routeRequestIdRef.current;
    const originPos = effectivePositionRef.current ?? effectivePosition;
    const routeDestinationLabel = routeDestinationLabelRef.current;

    if (__DEV__) {
      console.info('[PalSafarRoute] attempt', {
        origin: originPos
          ? { latitude: originPos.latitude, longitude: originPos.longitude }
          : null,
        destination: { latitude: destLat, longitude: destLng },
      });
    }

    if (
      originPos &&
      Math.abs(originPos.latitude - destLat) < 1e-5 &&
      Math.abs(originPos.longitude - destLng) < 1e-5
    ) {
      console.info('[PalSafarRoute] skipped', { reason: 'already_at_destination' });
      Alert.alert('Already here', 'You are already at this place.');
      return;
    }

    postToWebView({ type: 'clearRoute' });
    setRouteFromSelectionRef();
    setRouteLastOrigin(originPos);
    setRouteLastDest({ lat: destLat, lng: destLng });
    setRouteLastProfile(profile);

    if (!originPos || !isNavigableUserPosition(originPos)) {
      if (__DEV__) {
        console.warn('[PalSafarGPS] calculateRoute_blocked', {
          ...describeUserPositionRejection(originPos, NAVIGATION_ACCURACY_MAX_M),
          permission: hasPermission,
        });
      }
      setRouteStatus('no-location');
      setRoute(null);
      setRouteCardVisible(false);
      postToWebView({ type: 'clearRoute' });
      Alert.alert('Location unavailable', 'Waiting for GPS signal. Please wait a moment and try again.');
      return;
    }

    setRouteStatus('loading');
    setRouteCardVisible(true);

    try {
      const originLat = originPos.latitude;
      const originLng = originPos.longitude;
      const destLatNum = Number(destLat);
      const destLngNum = Number(destLng);

      if (__DEV__) {
        console.info('[PalSafarRoute] request', {
          origin: { latitude: originLat, longitude: originLng },
          destination: { latitude: destLatNum, longitude: destLngNum },
          context: directions?.context ?? 'map',
        });
      }

      const result =
        profile === 'driving'
          ? await getTrafficAwareDrivingRoute(
              originLat,
              originLng,
              destLatNum,
              destLngNum,
            )
          : await getOSRMRoute(
              originLat,
              originLng,
              destLatNum,
              destLngNum,
              profile,
            );

      if (routeRequestIdRef.current !== requestId) return;

      if (result && result.source === 'routing') {
        const leafletGeometry: [number, number][] = result.geometry.map(
          (point: [number, number]) => [point[1], point[0]],
        );

        setRoute({
          distanceMeters: result.distanceMeters,
          durationSeconds: result.durationSeconds,
          geometry: leafletGeometry,
          label: routeDestinationLabel,
          color: routeColor,
        });
        setRouteStatus('success');
        setIsNavigating(true);

        postToWebView({
          type: 'drawRoute',
          coords: leafletGeometry,
          color: routeColor,
          casingColor: INTERNAL_ROUTE_CASING_COLOR,
        });
        postToWebView({
          type: 'fitBounds',
          bounds: [
            [originLat, originLng],
            [destLatNum, destLngNum],
            ...leafletGeometry,
          ],
          maxZoom: 18,
        });
        setRouteCardVisible(true);
      } else {
        setRouteStatus('no-route');
        setRoute(null);
        setRouteCardVisible(false);
        postToWebView({ type: 'clearRoute' });
        Alert.alert('Route not found', 'Could not calculate a driving route to this location. Please try another destination.');
      }
    } catch {
      if (routeRequestIdRef.current !== requestId) return;
      setRouteStatus('error');
      setRoute(null);
      setRouteCardVisible(false);
      postToWebView({ type: 'clearRoute' });
      Alert.alert('Routing error', 'Could not fetch route data. Please check your connection and try again.');
    }
  }, [directions?.context, effectivePosition, hasPermission, postToWebView]);

  const lockMapView = useCallback(() => {
    allowAutoRecenterRef.current = false;
  }, []);

  /** Camera moves we issue ourselves must never read as a user drag. */
  const markProgrammaticMove = useCallback((windowMs = 2500) => {
    programmaticMoveUntilRef.current = Date.now() + windowMs;
  }, []);

  /**
   * Anchor the Events layer on the device's live position — once per mount.
   *
   * The WebView boots at a country-level centre and a saved session restores a
   * stale one, so neither may decide where Events starts. Permission → fresh
   * fix → flyTo; every failure becomes a visible notice with an action instead
   * of a silent fall back to the default country view.
   */
  const runEventsGpsInit = useCallback(async () => {
    const runId = ++eventsGpsSeqRef.current;
    eventsGpsPendingRef.current = true;
    // Boot bounds and the first frames settle inside this window; a camera move
    // later than this counts as the user's and cancels the pending anchor.
    programmaticMoveUntilRef.current = Date.now() + 4000;
    let terminal = false;
    const stale = () =>
      eventsGpsSeqRef.current !== runId ||
      !eventsGpsPendingRef.current ||
      activeTabRef.current !== 'events';

    try {
      let pos = effectivePositionRef.current;
      if (!pos) {
        const granted = hasPermission || (await requestPermission());
        if (stale()) return;
        if (!granted) {
          terminal = true;
          setEventsLocationNotice('permission');
          return;
        }
        pos = effectivePositionRef.current ?? (await requestFreshPosition());
        if (stale()) return;
      }
      if (!pos) {
        terminal = true;
        setEventsLocationNotice('gps');
        return;
      }
      terminal = true;
      setEventsLocationNotice(null);
      markProgrammaticMove(3000);
      hasInitialCenteredRef.current = true;
      postToWebView({
        type: 'flyTo',
        lat: pos.latitude,
        lng: pos.longitude,
        zoom: MAP_TAB_ZOOM,
      });
      pushUserLocationToMap(pos);
    } finally {
      if (eventsGpsSeqRef.current === runId) {
        eventsGpsPendingRef.current = false;
        // An attempt abandoned mid-flight (layer switched away) stays retryable.
        eventsGpsInitDoneRef.current = terminal;
      }
    }
  }, [hasPermission, markProgrammaticMove, postToWebView, pushUserLocationToMap, requestFreshPosition, requestPermission]);

  /**
   * Fires when the Events layer comes up (first mount or a layer switch) with a
   * free camera: no directions, no routed place/vendor target, no review mode
   * and no search/selection lock. A later switch back must not yank a camera
   * the user has since moved, so the anchor only ever runs once.
   */
  useEffect(() => {
    if (!mapReady || activeTab !== 'events') return;
    if (eventsGpsInitDoneRef.current) return;
    if (reviewModeRef.current || directionsRef.current || routeRef.current) return;
    if (selectedPlaceIdRef.current || selectedVendorIdRef.current) return;
    if (!allowAutoRecenterRef.current) return;
    void runEventsGpsInit();
  }, [mapReady, activeTab, eventsGpsRetryTick, runEventsGpsInit]);

  // Permission granted from the notice (Settings round-trip) resumes the anchor.
  useEffect(() => {
    if (!hasPermission || eventsLocationNotice !== 'permission') return;
    setEventsLocationNotice(null);
    eventsGpsInitDoneRef.current = false;
    eventsGpsPendingRef.current = false;
    setEventsGpsRetryTick(t => t + 1);
  }, [hasPermission, eventsLocationNotice]);

  useEffect(() => {
    return () => {
      if (viewportDebounceRef.current) clearTimeout(viewportDebounceRef.current);
      if (loadChipTimerRef.current) clearTimeout(loadChipTimerRef.current);
    };
  }, []);

  useEffect(() => {
    effectivePositionRef.current = effectivePosition;
    if (mapReady && effectivePosition) {
      pushUserLocationToMap(effectivePosition);
      if (allowAutoRecenterRef.current && !hasInitialCenteredRef.current) {
        postToWebView({
          type: 'flyTo',
          lat: effectivePosition.latitude,
          lng: effectivePosition.longitude,
          zoom: MAP_TAB_ZOOM,
        });
        hasInitialCenteredRef.current = true;
      }
    }
  }, [effectivePosition, mapReady, pushUserLocationToMap, postToWebView]);

  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 600, useNativeDriver: true }).start();
  }, [fadeAnim]);

  useEffect(() => {
    const unsub = NetInfo.addEventListener(state => {
      setIsOffline(!(state.isConnected && state.isInternetReachable !== false));
    });
    NetInfo.fetch().then(state => {
      setIsOffline(!(state.isConnected && state.isInternetReachable !== false));
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    isOfflineRef.current = isOffline;
  }, [isOffline]);

  const _showLoadChip = useCallback((message: string, autoHideMs = 2200) => {
    setLoadChip({ visible: true, message });
    if (loadChipTimerRef.current) clearTimeout(loadChipTimerRef.current);
    loadChipTimerRef.current = setTimeout(() => {
      setLoadChip(prev => ({ ...prev, visible: false }));
    }, autoHideMs);
  }, []);

  useFocusEffect(
    useCallback(() => {
      setShowFilters(true);
      if (hasPermission) {
        const cur = effectivePositionRef.current ?? effectivePosition;
        const acc = cur?.accuracy ?? 0;
        const ageMs = cur?.timestamp != null ? Date.now() - cur.timestamp : Infinity;
        if (!cur || !isReliableUserPosition(cur) || ageMs > 30_000 || (acc > 0 && acc > 80)) {
          void requestFreshPosition();
        }
      }
      return () => {
        if (lastBoundsRef.current) {
          const c = lastBoundsRef.current;
          const lat = (c.north + c.south) / 2;
          const lng = (c.east + c.west) / 2;
          void saveMapSession({
            lat,
            lng,
            zoom: currentZoomRef.current,
            selectedMarkerId: selectedMarkerRef.current?.id,
            category: selectedMapCategory || undefined,
            tab: activeTab,
          });
        }
      };
    }, [selectedMapCategory, activeTab, hasPermission, effectivePosition, requestFreshPosition]),
  );

  useEffect(() => {
    if (!locationRequested) {
      const t = setTimeout(() => {
        setLocationRequested(true);
        requestPermission().catch(() => {});
      }, 400);
      return () => clearTimeout(t);
    }
  }, [locationRequested, requestPermission]);

  const mapPlaceToMarker = useCallback((p: TouristSpot): MarkerData => {
    const category = normalizeCategory(p.category || 'default');
    const coords = parseLatLng(p.latitude, p.longitude);
    return {
      id: p.id,
      name: p.name,
      lat: coords?.latitude ?? Number.NaN,
      lng: coords?.longitude ?? Number.NaN,
      category,
      type: 'place',
      image: p.imageUrl || p.imageUri || null,
      rating: p.rating,
      reviewCount: p.reviewCount,
      description: p.description || p.shortDescription || '',
      shortDescription: p.shortDescription || '',
      city: p.city,
      state: p.state,
      color: getMarkerColor(category, 'place'),
      emoji: getMarkerEmoji(category, 'place'),
      sublabel: getMarkerSublabel(category),
      needsImage: !p.imageUrl && !p.imageUri,
      entryFee: parsePlaceEntryFee(p.entryFee ?? (p as any).ticketPrice),
      estimatedDuration: p.estimatedDuration ?? null,
      likes: p.reviewCount ?? null,
    };
  }, []);

  const mapVendorToMarker = useCallback((v: VendorBusiness | any): MarkerData => {
    const category = normalizeCategory((v.category || v.businessType || 'default').toLowerCase());
    const coords = parseLatLng(v.latitude ?? v.lat, v.longitude ?? v.lng);
    return {
      id: v.id,
      name: v.businessName,
      lat: coords?.latitude ?? Number.NaN,
      lng: coords?.longitude ?? Number.NaN,
      category,
      type: 'vendor',
      image: v.imageUrl || null,
      rating: Number(v.rating) || 0,
      reviewCount: Number(v.reviewCount) || 0,
      description: v.description || '',
      city: v.city,
      state: v.state,
      color: getMarkerColor(category, 'vendor'),
      emoji: getMarkerEmoji(category, 'vendor'),
      sublabel: v.category || v.businessType || 'Vendor',
      businessType: v.category || v.businessType,
      phone: v.showContact === false ? undefined : (v.phone || undefined),
      contactPhone: v.showContact === false ? undefined : (v.phone || undefined),
      website: v.showWebsite === false ? undefined : (v.website || undefined),
      offerBadge: v.topOfferBadge || null,
      linkedSpotIds: v.linkedSpotIds || [],
    };
  }, []);

  const apiPlaceToMarker = useCallback((p: any): MarkerData => {
    const markerType = p.markerType || p.category || 'default';
    const category = normalizeCategory(markerType);
    const config = getMapMarkerConfig(category);
    const coords = parseLatLng(p.latitude, p.longitude);
    return {
      id: p.id,
      name: p.name,
      lat: coords?.latitude ?? Number.NaN,
      lng: coords?.longitude ?? Number.NaN,
      category,
      type: 'place',
      image: p.images?.[0] || p.thumbnail || null,
      rating: p.rating || 0,
      reviewCount: p.reviewCount || 0,
      description: p.description || p.shortDescription || '',
      shortDescription: p.shortDescription || '',
      city: p.city || '',
      state: p.state || '',
      color: getMarkerColor(category, 'place'),
      emoji: config.icon,
      sublabel: getMarkerSublabel(category),
      needsImage: !p.images?.length && !p.thumbnail,
      tags: p.tags || [],
      estimatedDuration: p.estimatedDurationMinutes ?? p.estimatedDuration ?? null,
      entryFee: parsePlaceEntryFee(p.entryFee ?? p.ticketPrice),
    };
  }, []);

  const clusterToMarker = useCallback((c: any): MarkerData => {
    const coords = parseLatLng(c.latitude, c.longitude);
    return {
      id: c.id,
      name: c.label,
      lat: coords?.latitude ?? Number.NaN,
      lng: coords?.longitude ?? Number.NaN,
    category: 'cluster',
    type: 'cluster',
    clusterCount: c.count,
    placeIds: c.placeIds || [],
    color: '#008F8F',
    emoji: 'default',
    sublabel: `${c.count} places`,
  };
  }, []);

  const fetchMapData = useCallback(async (
  bounds: { north: number; south: number; east: number; west: number },
  zoom: number,
  options?: { cursor?: string; replace?: boolean; category?: string; force?: boolean },
) => {
  lastBoundsRef.current = bounds;
  currentZoomRef.current = zoom;
    const category = options?.category ?? selectedMapCategory;
    const categoryParams = toMapFeedQueryParams(category, mapApiCategoryKeys);
    const cacheCategory = category && category !== 'all' ? category : undefined;
    const viewportKey = buildViewportKey(bounds, zoom, cacheCategory);

    if (
      !options?.force &&
      !options?.cursor &&
      lastFetchKeyRef.current === viewportKey &&
      Date.now() - lastFetchTsRef.current < 2500
    ) {
      return;
    }

    if (
      !options?.force &&
      !options?.cursor &&
      lastFetchedBoundsRef.current &&
      viewportsSimilar(lastFetchedBoundsRef.current, bounds, currentZoomRef.current, zoom)
    ) {
      return;
    }

    const currentFetchId = ++fetchCounterRef.current;
    setIsMapFetching(true);
    // if (!options?.cursor) showLoadChip('Updating map…', 6000);
    const limit = getMapLimitForZoom(zoom);
    const queryParams = {
      north: bounds.north,
      south: bounds.south,
      east: bounds.east,
      west: bounds.west,
      zoom,
      limit,
      cursor: options?.cursor,
      ...categoryParams,
    };

    try {
      let feed: import('../services/api/places').MapFeedResponse | null = null;
      if (!options?.cursor) {
        feed = getMemoryCachedMapFeed(viewportKey);
        if (!feed) {
          const cached = await getCachedMapFeed({
            ...bounds,
            zoom,
            category: cacheCategory,
          });
          if (cached && currentFetchId === fetchCounterRef.current) {
            feed = cached;
            setMemoryCachedMapFeed(viewportKey, cached);
          }
        }
      }
      if (!feed) {
        if (isOfflineRef.current) {
          throw new Error('offline');
        }
        feed = await placesApi.map(queryParams);
        if (!options?.cursor) {
          setMemoryCachedMapFeed(viewportKey, feed);
          await setCachedMapFeed({ ...bounds, zoom, category: cacheCategory }, feed);
          await setLastMapFeed(feed);
        }
      }

      if (currentFetchId !== fetchCounterRef.current) return;

      lastFetchKeyRef.current = viewportKey;
      lastFetchTsRef.current = Date.now();
      lastFetchedBoundsRef.current = bounds;
      mapCursorRef.current = feed.nextCursor;

      const preserve = selectedMarkerRef.current;

      if (feed.mode === 'clusters') {
        const clusterMarkers = (feed.clusters || [])
          .map(clusterToMarker)
          .filter(m => isInsideIndiaLatLng(m.lat, m.lng));
        setAllPlaces(mergeMarkersPreservingSelection(clusterMarkers, preserve?.type === 'place' ? preserve : null));
      } else {
        const batch = (feed.places || [])
          .filter((p: any) => isInsideIndiaLatLng(p.latitude, p.longitude))
          .map(apiPlaceToMarker);

        const deduped = dedupeMapMarkers(batch);
        setAllPlaces(mergeMarkersPreservingSelection(deduped, preserve?.type === 'place' ? preserve : null));
      }
    } catch (e) {
      if (currentFetchId === fetchCounterRef.current) {
        const fallback = await getLastMapFeed();
        const preserve = selectedMarkerRef.current?.type === 'place' ? selectedMarkerRef.current : null;
        if (fallback?.mode === 'clusters') {
          const clusters = (fallback.clusters || []).map(clusterToMarker).filter(m => isInsideIndiaLatLng(m.lat, m.lng));
          setAllPlaces(mergeMarkersPreservingSelection(clusters, preserve));
        } else if (fallback?.places?.length) {
          const batch = fallback.places
            .filter((p: any) => isInsideIndiaLatLng(p.latitude, p.longitude))
            .map(apiPlaceToMarker);
          setAllPlaces(mergeMarkersPreservingSelection(dedupeMapMarkers(batch), preserve));
        }
      }
    } finally {
      if (currentFetchId === fetchCounterRef.current) {
        setIsMapFetching(false);
      }
    }
  }, [apiPlaceToMarker, clusterToMarker, mapApiCategoryKeys, selectedMapCategory]);

  useEffect(() => {
    let mounted = true;
    placesApi.mapCategories()
      .then(cats => {
        if (!mounted) return;
        setMapApiCategoryKeys(cats.map(c => c.key));
        setMapCategoryChips(buildMapCategoryChips(cats));
      })
      .catch(() => {
        if (!mounted) return;
        setMapApiCategoryKeys([]);
        setMapCategoryChips(buildMapCategoryChips([]));
      });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!lastBoundsRef.current) return;
    lastFetchKeyRef.current = null;
    lastFetchedBoundsRef.current = null;
    fetchMapData(lastBoundsRef.current, currentZoomRef.current, { force: true });
  }, [selectedMapCategory, fetchMapData]);

  const fetchVendorsForViewport = useCallback(async (
    bounds: { north: number; south: number; east: number; west: number },
    category?: string,
    force = false,
  ) => {
    const fetchId = ++vendorFetchCounterRef.current;
    const key = buildViewportKey(bounds, currentZoomRef.current, category, 'vendors');
    setIsMapFetching(true);
    try {
      let source: any[] | null = force ? null : (getMemoryCachedVendors(key) as any[] | null);
      if (!source && !isOfflineRef.current) {
        const { vendorsApi } = await import('../services/api/vendors');
        const res = await vendorsApi.mapInViewport({
          ...bounds,
          category: category || undefined,
          limit: 200,
        });
        source = Array.isArray(res) ? res : ((res as any)?.data ?? []);
        if (Array.isArray(source)) setMemoryCachedVendors(key, source);
      }
      if (fetchId !== vendorFetchCounterRef.current) return;
      const markers = (source || [])
        .filter((v: any) => isInsideIndiaLatLng(v.latitude ?? v.lat, v.longitude ?? v.lng))
        .map(mapVendorToMarker);
      setAllVendors(mergeMarkersPreservingSelection(
        markers,
        selectedMarkerRef.current?.type === 'vendor' ? selectedMarkerRef.current : null,
      ));
    } catch {
      if (fetchId === vendorFetchCounterRef.current && vendorsCache.current?.data) {
        setAllVendors(vendorsCache.current.data);
      }
    } finally {
      if (fetchId === vendorFetchCounterRef.current) setIsMapFetching(false);
    }
  }, [mapVendorToMarker]);

  /**
  * Community Events for the current viewport.
  *
  * Uses the same bounds + shared fetch plumbing as Places/Vendors rather than a
  * second map. `includeOngoing: 'false'` matches the server default and keeps
  * the feed to what is still bookable while an event in progress stays visible.
  */
  const fetchEventsForViewport = useCallback(async (
    bounds: { north: number; south: number; east: number; west: number },
    zoom: number,
  ) => {
    const fetchId = ++eventFetchCounterRef.current;
    setIsMapFetching(true);
    try {
      if (isOfflineRef.current) throw new Error('offline');
      const res = await eventsApi.mapFeed({
        north: bounds.north,
        south: bounds.south,
        east: bounds.east,
        west: bounds.west,
        zoom,
        includeOngoing: 'false',
      });
      if (fetchId !== eventFetchCounterRef.current) return;
      setAllEvents(toEventMarkers(res.data ?? []).filter(e => isInsideIndiaLatLng(e.lat, e.lng)) as unknown as MarkerData[]);
    } catch {
      // Leave the last good event set in place; the map keeps showing it.
    } finally {
      if (fetchId === eventFetchCounterRef.current) setIsMapFetching(false);
    }
  }, []);

  const scheduleMapFetch = useCallback((
    bounds: { north: number; south: number; east: number; west: number },
    zoom: number,
  ) => {
    lastBoundsRef.current = bounds;
    currentZoomRef.current = zoom;
    if (viewportDebounceRef.current) clearTimeout(viewportDebounceRef.current);
    viewportDebounceRef.current = setTimeout(() => {
      if (activeTab === 'vendors') {
        void fetchVendorsForViewport(bounds);
      } else if (activeTab === 'events') {
        void fetchEventsForViewport(bounds, zoom);
      } else {
        fetchMapData(bounds, zoom);
      }
    }, 400);
  }, [fetchMapData, fetchVendorsForViewport, fetchEventsForViewport, activeTab]);

  const fetchVendors = useCallback(async (force = false) => {
    lastVendorVersionRef.current = getVendorMapVersion();
    if (lastBoundsRef.current) {
      await fetchVendorsForViewport(lastBoundsRef.current, undefined, force);
      return;
    }
    if (!force && vendorsCache.current && Date.now() - vendorsCache.current.ts < CACHE_TTL) {
      setAllVendors(vendorsCache.current.data);
      return;
    }
    let source: any[] | undefined =
      contextVendors && contextVendors.length > 0 ? contextVendors : propVendors;

    try {
      const { vendorsApi } = await import('../services/api/vendors');
      const res = await vendorsApi.listForMap();
      const remote = ((res as any)?.data ?? res) as any[];
      if (Array.isArray(remote) && remote.length > 0) {
        source = remote;
      }
    } catch {
      /* fall back to context/props */
    }

    if (source && source.length > 0) {
      const markers = source
        .filter((v: any) => isInsideIndiaLatLng(v.latitude ?? v.lat, v.longitude ?? v.lng))
        .map(mapVendorToMarker);
      vendorsCache.current = { data: markers, ts: Date.now() };
      setAllVendors(markers);
    } else {
      setAllVendors([]);
    }
  }, [contextVendors, propVendors, mapVendorToMarker, fetchVendorsForViewport]);

  useEffect(() => {
    // if (DEV_FLAGS.USE_SERVER_API) return;
    if (propPlaces?.length) {
      const batch = propPlaces
        .filter(p => !isCommercialPlaceCategory(p.category, p.name))
        .map(mapPlaceToMarker);
      if (batch.length) {
        setAllPlaces(prev => dedupeMapMarkers([...prev, ...batch]));
      }
    }
  }, [mapPlaceToMarker, propPlaces]);

  useEffect(() => {
    let mounted = true;
    setLoadError(null);
    fetchVendors().finally(() => {
      if (mounted) setIsLoading(false);
    });
    return () => { mounted = false; };
  }, [fetchVendors]);

  const markerLookup = useMemo(() => {
    const map = new Map<string, MarkerData>();
    [...allPlaces, ...allVendors, ...allEvents].forEach(m => map.set(m.id, m));
    return map;
  }, [allPlaces, allVendors, allEvents]);

  const filteredMarkers: MarkerData[] = useMemo(() => {
    if (activeTab === 'events') {
      // Events are curated by the server; the map layer shows everything the
      // bbox returned rather than re-implementing category filtering.
      return dedupeMapMarkers(allEvents, 0.01);
    }
    let list = activeTab === 'places' ? allPlaces : allVendors;
    if (activeTab === 'places') {
      const categoryKey = selectedMapCategory.trim().toLowerCase();
      const filtering = Boolean(categoryKey) && categoryKey !== 'all';
      list = list.filter(m => {
        if (m.type === 'cluster') return !filtering;
        if (filtering) return placeMatchesMapFilter(m.category, selectedMapCategory);
        return !isCommercialPlaceCategory(m.category, m.name);
      });
    }
    return activeTab === 'places' ? dedupeMapMarkers(list, 0.001) : dedupeMapMarkers(list, 0.0005);
  }, [allPlaces, allVendors, allEvents, activeTab, selectedMapCategory]);

  const handleMapTabChange = useCallback((tab: MapLayerTab) => {
    setActiveTab(tab);
    setSelectedMarker(null);
    postToWebView({ type: 'setSelectedMarker', id: null });
    tabFetchedForRef.current = null;
  }, [postToWebView]);

  /**
   * Loads whichever layer the map is now showing.
   *
   * Driven by `activeTab` rather than by the tap handler so every path that can
   * change the layer is covered exactly once: the segmented control, an explicit
   * `initialMapTab` route (Home/Search → Events), and the restored map session
   * (a user who left on Events comes back to a populated Events layer instead of
   * an empty one until the first pan).
   */
  useEffect(() => {
    if (tabFetchedForRef.current === activeTab) return;
    if (activeTab === 'places') {
      if (!lastBoundsRef.current) return;
      tabFetchedForRef.current = activeTab;
      fetchMapData(lastBoundsRef.current, currentZoomRef.current);
      return;
    }
    if (activeTab === 'vendors') {
      tabFetchedForRef.current = activeTab;
      void fetchVendors(true);
      return;
    }
    // Events need a bbox. Before the first mapBoundsChanged there is nothing to
    // query, so leave the marker unset — scheduleMapFetch picks it up.
    if (!lastBoundsRef.current) return;
    tabFetchedForRef.current = activeTab;
    void fetchEventsForViewport(lastBoundsRef.current, currentZoomRef.current);
  }, [activeTab, fetchMapData, fetchVendors, fetchEventsForViewport]);

  const handleSelectMapCategory = useCallback((key: string) => {
    setSelectedMapCategory(prev => (prev === key ? prev : key));
  }, []);

  const markersForMap = useMemo(() => {
    // Keep payload stable — live GPS distance used to change every tick and
    // force a full WebView pin rebuild (visible blinking).
    return filteredMarkers.map(m => ({
      id: m.id,
      name: m.name,
      lat: m.lat,
      lng: m.lng,
      category: m.category,
      type: m.type,
      color: m.color,
      emoji: m.emoji,
      sublabel: m.sublabel,
      rating: m.rating,
      offerBadge: m.offerBadge || null,
      isCityGroup: m.isCityGroup,
      clusterCount: m.clusterCount,
      labelPriority: getMarkerLabelPriority({
        category: m.category,
        rating: m.rating,
        type: m.type === 'cluster' || m.type === 'event' ? undefined : m.type,
        isCityGroup: m.isCityGroup,
      }),
      // Pinned on the event marker so the featured dot repaints with the pin.
      isFeatured: m.isFeatured,
    }));
  }, [filteredMarkers]);

  const lastMarkersSigRef = useRef('');
  const initialFallbackRef = useRef(false);

  // Center on user only on first Map tab open — not after city search or GPS updates
  useFocusEffect(
    useCallback(() => {
      if (!mapReady) return;
      if (selectedPlaceId && selectedPlaceKey != null) return;
      if (!allowAutoRecenterRef.current) return;

      const rawPos = effectivePositionRef.current;
      const pos = rawPos && isInsideIndiaLatLng(rawPos.latitude, rawPos.longitude) ? rawPos : null;
      if (pos && !hasInitialCenteredRef.current) {
        postToWebView({
          type: 'flyTo',
          lat: pos.latitude,
          lng: pos.longitude,
          zoom: MAP_TAB_ZOOM,
        });
        hasInitialCenteredRef.current = true;
        return;
      }

      // The Events layer never falls back to the country-level default view:
      // `runEventsGpsInit` anchors it on live GPS or explains why it cannot.
      if (!pos && activeTab !== 'events' && !initialFallbackRef.current) {
        initialFallbackRef.current = true;
        hasInitialCenteredRef.current = true;
        postToWebView({
          type: 'flyTo',
          lat: INDIA_OVERVIEW.lat,
          lng: INDIA_OVERVIEW.lng,
          zoom: INDIA_OVERVIEW.zoom,
        });
      }

      return () => {
        initialFallbackRef.current = false;
      };
    }, [mapReady, postToWebView, selectedPlaceId, selectedPlaceKey, activeTab]),
  );

  useEffect(() => {
    if (!mapReady) return;
    const sig = markersForMap
      .map(m => `${m.id}:${Number(m.lat).toFixed(5)},${Number(m.lng).toFixed(5)}:${m.category}:${m.emoji}:${m.offerBadge || ''}`)
      .sort()
      .join('|');
    if (sig === lastMarkersSigRef.current) return;
    lastMarkersSigRef.current = sig;

    postToWebView({ type: 'setMarkers', markers: markersForMap });

    if (selectedMarkerRef.current) {
      postToWebView({ type: 'setSelectedMarker', id: selectedMarkerRef.current.id });
    }

    const pendingId = pendingSessionMarkerIdRef.current;
    if (pendingId) {
      const restored = markerLookup.get(pendingId);
      if (restored) {
        pendingSessionMarkerIdRef.current = null;
        setSelectedMarker(restored);
      }
    }
  }, [mapReady, markersForMap, postToWebView, markerLookup]);

  useFocusEffect(
    useCallback(() => {
      if (mapReady) pushUserLocationToMap();
      const currentVersion = getVendorMapVersion();
      if (currentVersion !== lastVendorVersionRef.current) {
        lastVendorVersionRef.current = currentVersion;
        vendorsCache.current = null;
        if (activeTab === 'vendors') {
          void fetchVendors(true);
        }
      }
    }, [mapReady, pushUserLocationToMap, activeTab, fetchVendors]),
  );

  useEffect(() => {
    if (mapReady && selectedMarker) {
      postToWebView({ type: 'setSelectedMarker', id: selectedMarker.id });
    } else if (mapReady) {
      postToWebView({ type: 'clearSelectedMarker' });
    }
  }, [mapReady, selectedMarker, postToWebView]);

  const handleMarkerPress = useCallback((marker: MarkerData) => {
    if (marker.type === 'cluster') {
      const nextZoom = Math.min(currentZoomRef.current + 2, 15);
      postToWebView({ type: 'flyTo', lat: marker.lat, lng: marker.lng, zoom: nextZoom });
      return;
    }
    if (!isValidLatLng(marker.lat, marker.lng)) return;
    fetchCounterRef.current += 1;
    vendorFetchCounterRef.current += 1;
    eventFetchCounterRef.current += 1;
    lockMapView();
    setSelectedMarker(marker);
    postToWebView({ type: 'panTo', lat: marker.lat, lng: marker.lng });
    postToWebView({ type: 'setSelectedMarker', id: marker.id });
    if (marker.type === 'place' && searchQuery.trim()) {
      recordSearchedPlace({
        id: marker.id,
        name: marker.name,
        city: marker.city,
        state: marker.state,
        category: marker.category,
      });
    }
  }, [postToWebView, searchQuery, lockMapView]);

  const mergePlaceMarkers = useCallback((batch: MarkerData[]) => {
    const touristOnly = batch.filter(
      m => isInsideIndiaLatLng(m.lat, m.lng) && !isCommercialPlaceCategory(m.category, m.name),
    );
    if (!touristOnly.length) return;
    setAllPlaces(prev => {
      const map = new Map(prev.map(p => [p.id, p]));
      touristOnly.forEach(m => map.set(m.id, m));
      return dedupeMapMarkers(Array.from(map.values()));
    });
  }, []);

  // Open map detail card when Home/Search (or another screen) passes a place id
  const lastOpenedKeyRef = useRef<number | null>(null);
  const lastMapTabKeyRef = useRef<number | null>(null);

  // Home → Local Vendors (and PalPoints review flow): switch Places/Vendors layer
  // Re-apply when mapReady flips so the WebView is not left on the default Places layer.
  const appliedExplicitTabAfterReadyRef = useRef(false);
  useEffect(() => {
    const targetTab = resolveExplicitMapTab(initialMapTab, reviewMode);
    if (!targetTab) return;
    skipSessionTabRestoreRef.current = true;

    const isNewKey = mapTabKey == null || lastMapTabKeyRef.current !== mapTabKey;
    if (isNewKey) {
      if (mapTabKey != null) lastMapTabKeyRef.current = mapTabKey;
      appliedExplicitTabAfterReadyRef.current = false;
    } else if (appliedExplicitTabAfterReadyRef.current) {
      return;
    }

    handleMapTabChange(targetTab);
    if (mapReady) {
      appliedExplicitTabAfterReadyRef.current = true;
      postToWebView({ type: 'clearRoute' });
    }
  }, [initialMapTab, reviewMode, mapTabKey, mapReady, postToWebView, handleMapTabChange]);

  useEffect(() => {
    if (!shouldOpenRoutedPlaceOnMap({ selectedPlaceId, reviewMode, initialMapTab })) return;
    if (!selectedPlaceId || selectedPlaceKey == null || !mapReady) return;
    if (lastOpenedKeyRef.current === selectedPlaceKey) return;

    let cancelled = false;

    const openMarker = (marker: MarkerData, mergeIfMissing: boolean) => {
      if (cancelled || !isValidLatLng(marker.lat, marker.lng)) return;
      lastOpenedKeyRef.current = selectedPlaceKey;
      lockMapView();
      if (mergeIfMissing) {
        mergePlaceMarkers([marker]);
      }
      setActiveTab('places');
      setSelectedMarker(marker);
      postToWebView({ type: 'flyTo', lat: marker.lat, lng: marker.lng, zoom: MARKER_FOCUS_ZOOM });
      postToWebView({ type: 'setSelectedMarker', id: marker.id });
    };

    const fromMarkers = allPlaces.find(m => m.id === selectedPlaceId);
    if (fromMarkers) {
      openMarker(fromMarkers, false);
      return () => {
        cancelled = true;
      };
    }

    const fromProps = propPlaces?.find(p => p.id === selectedPlaceId);
    if (fromProps) {
      openMarker(mapPlaceToMarker(fromProps), true);
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      const place = await getPlaceById(selectedPlaceId);
      if (cancelled || !place) return;
      openMarker(mapPlaceToMarker(place), true);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    selectedPlaceId,
    selectedPlaceKey,
    mapReady,
    reviewMode,
    initialMapTab,
    allPlaces,
    propPlaces,
    mapPlaceToMarker,
    mergePlaceMarkers,
    postToWebView,
    lockMapView,
  ]);

  // Map → Vendor “View on Map”: open the vendor’s detail card on the Vendors layer.
  // Gated by the routed vendor id (never a saved session) so a stale card is never
  // resurrected; the id ref keeps it from re-firing on focus/param persistence.
  const lastOpenedVendorKeyRef = useRef<string | null>(null);
  const vendorAutoOpenSearchedRef = useRef(false);

  useEffect(() => {
    if (!selectedVendorId || !mapReady) return;
    const openKey = `${selectedVendorId}:${mapTabKey ?? ''}`;
    if (lastOpenedVendorKeyRef.current === openKey) return;

    handleMapTabChange('vendors');

    const fromMarkers = allVendors.find(m => m.id === selectedVendorId);
    if (fromMarkers && isValidLatLng(fromMarkers.lat, fromMarkers.lng)) {
      lastOpenedVendorKeyRef.current = openKey;
      handleMarkerPress(fromMarkers);
      postToWebView({ type: 'flyTo', lat: fromMarkers.lat, lng: fromMarkers.lng, zoom: MARKER_FOCUS_ZOOM });
      return;
    }

    // Vendor not in the current list yet — fetch once; an allVendors change re-runs
    // this effect and the card opens as soon as the vendor is present.
    if (!vendorAutoOpenSearchedRef.current) {
      vendorAutoOpenSearchedRef.current = true;
      void fetchVendors().catch(() => undefined);
    }
  }, [
    selectedVendorId,
    mapTabKey,
    mapReady,
    allVendors,
    handleMapTabChange,
    handleMarkerPress,
    fetchVendors,
    postToWebView,
  ]);

  // Live search suggestions from database (places + cities)
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setRemoteSuggestions([]);
      return;
    }

    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    const gen = ++searchGenRef.current;
    searchDebounceRef.current = setTimeout(async () => {
      if (!DEV_FLAGS.USE_SERVER_API) return;
      setIsSearching(true);
      try {
        const res = await searchApi.search({ q, limit: 25, sort: 'relevance' });
        if (searchGenRef.current !== gen) return;
        const places = ((res as any)?.data || res || []) as any[];
        const mapped = places
          .filter((p: any) => isInsideIndiaLatLng(p.latitude, p.longitude))
          .map(apiPlaceToMarker);
        setRemoteSuggestions(mapped);
        mergePlaceMarkers(mapped);
      } catch (e) {
      } finally {
        if (searchGenRef.current === gen) setIsSearching(false);
      }
    }, 350);

    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [searchQuery, apiPlaceToMarker, mergePlaceMarkers]);

  const suggestions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];

    const source =
      remoteSuggestions.length > 0
        ? remoteSuggestions
        : activeTab === 'vendors'
          ? allVendors
          : activeTab === 'events'
            ? allEvents
            : [...allPlaces, ...allVendors];

    const placeHits = (remoteSuggestions.length > 0 ? remoteSuggestions : allPlaces).filter(
      item =>
        item.type === 'place' &&
        (item.name.toLowerCase().includes(query) ||
          (item.city && item.city.toLowerCase().includes(query)) ||
          (item.state && item.state.toLowerCase().includes(query)) ||
          (item.category && item.category.toLowerCase().includes(query))),
    );

    const cityCounts = new Map<string, { city: string; state?: string; places: MarkerData[] }>();
    placeHits.forEach(p => {
      if (!p.city) return;
      const key = p.city.toLowerCase();
      if (!key.includes(query) && query !== key) return;
      const existing = cityCounts.get(key);
      if (existing) existing.places.push(p);
      else cityCounts.set(key, { city: p.city, state: p.state, places: [p] });
    });

    const cityRows: MarkerData[] = Array.from(cityCounts.values())
      .filter(g => g.places.length >= 2 || g.city.toLowerCase() === query)
      .sort((a, b) => b.places.length - a.places.length)
      .slice(0, 2)
      .map(g => {
        const avgLat = g.places.reduce((s, p) => s + p.lat, 0) / g.places.length;
        const avgLng = g.places.reduce((s, p) => s + p.lng, 0) / g.places.length;
        return {
          id: `city:${g.city}`,
          name: g.city,
          lat: avgLat,
          lng: avgLng,
          category: 'city',
          type: 'place' as const,
          city: g.city,
          state: g.state,
          color: '#000000',
          emoji: '🏙️',
          sublabel: 'City',
          isCityGroup: true,
          cityPlaceCount: g.places.length,
        };
      });

    const placeRows =
      remoteSuggestions.length > 0
        ? remoteSuggestions.slice(0, 8)
        : source
            .filter(item =>
              item.name.toLowerCase().includes(query) ||
              (item.city && item.city.toLowerCase().includes(query)) ||
              (item.state && item.state.toLowerCase().includes(query)) ||
              (item.category && item.category.toLowerCase().includes(query)),
            )
            .slice(0, 8);

    return [...cityRows, ...placeRows].slice(0, 10);
  }, [searchQuery, remoteSuggestions, allPlaces, allVendors, allEvents, activeTab]);

  const searchOriginKey = useMemo(
    () =>
      isReliableUserPosition(effectivePosition)
        ? originBucketKey(effectivePosition.latitude, effectivePosition.longitude)
        : '',
    [effectivePosition],
  );

  useEffect(() => {
    if (!searchFocused || !searchOriginKey || !isReliableUserPosition(effectivePosition)) {
      if (!searchOriginKey) setSuggestionDistanceLabels({});
      return;
    }

    const visiblePlaces = suggestions
      .filter(item => !item.isCityGroup && item.type === 'place' && isInsideIndiaLatLng(item.lat, item.lng))
      .slice(0, 8);
    if (!visiblePlaces.length) {
      setSuggestionDistanceLabels({});
      return;
    }

    let cancelled = false;
    const origin = { latitude: effectivePosition.latitude, longitude: effectivePosition.longitude };
    withRoutedDistanceFields(
      origin,
      visiblePlaces,
      item => ({ latitude: item.lat, longitude: item.lng }),
      8,
    ).then(items => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const item of items) {
        if (item.distanceLabel) next[item.id] = item.distanceLabel;
      }
      setSuggestionDistanceLabels(next);
    }).catch(() => {
      if (!cancelled) setSuggestionDistanceLabels({});
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, searchOriginKey, searchFocused]);

  const flyToCity = useCallback(async (places: MarkerData[], cityQuery: string) => {
    lockMapView();
    const q = cityQuery.trim().toLowerCase();
    setActiveTab('places');

    const exactCity = places.filter(p => (p.city || '').toLowerCase() === q);
    const partialCity = places.filter(p => (p.city || '').toLowerCase().includes(q));
    const cityHits = exactCity.length > 0 ? exactCity : partialCity;

    if (cityHits.length >= 2) {
      mergePlaceMarkers(cityHits);
      postToWebView({
        type: 'fitBounds',
        bounds: cityHits.map(p => [p.lat, p.lng]),
        maxZoom: CITY_ZOOM,
      });
      return true;
    }

    if (cityHits.length === 1) {
      mergePlaceMarkers(cityHits);
      postToWebView({
        type: 'flyTo',
        lat: cityHits[0].lat,
        lng: cityHits[0].lng,
        zoom: CITY_ZOOM,
      });
      return true;
    }

    // Geocode city in India so we still zoom even with sparse place data
    try {
      const { fetchWithTimeout } = require('../utils/fetchWithTimeout') as typeof import('../utils/fetchWithTimeout');
      const res = await fetchWithTimeout(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(`${cityQuery}, India`)}&limit=1&countrycodes=in&viewbox=67.8,37.6,97.6,6.4&bounded=1`,
        { headers: { 'Accept-Language': 'en', 'User-Agent': 'PalSafar-Mobile/1.0' } },
        5000,
      );
      if (res.ok) {
        const data = await res.json();
        const gLat = data?.[0]?.lat != null ? parseFloat(data[0].lat) : Number.NaN;
        const gLng = data?.[0]?.lon != null ? parseFloat(data[0].lon) : Number.NaN;
        if (isInsideIndiaLatLng(gLat, gLng)) {
          postToWebView({
            type: 'flyTo',
            lat: gLat,
            lng: gLng,
            zoom: CITY_ZOOM,
          });
          return true;
        }
      }
    } catch (e) {
    }

    return false;
  }, [mergePlaceMarkers, postToWebView, lockMapView]);

  const flyToSearchResults = useCallback(async (places: MarkerData[], query: string) => {
    if (!places.length) return;
    const q = query.trim().toLowerCase();

    const exactPlace = places.find(p => p.name.toLowerCase() === q);
    const exactCity = places.filter(p => (p.city || '').toLowerCase() === q);
    const cityPartial = places.filter(p => (p.city || '').toLowerCase().includes(q));
    const cityHits = exactCity.length > 0 ? exactCity : cityPartial;

    // Prefer city overview whenever the query matches a city and isn't an exact place name
    const cityNameVotes = new Map<string, number>();
    cityHits.forEach(p => {
      const c = (p.city || '').toLowerCase();
      if (!c) return;
      cityNameVotes.set(c, (cityNameVotes.get(c) || 0) + 1);
    });
    const topCity = [...cityNameVotes.entries()].sort((a, b) => b[1] - a[1])[0];
    const majorityCity =
      topCity && topCity[1] >= Math.max(2, Math.ceil(places.length * 0.4)) ? topCity[0] : null;

    const isCitySearch =
      !exactPlace &&
      (
        cityHits.length >= 2 ||
        !!majorityCity ||
        (exactCity.length >= 1) ||
        (cityPartial.length >= 1 && cityPartial.length === places.length)
      );

    if (isCitySearch) {
      const cityLabel = majorityCity || exactCity[0]?.city || cityHits[0]?.city || query;
      const ok = await flyToCity(places, cityLabel);
      if (ok) return;
    }

    const best =
      exactPlace ||
      places.find(p => p.name.toLowerCase().startsWith(q)) ||
      places[0];
    setActiveTab('places');
    handleMarkerPress(best);
  }, [handleMarkerPress, flyToCity]);

  const runPlaceSearch = useCallback(async (rawQuery?: string) => {
    const q = (rawQuery ?? searchQuery).trim();
    if (!q) return;

    postToWebView({ type: 'clearSelectedMarker' });
    setSelectedMarker(null);
    setIsSearching(true);
    setSearchFocused(false);
    Keyboard.dismiss();
    try {
      let mapped = remoteSuggestions;
      if (DEV_FLAGS.USE_SERVER_API) {
        const res = await searchApi.search({ q, limit: 100, sort: 'relevance' });
        const places = ((res as any)?.data || res || []) as any[];
        mapped = places
          .filter((p: any) => isInsideIndiaLatLng(p.latitude, p.longitude))
          .map(apiPlaceToMarker);
      }

      if (!mapped.length) {
        const local = [...allPlaces].filter(item =>
          item.name.toLowerCase().includes(q.toLowerCase()) ||
          (item.city && item.city.toLowerCase().includes(q.toLowerCase()))
        );
        if (!local.length) {
          // Still try geocoding a city name
          const zoomed = await flyToCity([], q);
          if (!zoomed) {
            Alert.alert('Not found', `No tourist places found for "${q}". Try a city or place name.`);
          }
          return;
        }
        mapped = local;
      }

      mergePlaceMarkers(mapped);
      setRemoteSuggestions(mapped.slice(0, 8));
      await flyToSearchResults(mapped, q);
    } catch (e) {
      Alert.alert('Search failed', 'Could not search places right now. Check your connection and try again.');
    } finally {
      setIsSearching(false);
    }
  }, [searchQuery, remoteSuggestions, allPlaces, apiPlaceToMarker, mergePlaceMarkers, flyToSearchResults, flyToCity, postToWebView]);

  const handleSelectSuggestion = useCallback(async (item: MarkerData) => {
    fetchCounterRef.current += 1;
    vendorFetchCounterRef.current += 1;
    searchGenRef.current += 1;
    setSearchQuery(item.name);
    setSearchFocused(false);
    Keyboard.dismiss();
    if (item.type === 'place') {
      setActiveTab('places');
      if (!item.isCityGroup) {
        recordSearchedPlace({
          id: item.id,
          name: item.name,
          city: item.city,
          state: item.state,
          category: item.category,
        });
      }
      if (item.isCityGroup && item.city) {
        const sameCity = (remoteSuggestions.length ? remoteSuggestions : allPlaces).filter(
          p => p.city && p.city.toLowerCase() === item.city!.toLowerCase() && !p.isCityGroup,
        );
        const pool = sameCity.length ? sameCity : remoteSuggestions.filter(p => !p.isCityGroup);
        mergePlaceMarkers(pool.length ? pool : [item]);
        handleMarkerPress(item);
        await flyToCity(pool.length ? pool : [item], item.city);
        return;
      }
      // If the typed query matches this place's city, zoom to the city instead of one pin
      const typed = searchQuery.trim().toLowerCase();
      if (
        item.city &&
        typed &&
        (item.city.toLowerCase() === typed || item.city.toLowerCase().startsWith(typed)) &&
        item.name.toLowerCase() !== typed
      ) {
        const sameCity = (remoteSuggestions.length ? remoteSuggestions : allPlaces).filter(
          p => p.city && p.city.toLowerCase() === item.city!.toLowerCase() && !p.isCityGroup,
        );
        if (sameCity.length >= 2) {
          mergePlaceMarkers(sameCity);
          await flyToCity(sameCity, item.city);
          return;
        }
      }
      mergePlaceMarkers([item]);
      handleMarkerPress(item);
    } else {
      setActiveTab('vendors');
      handleMarkerPress(item);
    }
  }, [handleMarkerPress, remoteSuggestions, allPlaces, mergePlaceMarkers, flyToCity, searchQuery]);

  const ALLOWED_MESSAGE_TYPES = useMemo(
    () => new Set(['mapReady', 'mapBoundsChanged', 'markerPress', 'zoomChanged', 'cameraMoved', 'cameraIdle', 'mapError']),
    [],
  );

  const handleWebMessage = useCallback((event: any) => {
    try {
      const raw = event?.nativeEvent?.data;
      if (typeof raw !== 'string') return;
      const data = parseJsonObject(raw) as Record<string, any> | null;
      if (!data || !data.type || !ALLOWED_MESSAGE_TYPES.has(String(data.type))) return;
      switch (data.type) {
        case 'mapReady':
          setMapReady(true);
          setMapError(null);
          pushUserLocationToMap();
          if (!sessionRestoredRef.current) {
            sessionRestoredRef.current = true;
            void loadMapSession().then(session => {
              if (!session) return;
              const restoreTab =
                shouldRestoreSavedMapTab({
                  selectedPlaceId: selectedPlaceIdRef.current,
                  selectedVendorId: selectedVendorIdRef.current,
                  reviewMode: reviewModeRef.current,
                  initialMapTab: initialMapTabRef.current,
                }) && !skipSessionTabRestoreRef.current;
              // The Events layer re-anchors on live GPS, so a previous session's
              // camera is stale: restore the tab/category but never its centre.
              // Directions keep the old restore — the route fit owns the camera
              // and the GPS anchor is skipped for them anyway.
              const eventsLayer =
                !directionsRef.current &&
                (resolveExplicitMapTab(initialMapTabRef.current, reviewModeRef.current) === 'events' ||
                  (restoreTab && session.tab === 'events'));
              if (restoreTab) {
                if (session.category) setSelectedMapCategory(session.category);
                if (session.tab) setActiveTab(session.tab);
                if (!eventsLayer) {
                  const clamped = clampToIndiaLatLng(session.lat, session.lng);
                  postToWebView({
                    type: 'restoreView',
                    lat: clamped.latitude,
                    lng: clamped.longitude,
                    zoom: Math.max(5, session.zoom),
                  });
                }
                if (session.selectedMarkerId) {
                  pendingSessionMarkerIdRef.current = session.selectedMarkerId;
                }
              } else if (!eventsLayer) {
                const clamped = clampToIndiaLatLng(session.lat, session.lng);
                postToWebView({
                  type: 'restoreView',
                  lat: clamped.latitude,
                  lng: clamped.longitude,
                  zoom: Math.max(5, session.zoom),
                });
              }
            });
          }
          break;
        case 'mapError':
          setMapError(data.message || 'Map failed to load');
          setMapReady(false);
          break;
        case 'mapBoundsChanged': {
          if (
            eventsGpsPendingRef.current &&
            Date.now() > programmaticMoveUntilRef.current
          ) {
            // The camera moved outside any programmatic window — the user is
            // driving now, so drop the pending anchor instead of yanking it.
            eventsGpsPendingRef.current = false;
            eventsGpsSeqRef.current += 1;
            eventsGpsInitDoneRef.current = true;
          }
          if (data.bounds) {
            const zoom = typeof data.zoom === 'number' ? data.zoom : currentZoomRef.current;
            scheduleMapFetch(data.bounds, zoom);
          }
          break;
        }
        case 'cameraIdle': {
          if (lastBoundsRef.current) {
            const zoom = typeof data.zoom === 'number' ? data.zoom : currentZoomRef.current;
            if (activeTab === 'places') {
              if (!lastFetchedBoundsRef.current || !viewportsSimilar(lastFetchedBoundsRef.current, lastBoundsRef.current, currentZoomRef.current, zoom)) {
                fetchMapData(lastBoundsRef.current, zoom);
              }
            } else if (activeTab === 'events') {
              void fetchEventsForViewport(lastBoundsRef.current, zoom);
            } else {
              void fetchVendorsForViewport(lastBoundsRef.current);
            }
          }
          break;
        }
        case 'markerPress': {
          const marker = markerLookup.get(data.id);
          if (marker) handleMarkerPress(marker);
          break;
        }
      }
    } catch { }
  }, [markerLookup, handleMarkerPress, scheduleMapFetch, fetchMapData, fetchVendorsForViewport, fetchEventsForViewport, activeTab, pushUserLocationToMap, ALLOWED_MESSAGE_TYPES, postToWebView]);

  useEffect(() => {
    if (mapReady || mapError) return;
    const t = setTimeout(() => {
      setMapError('Map is taking too long. Tap Retry.');
    }, 20000);
    return () => clearTimeout(t);
  }, [mapReady, mapError, webViewKey]);

  const reloadMap = useCallback(() => {
    setMapReady(false);
    setMapError(null);
    setWebViewKey(k => k + 1);
  }, []);

  const handleAddPhoto = useCallback(async (marker: MarkerData) => {
    const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8, selectionLimit: 1 });
    if (result.didCancel || !result.assets?.[0]?.uri) return;
    const uri = result.assets[0].uri;
    try {
      const uploadRes = await uploadApi.uploadImage(uri);
      const contributed = await userPlaceImagesApi.contribute(marker.id, uploadRes.url);
      const points =
        typeof (contributed as { points?: number })?.points === 'number' &&
        (contributed as { points: number }).points > 0
          ? (contributed as { points: number }).points
          : 0;
      Alert.alert(
        points > 0 ? 'PalPoints earned' : 'Submitted',
        points > 0
          ? `+${points} PalPoints added. Your photo is under review.`
          : 'Your photo has been submitted for admin review. You will get a notification when it is reviewed.',
      );
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Failed to submit photo';
      Alert.alert('Error', msg);
    }
  }, []);

  const closeSheet = useCallback(() => {
    postToWebView({ type: 'clearSelectedMarker' });
    postToWebView({ type: 'clearRoute' });
    setSelectedMarker(null);
    setIsNavigating(false);
    setRoute(null);
    setRouteStatus('idle');
  }, [postToWebView]);

  const _handleOpenPlace = useCallback(() => {
    if (!selectedMarker || selectedMarker.type !== 'place') return;
    navigation.navigate('SpotDetail', { spotId: selectedMarker.id });
  }, [selectedMarker, navigation]);

  const _handleSavePlace = useCallback(async () => {
    if (!selectedMarker || selectedMarker.type !== 'place') return;
    setPlaceSavingId(selectedMarker.id);
    try {
      if (savedPlaceIds.has(selectedMarker.id)) {
        await placesApi.unsave(selectedMarker.id);
        setSavedPlaceIds(prev => { const n = new Set(prev); n.delete(selectedMarker.id); return n; });
        showSuccess('Removed from saved');
      } else {
        await placesApi.save(selectedMarker.id);
        setSavedPlaceIds(prev => new Set(prev).add(selectedMarker.id));
        showSuccess('Place saved');
      }
    } catch {
      showError('Could not update saved places');
    } finally {
      setPlaceSavingId(null);
    }
  }, [selectedMarker, savedPlaceIds, showSuccess, showError]);

  /**
 * The one internal directions sequence.
 *
 * Shared by the map place/vendor/event cards and by the `directions` route param
 * that every non-ride workspace navigates to. Extracting it keeps permission
 * handling, the fresh-GPS retry, and the OSRM fetch identical whichever surface
 * asked, instead of re-implemented per workspace.
 */
  const startInternalRoute = useCallback(async (
    dest: { latitude: number; longitude: number },
    label?: string | null,
  ) => {
    routeDestinationLabelRef.current = label ?? null;
    lockMapView();

    let pos = effectivePositionRef.current ?? effectivePosition;
    let permitted = hasPermission;
    if (!permitted) {
      const granted = await requestPermission();
      if (!granted) {
        if (__DEV__) {
          console.warn('[PalSafarGPS] navigate_blocked', {
            reason: 'permission_denied',
            accuracyM: pos?.accuracy ?? null,
            ageMs: pos?.timestamp != null ? Date.now() - pos.timestamp : null,
            permission: false,
          });
        }
        Alert.alert('Permission Denied', MAP_NAVIGATE_MESSAGES.permission_denied);
        return false;
      }
      permitted = true;
      pos = effectivePositionRef.current ?? effectivePosition;
    }

    if (!isNavigableUserPosition(pos)) {
      if (__DEV__) {
        console.warn('[PalSafarGPS] navigate_retry_fresh', {
          ...describeUserPositionRejection(pos, NAVIGATION_ACCURACY_MAX_M),
          permission: permitted,
          provider: 'fused',
        });
      }
      const fresh = await requestFreshPosition();
      if (fresh) {
        pos = fresh;
        effectivePositionRef.current = fresh;
      }
    }

    const plan = planMapPlaceNavigate({
      hasPlace: true,
      destLat: dest.latitude,
      destLng: dest.longitude,
      hasPermission: permitted,
      currentPosition: pos,
    });
    logMapNavigate(plan);

    if (plan.action !== 'route') {
      if (__DEV__) {
        console.warn('[PalSafarGPS] navigate_blocked', {
          ...describeUserPositionRejection(pos, NAVIGATION_ACCURACY_MAX_M),
          permission: permitted,
          provider: 'fused',
        });
      }
      Alert.alert('Location unavailable', MAP_NAVIGATE_MESSAGES.gps_unavailable);
      return false;
    }

    try {
      await calculateRoute(dest.latitude, dest.longitude);
      return true;
    } catch {
      Alert.alert('Routing error', MAP_NAVIGATE_MESSAGES.routing_error);
      return false;
    }
  }, [effectivePosition, hasPermission, requestPermission, requestFreshPosition, calculateRoute, lockMapView]);

  const handleNavigate = useCallback(async () => {
    const marker = selectedMarkerRef.current ?? selectedMarker;
    const plan = planMapPlaceNavigate({
      hasPlace: Boolean(marker),
      destLat: marker?.lat,
      destLng: marker?.lng,
      hasPermission,
      currentPosition: effectivePositionRef.current ?? effectivePosition,
    });
    logMapNavigate(plan, { pressed: true });

    if (plan.action === 'no_place') {
      Alert.alert('Location unavailable', MAP_NAVIGATE_MESSAGES.no_place);
      return;
    }
    if (plan.action === 'invalid_destination') {
      Alert.alert('Location unavailable', MAP_NAVIGATE_MESSAGES.invalid_destination);
      return;
    }

    const dest = parseLatLng(marker!.lat, marker!.lng);
    if (!dest) {
      Alert.alert('Location unavailable', MAP_NAVIGATE_MESSAGES.invalid_destination);
      return;
    }

    // Close the card immediately so the map and road path are visible.
    setSelectedMarker(null);
    lockMapView();
    postToWebView({ type: 'setSelectedMarker', id: marker!.id });

    await startInternalRoute(dest, marker!.name);
  }, [selectedMarker, effectivePosition, hasPermission, postToWebView, startInternalRoute, lockMapView]);

  /**
   * Internal directions request from another workspace (vendor offer, event
   * detail, trip stop, itinerary, reel business card).
   *
   * Gated on `mapReady` so the WebView can actually paint the polyline, and on
   * `directionsKey` so re-pressing "Directions" for the same place re-routes
   * while a stale param does not fire twice.
   */
  const lastDirectionsKeyRef = useRef<number | null>(null);
  useEffect(() => {
    if (!directions || directionsKey == null) return;
    if (lastDirectionsKeyRef.current === directionsKey) return;
    if (!mapReady) return;

    const resolved = resolveInternalDirectionsDestination(directions);
    if (!resolved) {
      lastDirectionsKeyRef.current = directionsKey;
      Alert.alert('Location unavailable', 'Directions are not available for this place.');
      return;
    }

    lastDirectionsKeyRef.current = directionsKey;
    skipSessionTabRestoreRef.current = true;
    void startInternalRoute(resolved, resolved.label);
  }, [directions, directionsKey, mapReady, startInternalRoute]);

  const handleEndNavigation = useCallback(() => {
    setIsNavigating(false);
    setRoute(null);
    setRouteStatus('idle');
    setRouteCardVisible(false);
    routeRequestIdRef.current += 1;
    postToWebView({ type: 'clearRoute' });
  }, [postToWebView]);

  const _handleCall = useCallback(() => {
    if (!selectedMarker) return;
    const phone = selectedMarker.contactPhone || selectedMarker.phone;
    if (phone) {
      Linking.openURL(`tel:${phone}`).catch(() => {});
    } else {
      Alert.alert('Not Available', 'No phone number listed for this place.');
    }
  }, [selectedMarker]);

  const _handleWebsite = useCallback(() => {
    if (!selectedMarker) return;
    const website = selectedMarker.website;
    if (website) {
      Linking.openURL(website).catch(() => {});
    } else {
      Linking.openURL('https://www.google.com/search?q=' + encodeURIComponent(selectedMarker.name)).catch(() => {});
    }
  }, [selectedMarker]);

  const refreshItineraryPlaceIds = useCallback(async () => {
    if (isGuest) return;
    const ids = await loadItineraryPlaceIdSet(user?.currentItinerary);
    setAddedPlaceIds(ids);
  }, [isGuest, user?.currentItinerary]);

  useEffect(() => {
    void refreshItineraryPlaceIds();
  }, [refreshItineraryPlaceIds]);

  useFocusEffect(
    useCallback(() => {
      void refreshItineraryPlaceIds();
    }, [refreshItineraryPlaceIds]),
  );

  const handleAddToItinerary = useCallback(async () => {
    if (!selectedMarker || selectedMarker.type === 'vendor') return;
    const id = selectedMarker.id;

    if (isPlaceInItinerary(id, addedPlaceIds)) return;
    if (pendingItineraryAddsRef.current.has(id)) return;

    if (isGuest) {
      Alert.alert('Sign In Required', 'Create an account or sign in to save places to your itinerary.');
      return;
    }

    const place: TouristSpot = {
      id,
      name: selectedMarker.name,
      city: selectedMarker.city || '',
      state: selectedMarker.state || 'Madhya Pradesh',
      latitude: selectedMarker.lat,
      longitude: selectedMarker.lng,
      category: selectedMarker.category || 'heritage',
      difficulty: 'easy',
      description: selectedMarker.description || '',
      shortDescription: selectedMarker.description || '',
      imageUri: selectedMarker.image || null,
      rating: selectedMarker.rating,
    };
    cacheItineraryPlace(place);

    pendingItineraryAddsRef.current.add(id);
    setAddingPlaceId(id);
    setAddedPlaceIds(prev => new Set(prev).add(id));
    setUser(prev => {
      const list = prev.currentItinerary || [];
      if (list.includes(id)) return prev;
      return { ...prev, currentItinerary: [...list, id] };
    });
    showSuccess('Added to your itinerary');

    try {
      const draftTripId = await AsyncStorage.getItem(DRAFT_TRIP_ID_KEY);
      const result = await quickAddPlaceToTrip(id, {
        name: selectedMarker.name,
        city: selectedMarker.city,
        tripId: draftTripId || undefined,
      });
      tripsApi.getById(result.tripId).then(seedDraftTripCache).catch(() => {});
    } catch (err: any) {
      setAddedPlaceIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setUser(prev => ({
        ...prev,
        currentItinerary: (prev.currentItinerary || []).filter(placeId => placeId !== id),
      }));
      if (err?.status === 401) {
        Alert.alert('Sign In Required', 'Create an account or sign in to save places to your itinerary.');
      } else {
        showError(err?.message || 'Could not add this place to your itinerary.');
      }
    } finally {
      pendingItineraryAddsRef.current.delete(id);
      setAddingPlaceId(current => (current === id ? null : current));
    }
  }, [selectedMarker, setUser, isGuest, addedPlaceIds, showSuccess, showError]);

  const handleBookRide = useCallback(() => {
    if (!selectedMarker) return;
    if (!isValidLatLng(selectedMarker.lat, selectedMarker.lng)) {
      Alert.alert('Location unavailable', 'This place does not have valid coordinates.');
      return;
    }
    setRideSheetVisible(true);
  }, [selectedMarker]);

  const _handleRedeemOffer = useCallback(() => {
    if (!selectedMarker) return;
    closeSheet();
  }, [selectedMarker, closeSheet]);

  const handleFlyToLocation = useCallback(async () => {
    let pos = effectivePosition;
    if (!pos) {
      if (!hasPermission) {
        const granted = await requestPermission();
        if (!granted) return;
        pos = effectivePosition;
      }
      if (!pos) {
        postToWebView({ type: 'flyTo', lat: INDIA_OVERVIEW.lat, lng: INDIA_OVERVIEW.lng, zoom: INDIA_OVERVIEW.zoom });
        return;
      }
    }
    if (!isInsideIndiaLatLng(pos.latitude, pos.longitude)) {
      postToWebView({ type: 'flyTo', lat: INDIA_OVERVIEW.lat, lng: INDIA_OVERVIEW.lng, zoom: INDIA_OVERVIEW.zoom });
      return;
    }
    postToWebView({ type: 'flyTo', lat: pos.latitude, lng: pos.longitude, zoom: MAP_TAB_ZOOM });
    pushUserLocationToMap(pos);
  }, [effectivePosition, hasPermission, requestPermission, postToWebView, pushUserLocationToMap]);

  const handleZoomIn = useCallback(() => {
    postToWebView({ type: 'zoomIn' });
  }, [postToWebView]);

  const handleZoomOut = useCallback(() => {
    postToWebView({ type: 'zoomOut' });
  }, [postToWebView]);

  const _handleRetry = useCallback(() => {
    setLoadError(null);
    setIsLoading(true);
    if (onRetry) onRetry();
    setIsLoading(false);
  }, [onRetry]);

  const travelOrigin =
    selectedMarker?.type === 'vendor' && isReliableUserPosition(effectivePosition)
      ? parseLatLng(effectivePosition!.latitude, effectivePosition!.longitude)
      : null;
  const travelDest =
    selectedMarker?.type === 'vendor' ? parseLatLng(selectedMarker.lat, selectedMarker.lng) : null;
  const { result: travelTime } = useTravelTime(
    travelOrigin,
    travelDest,
    selectedMarker?.type === 'vendor' ? selectedMarker.id : null,
  );
  const routedTravelTime = travelTime?.source === 'routing' ? travelTime : null;
  const selectedDistanceLabel = useMemo(() => {
    if (!selectedMarker) return undefined;
    if (!isReliableUserPosition(effectivePosition)) return undefined;
    if (!travelDest) return undefined;
    const meters = routedTravelTime?.distanceMeters;
    if (!Number.isFinite(meters)) return undefined;
    const label = formatDistanceFromYou(meters as number);
    return label || undefined;
  }, [selectedMarker, effectivePosition, travelDest, routedTravelTime?.distanceMeters]);

  const handleVendorAddToTrip = useCallback(async () => {
    if (!selectedMarker || selectedMarker.type !== 'vendor') return;
    const id = selectedMarker.id;

    if (isPlaceInItinerary(id, addedPlaceIds)) return;
    if (pendingItineraryAddsRef.current.has(id)) return;

    if (isGuest) {
      Alert.alert('Sign In Required', 'Create an account or sign in to save places to your itinerary.');
      return;
    }

    const place: TouristSpot = {
      id,
      name: selectedMarker.name,
      city: selectedMarker.city || '',
      state: selectedMarker.state || 'Madhya Pradesh',
      latitude: selectedMarker.lat,
      longitude: selectedMarker.lng,
      category: selectedMarker.category || 'local_experience',
      difficulty: 'easy',
      description: selectedMarker.description || '',
      shortDescription: selectedMarker.description || '',
      imageUri: selectedMarker.image || null,
      rating: selectedMarker.rating,
    };
    cacheItineraryPlace(place);

    pendingItineraryAddsRef.current.add(id);
    setAddingPlaceId(id);
    setAddedPlaceIds(prev => new Set(prev).add(id));
    setUser(prev => {
      const list = prev.currentItinerary || [];
      if (list.includes(id)) return prev;
      return { ...prev, currentItinerary: [...list, id] };
    });
    showSuccess('Added to your itinerary');

    try {
      const draftTripId = await AsyncStorage.getItem(DRAFT_TRIP_ID_KEY);
      const result = await quickAddPlaceToTrip(id, {
        name: selectedMarker.name,
        city: selectedMarker.city,
        tripId: draftTripId || undefined,
      });
      tripsApi.getById(result.tripId).then(seedDraftTripCache).catch(() => {});
    } catch (err: any) {
      setAddedPlaceIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setUser(prev => ({
        ...prev,
        currentItinerary: (prev.currentItinerary || []).filter(placeId => placeId !== id),
      }));
      if (err?.status === 401) {
        Alert.alert('Sign In Required', 'Create an account or sign in to save places to your itinerary.');
      } else {
        showError(err?.message || 'Could not add this place to your itinerary.');
      }
    } finally {
      pendingItineraryAddsRef.current.delete(id);
      setAddingPlaceId(current => (current === id ? null : current));
    }
  }, [selectedMarker, setUser, isGuest, addedPlaceIds, showSuccess, showError]);

  const handleWriteVendorReview = useCallback((vendorId: string) => {
    if (isGuest) {
      Alert.alert('Sign In Required', 'Create an account or sign in to review this business.');
      return;
    }
    // Exit review-pick mode so returning to Map does not show the stale banner again.
    navigation.setParams({ reviewMode: false });
    handleMapTabChange('vendors');
    closeSheet();
    navigation.navigate('VendorProfile', { vendorId, openReview: true });
  }, [closeSheet, handleMapTabChange, isGuest, navigation]);

  const detailBottomInset = tabClearance - MAIN_TAB_CONTENT_GAP - 16;
  const controlsBottom = selectedMarker
    ? detailBottomInset + Math.min(selectedMarker.type === 'vendor' ? 280 : 340, SCREEN_H * 0.42)
    : tabClearance + 8;
  const fetchingChipTop = showFilters
    ? insets.top + (activeTab === 'places' ? 198 : 142)
    : insets.top + (responsive.isSmallPhone ? 72 : 88);

  const bgColor = MapExploreTheme.background;
  const headerText = '#000000';
  const mutedText = '#6B6B6B';

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <SafeWebView
        key={webViewKey}
        ref={webViewRef}
        source={{ html: MAP_HTML, baseUrl: 'about:blank' }}
        originWhitelist={['*']}
        style={styles.map}
        onMessage={handleWebMessage}
        onError={() => {
          setMapError('WebView failed to load the map');
        }}
        onRenderProcessGone={() => {
          setMapReady(false);
          setWebViewKey(k => k + 1);
        }}
        onContentProcessDidTerminate={() => {
          setMapReady(false);
          setWebViewKey(k => k + 1);
        }}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        allowsBackForwardNavigationGestures={false}
        mixedContentMode="always"
        mediaPlaybackRequiresUserAction={false}
        androidLayerType="hardware"
        setSupportMultipleWindows={false}
        onLoadEnd={() => {
          // Soft bump: if HTML loaded but mapReady was lost, ask page to re-announce
          webViewRef.current?.injectJavaScript(`
            (function(){
              try {
                if (window.L && document.getElementById('map') && window.ReactNativeWebView) {
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mapReady' }));
                }
              } catch (e) {}
              true;
            })();
          `);
        }}
      />

      {!mapReady && (
        <View style={[styles.mapLoadingOverlay, { backgroundColor: mapError ? bgColor : 'rgba(11,18,32,0.88)' }]}>
          {!mapError && (
            <Image
              source={require('../assets/explore_map.png')}
              style={[StyleSheet.absoluteFillObject, { opacity: 0.45 }]}
              resizeMode="cover"
            />
          )}
          {mapError ? (
            <>
              <Icon name="cloud-offline-outline" size={36} color={Pal.colors.light.primary} />
              <Text style={[styles.loadingText, { color: headerText, marginTop: 12 }]}>Map unavailable</Text>
              <Text style={[styles.loadingSubtext, { color: mutedText }]}>{mapError}</Text>
              <TouchableOpacity style={styles.retryBtn} onPress={reloadMap} activeOpacity={0.8}>
                <Icon name="refresh" size={18} color="#FFF" />
                <Text style={styles.retryBtnText}>Retry</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <ActivityIndicator size="large" color="#F5D0A9" />
              <Text style={[styles.loadingText, { color: '#FFFFFF', marginTop: 12 }]}>Loading hybrid map...</Text>
            </>
          )}
        </View>
      )}

      {isNavigating && (
        <View style={[styles.navigatingContainer, { paddingTop: insets.top + 8 }]}>
          <TouchableOpacity style={styles.endNavBtn} onPress={handleEndNavigation} activeOpacity={0.8}>
            <Icon name="close-circle" size={20} color="#FFF" />
            <Text style={styles.endNavText}>End Navigation</Text>
          </TouchableOpacity>

          {/* Distance + ETA. The OSRM response already carried both; they were
              computed and then discarded, so the summary is pure surfacing. */}
          {route ? (
            <View style={styles.routeSummary}>
              {route.label ? (
                <Text style={styles.routeSummaryLabel} numberOfLines={1}>
                  {route.label}
                </Text>
              ) : null}
              <View style={styles.routeSummaryStats}>
                <Icon name="navigate" size={14} color={INTERNAL_ROUTE_COLOR} />
                <Text style={styles.routeSummaryText}>
                  {formatDistance(route.distanceMeters)}
                </Text>
                <Text style={styles.routeSummaryDivider}>·</Text>
                <Text style={styles.routeSummaryText}>
                  {formatDuration(route.durationSeconds)}
                </Text>
              </View>
            </View>
          ) : null}
        </View>
      )}

      <Animated.View style={[styles.tabContainer, { paddingTop: insets.top + 6, opacity: fadeAnim }]}>
        <MapExploreSearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setTimeout(() => setSearchFocused(false), 220)}
          onSubmit={() => runPlaceSearch()}
          onClear={() => {
            setSearchQuery('');
            setRemoteSuggestions([]);
          }}
          onMenu={() => Alert.alert('Map menu', 'Filters and saved places')}
          onFilterToggle={() => setShowFilters(prev => !prev)}
          filtersOpen={showFilters}
          loading={isSearching}
        />

        {showFilters && (
          <View style={styles.filterSection}>
            {activeTab === 'events' ? (
              <View style={styles.eventsToolbar}>
                <View style={styles.segmentWrap}>
                  <MapSegmentControl active={activeTab} onChange={handleMapTabChange} />
                </View>
                <TouchableOpacity
                  style={styles.addEventBtn}
                  onPress={() => navigation.navigate('AddEvent')}
                  activeOpacity={0.9}
                  accessibilityRole="button"
                  accessibilityLabel="Add event"
                  accessibilityHint="Opens the event submission form"
                >
                  <Icon name="add" size={18} color="#FFFFFF" />
                  <Text style={styles.addEventBtnText}>Add Event</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <MapSegmentControl active={activeTab} onChange={handleMapTabChange} />
            )}

            {activeTab === 'events' && eventsLocationNotice ? (
              <View style={styles.reviewModeBanner}>
                <Icon
                  name={eventsLocationNotice === 'permission' ? 'lock-closed-outline' : 'navigate-outline'}
                  size={16}
                  color="#6B6B6B"
                />
                <Text style={styles.reviewModeBannerText}>
                  {eventsLocationNotice === 'permission'
                    ? 'Allow location access so Events starts at your position.'
                    : "Location unavailable — Events couldn't centre on you."}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    if (eventsLocationNotice === 'permission') {
                      openLocationSettings();
                      return;
                    }
                    setEventsLocationNotice(null);
                    eventsGpsInitDoneRef.current = false;
                    eventsGpsPendingRef.current = false;
                    setEventsGpsRetryTick(t => t + 1);
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={
                    eventsLocationNotice === 'permission' ? 'Open location settings' : 'Retry location'
                  }
                  testID={
                    eventsLocationNotice === 'permission'
                      ? 'events-open-location-settings'
                      : 'events-retry-location'
                  }
                >
                  <Text style={styles.eventsNoticeAction}>
                    {eventsLocationNotice === 'permission' ? 'Open settings' : 'Retry'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {activeTab === 'places' && (
              <MapCategoryChips
                selected={selectedMapCategory}
                onSelect={handleSelectMapCategory}
                chips={mapCategoryChips.length > 0 ? mapCategoryChips : undefined}
              />
            )}

            {reviewMode && activeTab === 'vendors' ? (
              <View style={styles.reviewModeBanner}>
                <Icon name="create-outline" size={16} color="#6B6B6B" />
                <Text style={styles.reviewModeBannerText}>Choose a business to review.</Text>
              </View>
            ) : null}
          </View>
        )}

        {searchFocused && (
          <View style={styles.luxurySuggestionsContainer}>
            {/* Subhead Header Row */}
            <View style={styles.resultsHeaderRow}>
              <View style={styles.resultsHeaderLeft}>
                <Icon name="location-outline" size={14} color="#6B6B6B" />
                <Text style={styles.resultsHeaderCityText} numberOfLines={1}>
                  {searchQuery.trim()
                    ? `Search results for "${searchQuery.trim()}"`
                    : suggestions.find(s => s.city)?.city
                      ? `Results near ${suggestions.find(s => s.city)?.city}${suggestions.find(s => s.state)?.state ? `, ${suggestions.find(s => s.state)?.state}` : ''}`
                      : 'Suggested places & spots'}
                </Text>
              </View>
              <Text style={styles.resultsHeaderCountText}>
                {suggestions.length > 0 ? `${suggestions.length}+ places found` : 'Searching places...'}
              </Text>
            </View>

            {/* Scrollable Luxury Result Cards */}
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: 420 }}
              contentContainerStyle={{ paddingBottom: 4 }}
            >
              {suggestions.map((item) => {
                const catTheme = getCategoryColor(item.category || item.sublabel);
                const pillTag = getPlacePillTag(item);
                const distLabel = suggestionDistanceLabels[item.id] || '';
                const distStr = distLabel || '';

                return (
                  <TouchableOpacity
                    key={`${item.type}-${item.id}`}
                    style={styles.luxurySearchCard}
                    onPress={() => handleSelectSuggestion(item)}
                    activeOpacity={0.88}
                  >
                    {/* Left Image Thumbnail Container with Overlapping Pin Badge */}
                    <View style={styles.cardImageWrapper}>
                      {item.image ? (
                        <Image source={{ uri: item.image }} style={styles.cardImg} resizeMode="cover" />
                      ) : (
                        <View style={[styles.cardImgPlaceholder, { backgroundColor: catTheme.bg }]}>
                          <Icon name={catTheme.icon} size={28} color={catTheme.text} />
                        </View>
                      )}

                      {/* Category Pin Badge Overlapping Right Edge */}
                      <View style={[styles.categoryPinBadge, { backgroundColor: catTheme.bg }]}>
                        <Icon name={catTheme.icon} size={15} color={catTheme.text} />
                      </View>
                    </View>

                    {/* Right Content Details */}
                    <View style={styles.cardContent}>
                      <Text style={styles.cardTitle} numberOfLines={1}>
                        {item.name}
                      </Text>

                      <Text style={[styles.cardCategoryText, { color: catTheme.text }]}>
                        {item.sublabel || item.category || 'Tourist Spot'}
                      </Text>

                      <View style={styles.cardLocationRow}>
                        <Icon name="location-outline" size={13} color="#6B6B6B" />
                        <Text style={styles.cardLocationText} numberOfLines={1}>
                          {[item.city, item.state].filter(Boolean).join(', ')}
                        </Text>
                        {distStr ? <Text style={styles.cardDistText}>{distStr}</Text> : null}
                        <Icon name="chevron-forward" size={14} color="#6B6B6B" style={{ marginLeft: 2 }} />
                      </View>

                      {/* Metadata Pills Row */}
                      <View style={styles.cardPillRow}>
                        <View style={styles.cardPill}>
                          <Icon name="time-outline" size={11} color="#6B6B6B" />
                          <Text style={styles.cardPillText}>
                            {item.estimatedDuration ? `${item.estimatedDuration} mins` : (item.isCityGroup ? 'City' : '1–2 hrs')}
                          </Text>
                        </View>

                        <View style={styles.cardPill}>
                          <Icon name={pillTag.icon} size={11} color={pillTag.color} />
                          <Text style={[styles.cardPillText, { color: pillTag.color }]}>
                            {pillTag.label}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}

              {/* Bottom "Can't find what you're looking for?" Banner Card */}
              <View style={styles.addMissingPlaceBanner}>
                <View style={styles.addMissingLeft}>
                  <View style={styles.addMissingPlusDisc}>
                    <Icon name="add" size={20} color="#6B6B6B" />
                  </View>
                  <View style={{ marginLeft: 10, flex: 1 }}>
                    <Text style={styles.addMissingTitle}>Can't find what you're looking for?</Text>
                    <Text style={styles.addMissingSub} numberOfLines={1}>Add a missing place to help other travellers.</Text>
                  </View>
                </View>

                <TouchableOpacity
                  style={styles.addMissingBtn}
                  onPress={() => {
                    setSearchFocused(false);
                    navigation.navigate('AddHiddenGem');
                  }}
                  activeOpacity={0.85}
                >
                  <Icon name="create-outline" size={13} color="#6B6B6B" style={{ marginRight: 4 }} />
                  <Text style={styles.addMissingBtnText}>Add a Place</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        )}
      </Animated.View>

      {/* Map status chip + offline badge */}
      {!searchFocused && (loadChip.visible || isMapFetching) && (
        <View style={{ position: 'absolute', top: fetchingChipTop, alignSelf: 'center', backgroundColor: 'rgba(30,30,50,0.88)', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', pointerEvents: 'none' }}>
          {isMapFetching && <ActivityIndicator size="small" color={Pal.colors.light.primary} />}
          <Text style={{ marginLeft: isMapFetching ? 8 : 0, color: '#FFF', fontSize: 13, fontWeight: '600' }}>
            {loadChip.message
              || (activeTab === 'vendors'
                ? 'Loading nearby vendors…'
                : activeTab === 'events'
                  ? 'Loading nearby events…'
                  : 'Loading nearby places…')}
          </Text>
        </View>
      )}
      {isOffline && (
        <View style={{ position: 'absolute', top: fetchingChipTop + 44, alignSelf: 'center', backgroundColor: 'rgba(180,83,9,0.92)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 }}>
          <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '700' }}>Offline Mode</Text>
        </View>
      )}

      <MapFloatingControls
        bottom={controlsBottom}
        topOffset={insets.top + (responsive.isSmallPhone ? 88 : 104)}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onLocate={handleFlyToLocation}
      />

      {/* Place detail card */}
      {selectedMarker && selectedMarker.type === 'vendor' && (
        <MapVendorDetailCard
          vendorId={selectedMarker.id}
          distanceLabel={selectedDistanceLabel}
          bottomInset={detailBottomInset}
          navPreview={
            travelTime
              ? {
                  etaMin: Math.max(1, Math.round(travelTime.durationSeconds / 60)),
                  distanceKm: (travelTime.distanceMeters / 1000).toFixed(1),
                }
              : null
          }
          onClose={closeSheet}
          onBookRide={handleBookRide}
          onAddToTrip={handleVendorAddToTrip}
          inItinerary={isPlaceInItinerary(selectedMarker.id, addedPlaceIds)}
          addingToItinerary={addingPlaceId === selectedMarker.id}
          onNavigate={handleNavigate}
          onOpenProfile={() => {
            closeSheet();
            navigation.navigate('VendorProfile', { vendorId: selectedMarker.id });
          }}
          onOpenReel={(reelId, extras) => {
            navigation.navigate('ReelDetail', {
              reelId,
              reels: extras?.reels,
              initialIndex: extras?.initialIndex,
            });
          }}
          onOpenVendorReels={() => {
            closeSheet();
            navigation.navigate('VendorReels', {
              vendorId: selectedMarker.id,
              vendorName: selectedMarker.name
            });
          }}
          onViewAllOffers={() => {
            closeSheet();
            onViewVendorContent?.(selectedMarker.id, selectedMarker.name, 'offers');
          }}
          onOpenOffer={offerId => {
            vendorsApi.recordOfferClick(offerId).catch(() => {});
            closeSheet();
            navigation.navigate('VendorOfferDetail', { offerId });
          }}
          onWriteReview={() => handleWriteVendorReview(selectedMarker.id)}
        />
      )}

      {selectedMarker && selectedMarker.type === 'event' && (
        <MapEventDetailCard
          marker={selectedMarker}
          bottomInset={detailBottomInset}
          locationUnavailable={!isReliableUserPosition(effectivePosition)}
          onClose={closeSheet}
          onBookRide={handleBookRide}
          onNavigate={handleNavigate}
          onOpenEvent={() => {
            const eventIdOrSlug = selectedMarker.eventIdOrSlug || selectedMarker.id;
            closeSheet();
            navigation.navigate('EventDetail', { eventIdOrSlug });
          }}
        />
      )}

      {selectedMarker && selectedMarker.type === 'place' && (
        <MapPlaceDetailCard
          marker={{
            id: selectedMarker.id,
            name: selectedMarker.name,
            lat: selectedMarker.lat,
            lng: selectedMarker.lng,
            category: selectedMarker.category,
            type: 'place',
            image: selectedMarker.image,
            rating: selectedMarker.rating,
            reviewCount: selectedMarker.reviewCount,
            description:
              selectedMarker.shortDescription ||
              selectedMarker.description ||
              undefined,
            city: selectedMarker.city,
            state: selectedMarker.state,
            color: selectedMarker.color,
            sublabel: selectedMarker.sublabel,
            needsImage: selectedMarker.needsImage,
            entryFee: selectedMarker.entryFee,
            estimatedDuration: selectedMarker.estimatedDuration,
            isOpen: null,
          }}
          isVendor={false}
          locationUnavailable={!isReliableUserPosition(effectivePosition)}
          inItinerary={isPlaceInItinerary(selectedMarker.id, addedPlaceIds)}
          addingToItinerary={addingPlaceId === selectedMarker.id}
          bottomInset={detailBottomInset}
          onClose={closeSheet}
          onBookRide={handleBookRide}
          onAddToTrip={handleAddToItinerary}
          onNavigate={handleNavigate}
          onAddImage={() => handleAddPhoto(selectedMarker)}
          onReelsPress={() => {
            navigation.navigate('PlaceReels', {
              placeId: selectedMarker.id,
              placeName: selectedMarker.name,
              placeCity: selectedMarker.city,
              placeState: selectedMarker.state,
              placeImage: selectedMarker.image,
            });
          }}
        />
      )}

      <RideOptionsSheet
        visible={
          rideSheetVisible &&
          !!selectedMarker &&
          isValidLatLng(selectedMarker.lat, selectedMarker.lng)
        }
        onClose={() => setRideSheetVisible(false)}
        destLat={selectedMarker && isValidLatLng(selectedMarker.lat, selectedMarker.lng) ? selectedMarker.lat : Number.NaN}
        destLng={selectedMarker && isValidLatLng(selectedMarker.lat, selectedMarker.lng) ? selectedMarker.lng : Number.NaN}
        destName={selectedMarker?.name || 'Selected Place'}
        destAddress={
          selectedMarker
            ? [selectedMarker.city, selectedMarker.state].filter(Boolean).join(', ')
            : undefined
        }
      />

    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },  map: { flex: 1 },  mapLoadingOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    justifyContent: 'center', alignItems: 'center', zIndex: 30,
  },  loadingText: { fontSize: 17, fontFamily: 'Inter-SemiBold' },  loadingSubtext: { fontSize: 14, fontFamily: 'Inter-Regular', marginTop: 6, textAlign: 'center', paddingHorizontal: 40 },  retryBtn: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 28, paddingVertical: 14, borderRadius: 14, marginTop: 20,
    backgroundColor: Pal.colors.light.primary,
    shadowColor: Pal.colors.light.primary, shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 12, elevation: 6,
  },  retryBtnText: { color: '#FFF', fontSize: 15, fontFamily: 'Inter-SemiBold', marginLeft: 8 },
  tabContainer: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    zIndex: 10,
  },  filterSection: {
    marginTop: 10,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    paddingVertical: 0,
  },  eventsToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
  },  segmentWrap: {
    flex: 1,
  },  addEventBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#111111',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#111111',
    shadowColor: '#111111',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 4,
  },  addEventBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },  reviewModeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E5EA',
  },  reviewModeBannerText: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'Inter-SemiBold',
    color: '#000000',
  },  eventsNoticeAction: {
    fontSize: 13,
    fontFamily: 'Inter-SemiBold',
    color: '#111111',
    textDecorationLine: 'underline',
  },  navigatingContainer: {
    position: 'absolute', top: 0, left: 0, right: 0,
    alignItems: 'center', zIndex: 50,
  },  endNavBtn: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#C94A4A',
    paddingHorizontal: 16, paddingVertical: 10, borderRadius: 24, gap: 6,
    shadowColor: '#C94A4A', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },  endNavText: { color: '#FFF', fontSize: 14, fontFamily: 'Inter-Bold' },  routeSummary: {
    marginTop: 8,
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minWidth: 190,
    borderLeftWidth: 3,
    borderLeftColor: INTERNAL_ROUTE_COLOR,
    shadowColor: '#0B1B2B',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 9,
    elevation: 6,
  },  routeSummaryLabel: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 3,
  },  routeSummaryStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },  routeSummaryText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '600',
  },  routeSummaryDivider: {
    color: '#9C8674',
    fontSize: 13,
    fontWeight: '600',
  },  luxurySuggestionsContainer: {
    marginTop: 8,
    backgroundColor: '#FCFAF7',
    borderRadius: 20,
    padding: 12,
    borderWidth: 1,
    borderColor: '#F2EDE6',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 10,
  },  resultsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 4,
  },  resultsHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flex: 1,
  },  resultsHeaderCityText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6B6B6B',
  },  resultsHeaderCountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#8A5217',
  },  luxurySearchCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#F3EEE7',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },  cardImageWrapper: {
    position: 'relative',
    width: 88,
    height: 88,
  },  cardImg: {
    width: 88,
    height: 88,
    borderRadius: 16,
  },  cardImgPlaceholder: {
    width: 88,
    height: 88,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },  categoryPinBadge: {
    position: 'absolute',
    right: -10,
    top: 26,
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },  cardContent: {
    flex: 1,
    marginLeft: 18,
    justifyContent: 'center',
  },  cardTitle: {
    fontSize: 16,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
    fontWeight: '700',
    color: '#1F1A17',
    lineHeight: 20,
  },  cardCategoryText: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
    marginBottom: 3,
  },  cardLocationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },  cardLocationText: {
    fontSize: 12,
    color: '#6B6B6B',
    flex: 1,
    marginLeft: 3,
  },  cardDistText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1F1A17',
    marginLeft: 4,
  },  cardPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },  cardPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF6F0',
    borderWidth: 1,
    borderColor: '#EFE8DD',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    gap: 3,
  },  cardPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6B6B6B',
  },  addMissingPlaceBanner: {
    backgroundColor: '#FFFBF5',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#F2E9DE',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 6,
  },  addMissingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: 8,
  },  addMissingPlusDisc: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F5EBE0',
    alignItems: 'center',
    justifyContent: 'center',
  },  addMissingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#000000',
  },  addMissingSub: {
    fontSize: 11,
    color: '#7C6C60',
    marginTop: 1,
  },  addMissingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#6B6B6B',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
  },  addMissingBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B6B6B',
  },});
