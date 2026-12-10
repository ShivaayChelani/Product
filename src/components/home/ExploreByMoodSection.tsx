import React, { memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';

export type MoodItem = {
  id: string;
  title: string;
  subtitle: string;
  emoji: string;
  category: string;
  bg: string;
};

const MOODS: MoodItem[] = [
  {
    id: 'nature',
    title: 'Waterfalls & Hikes',
    subtitle: 'Lush greenery & mist',
    emoji: '🏞️',
    category: 'nature',
    bg: '#EAF4EE',
  },
  {
    id: 'spiritual',
    title: 'Sacred Temples',
    subtitle: 'Peaceful ghats & aarti',
    emoji: '🪔',
    category: 'temples',
    bg: '#FCF5E8',
  },
  {
    id: 'food',
    title: 'Street Food Walks',
    subtitle: 'Iconic local flavours',
    emoji: '🍛',
    category: 'food',
    bg: '#FDF0EC',
  },
  {
    id: 'heritage',
    title: 'Palaces & Forts',
    subtitle: 'Royal history & stone',
    emoji: '🏰',
    category: 'heritage',
    bg: '#F4EFEA',
  },
  {
    id: 'cafes',
    title: 'Cosy Cafes',
    subtitle: 'Coffee & mountain views',
    emoji: '☕',
    category: 'cafes',
    bg: '#F6F1EE',
  },
  {
    id: 'viewpoints',
    title: 'Sunset Viewpoints',
    subtitle: 'Golden hour panoramas',
    emoji: '🌅',
    category: 'nature',
    bg: '#FFF3E8',
  },
];

type Props = {
  onSelectMood: (title: string, category: string) => void;
};

export const ExploreByMoodSection = memo(function ExploreByMoodSection({
  onSelectMood,
}: Props) {
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Explore by Vibe ✨</Text>
        <Text style={styles.subtitle}>Curated travel themes for every mood</Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        {MOODS.map((mood) => (
          <TouchableOpacity
            key={mood.id}
            style={[styles.card, { backgroundColor: mood.bg }]}
            onPress={() => onSelectMood(mood.title, mood.category)}
            activeOpacity={0.85}
          >
            <Text style={styles.emoji}>{mood.emoji}</Text>
            <Text style={styles.cardTitle}>{mood.title}</Text>
            <Text style={styles.cardSub}>{mood.subtitle}</Text>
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
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
    color: '#000000',
    marginBottom: 2,
  },
  subtitle: {
    fontSize: 12,
    color: '#6B6B6B',
    fontFamily: 'Inter-Regular',
  },
  scroll: {
    paddingLeft: 20,
    paddingRight: 10,
    gap: 12,
  },
  card: {
    width: 150,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.05)',
  },
  emoji: {
    fontSize: 26,
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
    fontFamily: 'Inter-Bold',
    color: '#1A1816',
    marginBottom: 4,
  },
  cardSub: {
    fontSize: 11,
    fontFamily: 'Inter-Regular',
    color: '#757069',
    lineHeight: 15,
  },
});
