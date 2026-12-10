import React, { useState, useEffect, useMemo, useCallback } from 'react';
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
}) => {
  // Collect all potential image candidate URLs in order
  const resolvedCandidates = useMemo(() => {
    const list: string[] = [];
    if (sourceUri) {
      const norm = normalizeImageUrl(sourceUri);
      if (norm) list.push(norm);
    }
    if (candidateUris && candidateUris.length > 0) {
      for (const cand of candidateUris) {
        if (!cand) continue;
        const norm = normalizeImageUrl(cand);
        if (norm && !list.includes(norm)) {
          list.push(norm);
        }
      }
    }
    return list;
  }, [sourceUri, candidateUris]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(resolvedCandidates.length > 0);
  const [hasExhaustedCandidates, setHasExhaustedCandidates] = useState(
    resolvedCandidates.length === 0,
  );

  // Reset state if candidates change
  useEffect(() => {
    setCandidateIndex(0);
    setIsLoading(resolvedCandidates.length > 0);
    setHasExhaustedCandidates(resolvedCandidates.length === 0);
  }, [resolvedCandidates]);

  const handleLoadSuccess = useCallback(() => {
    setIsLoading(false);
    onLoad?.();
  }, [onLoad]);

  const handleLoadError = useCallback(() => {
    const failedUrl = resolvedCandidates[candidateIndex];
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

  const currentRemoteUri =
    !hasExhaustedCandidates && resolvedCandidates.length > 0
      ? resolvedCandidates[candidateIndex]
      : null;

  const fallback = useMemo(() => {
    if (fallbackAsset) return fallbackAsset;
    return getCategoryFallbackAsset(category);
  }, [fallbackAsset, category]);

  return (
    <View style={[styles.container, containerStyle]}>
      {currentRemoteUri ? (
        <Image
          source={{
            ...sizedImageSource(currentRemoteUri, width, height),
            headers: APP_IMAGE_HEADERS,
          }}
          style={[styles.image, style]}
          resizeMode={resizeMode}
          onLoad={handleLoadSuccess}
          onError={handleLoadError}
        />
      ) : entityType === 'place' && !fallbackAsset && showAddPhotoFallback !== false ? (
        <View style={[styles.addPhotoWrap, style]}>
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
        <View style={styles.loadingOverlay}>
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
