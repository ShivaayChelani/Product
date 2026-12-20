import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  type ImageResizeMode,
  type ImageSourcePropType,
  type StyleProp,
  type ImageStyle,
  type ViewStyle,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import {
  normalizeImageUrl,
  sizedImageSource,
  getCategoryFallbackAsset,
  APP_IMAGE_HEADERS,
} from '../../utils/imageUrl';

const SESSION_LOADED_IMAGE_URIS = new Set<string>();
const MAX_SESSION_CACHE_ENTRIES = 500;
const LOADING_SAFETY_TIMEOUT_MS = 12000;

function rememberLoadedUri(uri: string) {
  if (SESSION_LOADED_IMAGE_URIS.size >= MAX_SESSION_CACHE_ENTRIES) {
    const first = SESSION_LOADED_IMAGE_URIS.values().next().value;
    if (first !== undefined) {
      SESSION_LOADED_IMAGE_URIS.delete(first);
    }
  }
  SESSION_LOADED_IMAGE_URIS.add(uri);
}

export type ReliableImageProps = {
  sourceUri?: string | null;
  candidateUris?: (string | null | undefined)[];
  category?: string | null;
  fallbackAsset?: ImageSourcePropType;
  entityId?: string;
  entityType?: 'place' | 'event' | 'vendor';
  placeName?: string;
  width?: number;
  height?: number;
  style?: StyleProp<ImageStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  resizeMode?: ImageResizeMode;
  children?: React.ReactNode;
  onLoad?: () => void;
  onError?: () => void;
  onAddPhotoPress?: () => void;
  showAddPhotoFallback?: boolean;
  addPhotoPaddingBottom?: number;
};

