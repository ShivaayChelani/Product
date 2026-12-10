import React, { memo } from 'react';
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

export type DestinationCardData = {
  id: string;
  name: string;
  state: string;
  tag: string;
  image: string;
  placeCount: string;
  days: number;
};

export const TRENDING_DESTINATIONS: DestinationCardData[] = [
  {
    id: 'vrindavan',
    name: 'Vrindavan',
    state: 'Uttar Pradesh',
    tag: 'Spiritual • Temples',
    image: 'https://images.unsplash.com/photo-1595815771614-ade9d652a65d?w=600&q=80',
    placeCount: '34+ places',
    days: 3,
  },
  {
    id: 'goa',
    name: 'Goa',
    state: 'Goa',
    tag: 'Beaches • Cafes',
    image: 'https://images.unsplash.com/photo-1512343879784-a960bf128e56?w=600&q=80',
    placeCount: '50+ places',
    days: 4,
  },
  {
    id: 'jaipur',
    name: 'Jaipur',
    state: 'Rajasthan',
    tag: 'Palaces • Forts',
    image: 'https://images.unsplash.com/photo-1477587458883-47145ed94245?w=600&q=80',
    placeCount: '40+ places',
    days: 3,
  },
  {
    id: 'manali',
    name: 'Manali',
    state: 'Himachal Pradesh',
    tag: 'Snow • Adventure',
    image: 'https://images.unsplash.com/photo-1626621341517-bbf3d9990a23?w=600&q=80',
    placeCount: '35+ places',
    days: 4,
  },
  {
    id: 'varanasi',
    name: 'Varanasi',
    state: 'Uttar Pradesh',
    tag: 'Ancient Ghats • Aarti',
    image: 'https://images.unsplash.com/photo-1561361513-2d000a50f0dc?w=600&q=80',
    placeCount: '30+ places',
    days: 3,
  },
  {
    id: 'kashmir',
    name: 'Kashmir',
    state: 'Jammu & Kashmir',
    tag: 'Valleys • Lakes',
    image: 'https://images.unsplash.com/photo-1595815771614-aa25a8174d35?w=600&q=80',
    placeCount: '30+ places',
    days: 5,
  },
  {
    id: 'udaipur',
    name: 'Udaipur',
    state: 'Rajasthan',
    tag: 'Lakes • Romance',
    image: 'https://images.unsplash.com/photo-1563492065599-3520f775eeed?w=600&q=80',
    placeCount: '25+ places',
    days: 3,
  },
];

type Props = {
  onSelectDestination: (destination: string, days: number) => void;
  onExploreAll?: () => void;
};

export const TrendingDestinationsSection = memo(function TrendingDestinationsSection({
  onSelectDestination,
  onExploreAll,
}: Props) {
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Icon name="flame" size={18} color="#FF6A00" />
          <Text style={styles.title}>Trending Destinations</Text>
        </View>
        {onExploreAll ? (
          <TouchableOpacity onPress={onExploreAll}>
            <Text style={styles.viewAll}>View all →</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {TRENDING_DESTINATIONS.map((dest) => (
          <TouchableOpacity
            key={dest.id}
            style={styles.card}
            onPress={() => onSelectDestination(dest.name, dest.days)}
            activeOpacity={0.9}
          >
            <Image source={{ uri: dest.image }} style={styles.image} resizeMode="cover" />
            <LinearGradient
              colors={['transparent', 'rgba(0,0,0,0.4)', 'rgba(0,0,0,0.9)']}
              style={styles.gradient}
            />

            <View style={styles.topBadge}>
              <Text style={styles.countText}>{dest.placeCount}</Text>
            </View>

            <View style={styles.cardBottom}>
              <Text style={styles.name}>{dest.name}</Text>
              <Text style={styles.tag}>{dest.tag}</Text>

              <View style={styles.actionRow}>
                <View style={styles.planBtn}>
                  <Icon name="sparkles" size={11} color="#000000" />
                  <Text style={styles.planBtnText}>Plan Trip</Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>
        ))}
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
    width: 170,
    height: 240,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#EAE6E1',
    position: 'relative',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 4,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  gradient: {
    ...StyleSheet.absoluteFillObject,
  },
  topBadge: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  countText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
    fontFamily: 'Inter-Bold',
  },
  cardBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 12,
  },
  name: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
    marginBottom: 2,
  },
  tag: {
    color: '#D4CFC9',
    fontSize: 11,
    fontFamily: 'Inter-Medium',
    marginBottom: 8,
  },
  actionRow: {
    flexDirection: 'row',
  },
  planBtn: {
    backgroundColor: '#E5A93C',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  planBtnText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
  },
});