export const ReliableImage: React.FC<ReliableImageProps> = ({
  sourceUri,
  candidateUris,
  category,
  fallbackAsset,
  entityId,
  entityType = 'place',
  placeName,
  width,
  height,
  style,
  containerStyle,
  resizeMode = 'cover',
  children,
  onLoad,
  onError,
  onAddPhotoPress,
  showAddPhotoFallback = true,
  addPhotoPaddingBottom = 0,
}) => {
  // Stabilize inputs by primitive value so parent array re-allocations don't re-trigger loading
  const normalizedSource = useMemo(() => normalizeImageUrl(sourceUri), [sourceUri]);
  const candidateInputKey = useMemo(
    () =>
      (candidateUris ?? [])
        .map((c) => normalizeImageUrl(c))
        .filter((v): v is string => Boolean(v))
        .join('\n'),
    [candidateUris],
  );

  const resolvedCandidates = useMemo(() => {
    const list: string[] = [];
    if (normalizedSource) list.push(normalizedSource);
    if (candidateInputKey) {
      for (const norm of candidateInputKey.split('\n')) {
        if (norm && !list.includes(norm)) {
          list.push(norm);
        }
      }
    }
    return list;
  }, [normalizedSource, candidateInputKey]);

  const candidatesKey = resolvedCandidates.join('\n');
  const prevCandidatesKeyRef = useRef<string>(candidatesKey);
  const loadedUriSetRef = useRef<Set<string>>(new Set());
  const attemptFailedUriRef = useRef<string | null>(null);

  const initialFirstUri = resolvedCandidates[0];
  const initialAlreadyLoaded = Boolean(
    initialFirstUri && SESSION_LOADED_IMAGE_URIS.has(initialFirstUri),
  );

  const [candidateIndex, setCandidateIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(
    resolvedCandidates.length > 0 && !initialAlreadyLoaded,
  );
  const [hasExhaustedCandidates, setHasExhaustedCandidates] = useState(
    resolvedCandidates.length === 0,
  );

  // Reset state only when the actual resolved URL list string changes
  useEffect(() => {
    if (prevCandidatesKeyRef.current === candidatesKey) {
      return;
    }
    prevCandidatesKeyRef.current = candidatesKey;
    const firstUri = resolvedCandidates[0];
    const alreadyLoaded = Boolean(
      firstUri &&
        (loadedUriSetRef.current.has(firstUri) || SESSION_LOADED_IMAGE_URIS.has(firstUri)),
    );
    attemptFailedUriRef.current = null;
    setCandidateIndex(0);
    setHasExhaustedCandidates(resolvedCandidates.length === 0);
    setIsLoading(resolvedCandidates.length > 0 && !alreadyLoaded);
  }, [candidatesKey, resolvedCandidates]);

  const currentRemoteUri =
    !hasExhaustedCandidates && resolvedCandidates.length > 0
      ? resolvedCandidates[candidateIndex]
      : null;

  // Safety guard so a stalled socket or missed native callback never leaves a frozen spinner
  useEffect(() => {
    if (!isLoading || !currentRemoteUri) return;
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, LOADING_SAFETY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isLoading, currentRemoteUri]);

  const handleLoadStart = useCallback(() => {
    attemptFailedUriRef.current = null;
  }, []);

  const handleLoadSuccess = useCallback(() => {
    if (currentRemoteUri) {
      loadedUriSetRef.current.add(currentRemoteUri);
      rememberLoadedUri(currentRemoteUri);
    }
    setIsLoading(false);
    onLoad?.();
  }, [currentRemoteUri, onLoad]);

  const handleLoadEnd = useCallback(() => {
    if (currentRemoteUri && attemptFailedUriRef.current !== currentRemoteUri) {
      loadedUriSetRef.current.add(currentRemoteUri);
      rememberLoadedUri(currentRemoteUri);
      setIsLoading(false);
    }
  }, [currentRemoteUri]);

  const handleLoadError = useCallback(() => {
    const failedUrl = resolvedCandidates[candidateIndex];
    attemptFailedUriRef.current = failedUrl ?? null;
    if (failedUrl) {
      loadedUriSetRef.current.delete(failedUrl);
      SESSION_LOADED_IMAGE_URIS.delete(failedUrl);
    }
    if (__DEV__) {
      console.warn(
        `[ReliableImage] Failed loading image for ${entityType} ID: ${entityId || 'unknown'}. URL: ${failedUrl || 'empty'}`,
      );
    }

    if (candidateIndex + 1 < resolvedCandidates.length) {
      // Try next candidate image
      setCandidateIndex((prev) => prev + 1);
      setIsLoading(true);
    } else {
      // All candidates exhausted; show approved category fallback
      setIsLoading(false);
      setHasExhaustedCandidates(true);
      onError?.();
    }
  }, [candidateIndex, resolvedCandidates, entityId, entityType, onError]);

  const imageSource = useMemo(() => {
    if (!currentRemoteUri) return null;
    return {
      ...sizedImageSource(currentRemoteUri, width, height),
      headers: APP_IMAGE_HEADERS,
    };
  }, [currentRemoteUri, width, height]);

  const fallback = useMemo(() => {
    if (fallbackAsset) return fallbackAsset;
    return getCategoryFallbackAsset(category);
  }, [fallbackAsset, category]);

  return (
    <View style={[styles.container, containerStyle]}>
      {imageSource ? (
        <Image
          source={imageSource}
          style={[styles.image, style]}
          resizeMode={resizeMode}
          onLoadStart={handleLoadStart}
          onLoad={handleLoadSuccess}
          onLoadEnd={handleLoadEnd}
          onError={handleLoadError}
        />
      ) : entityType === 'place' && !fallbackAsset && showAddPhotoFallback !== false ? (
        <View
          style={[
            styles.addPhotoWrap,
            style,
            addPhotoPaddingBottom > 0
              ? { paddingBottom: 10 + addPhotoPaddingBottom }
              : undefined,
          ]}
        >
          <Image
            source={require('../../assets/upload_place.png')}
            style={styles.addPhotoAsset}
            resizeMode="contain"
          />
          <Text style={styles.addPhotoPrompt} numberOfLines={1}>
            No photo yet
          </Text>
          {onAddPhotoPress ? (
            <TouchableOpacity
              style={styles.addPhotoBtn}
              onPress={(e) => {
                e?.stopPropagation?.();
                onAddPhotoPress();
              }}
              activeOpacity={0.82}
              accessibilityRole="button"
              accessibilityLabel={`Add photo of ${placeName || 'this place'}`}
            >
              <Icon name="camera-outline" size={13} color="#111111" style={styles.addPhotoBtnIcon} />
              <Text style={styles.addPhotoBtnText}>+ Add Photo</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.addPhotoBtn}>
              <Icon name="camera-outline" size={13} color="#111111" style={styles.addPhotoBtnIcon} />
              <Text style={styles.addPhotoBtnText}>+ Add Photo</Text>
            </View>
          )}
        </View>
      ) : (
        <Image
          source={fallback}
          style={[styles.image, style]}
          resizeMode={resizeMode}
        />
      )}

      {isLoading && (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <ActivityIndicator size="small" color="#FFFFFF" />
        </View>
      )}

      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#0F172A',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  addPhotoWrap: {
    width: '100%',
    height: '100%',
    backgroundColor: '#161922',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  addPhotoAsset: {
    width: 44,
    height: 34,
    marginBottom: 4,
  },
  addPhotoPrompt: {
    color: '#9CA3AF',
    fontSize: 10,
    fontWeight: '600',
    marginBottom: 6,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  addPhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 3,
  },
  addPhotoBtnIcon: {
    marginRight: 4,
  },
  addPhotoBtnText: {
    color: '#111111',
    fontSize: 11,
    fontWeight: '700',
  },
});

export default ReliableImage;
