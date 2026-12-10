import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/Ionicons';

export type QuickIdea = {
  label: string;
  destination: string;
  days: number;
  icon: string;
};

const QUICK_IDEAS: QuickIdea[] = [
  { label: 'Vrindavan • 3 Days', destination: 'Vrindavan', days: 3, icon: 'flower-outline' },
  { label: 'Goa • 4 Days', destination: 'Goa', days: 4, icon: 'umbrella-outline' },
  { label: 'Jaipur • 2 Days', destination: 'Jaipur', days: 2, icon: 'library-outline' },
  { label: 'Manali • 3 Days', destination: 'Manali', days: 3, icon: 'compass-outline' },
  { label: 'Rishikesh • 2 Days', destination: 'Rishikesh', days: 2, icon: 'leaf-outline' },
  { label: 'Varanasi • 3 Days', destination: 'Varanasi', days: 3, icon: 'sparkles-outline' },
];

type Props = {
  onPlanTrip?: (destination?: string, days?: number) => void;
  onSelectPrompt?: (destination: string, days?: number) => void;
  onOpenPlanner?: () => void;
  activeTripTitle?: string;
  activeTripProgress?: number;
  onResumeTrip?: () => void;
};

export function HomeAITripWizardCard({
  onPlanTrip,
  onSelectPrompt,
  onOpenPlanner,
  activeTripTitle,
  activeTripProgress,
  onResumeTrip,
}: Props) {
  const handleIdeaPress = (destination: string, days: number) => {
    if (onSelectPrompt) onSelectPrompt(destination, days);
    else if (onPlanTrip) onPlanTrip(destination, days);
    else if (onOpenPlanner) onOpenPlanner();
  };

  const handleCtaPress = () => {
    if (onOpenPlanner) onOpenPlanner();
    else if (onPlanTrip) onPlanTrip();
  };
  if (activeTripTitle && onResumeTrip) {
    const pct = Math.max(0, Math.min(100, activeTripProgress ?? 0));
    return (
      <View style={styles.container}>
        <LinearGradient
          colors={['#1E1C1A', '#2E2B27']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.card}
        >
          <View style={styles.topRow}>
            <View style={styles.pillBadge}>
              <Icon name="navigate" size={12} color="#FFA834" />
              <Text style={styles.pillText}>ACTIVE ITINERARY</Text>
            </View>
            <Text style={styles.pctText}>{pct}% done</Text>
          </View>
          <Text style={styles.activeTitle} numberOfLines={1}>{activeTripTitle}</Text>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${pct}%` }]} />
          </View>
          <TouchableOpacity style={styles.resumeBtn} onPress={onResumeTrip} activeOpacity={0.85}>
            <Text style={styles.resumeBtnText}>Resume Journey</Text>
            <Icon name="arrow-forward" size={16} color="#000000" />
          </TouchableOpacity>
        </LinearGradient>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={['#141414', '#262420']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.card}
      >
        <View style={styles.headerRow}>
          <View style={styles.aiBadge}>
            <Icon name="sparkles" size={13} color="#FFA834" />
            <Text style={styles.aiBadgeText}>AI TRAVEL COPILOT</Text>
          </View>
          <View style={styles.freeBadge}>
            <Text style={styles.freeBadgeText}>Instant • Free</Text>
          </View>
        </View>

        <Text style={styles.headline}>Where would you like to travel?</Text>
        <Text style={styles.subtitle}>
          Tap any quick itinerary below or craft your custom multi-day journey in 30 seconds.
        </Text>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.ideasScroll}
        >
          {QUICK_IDEAS.map((idea, idx) => (
            <TouchableOpacity
              key={idx}
              style={styles.ideaPill}
              onPress={() => handleIdeaPress(idea.destination, idea.days)}
              activeOpacity={0.8}
            >
              <Icon name={idea.icon} size={13} color="#FFA834" style={{ marginRight: 6 }} />
              <Text style={styles.ideaText}>{idea.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <TouchableOpacity
          style={styles.mainCtaBtn}
          onPress={handleCtaPress}
          activeOpacity={0.85}
        >
          <Text style={styles.mainCtaText}>Plan My Custom Trip ✨</Text>
          <Icon name="arrow-forward" size={18} color="#000000" />
        </TouchableOpacity>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    marginTop: 20,
  },
  card: {
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.2)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 5,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  aiBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 168, 52, 0.15)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 4,
  },
  aiBadgeText: {
    color: '#FFA834',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
    fontFamily: 'Inter-Bold',
  },
  freeBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  freeBadgeText: {
    color: '#D4D0C8',
    fontSize: 10,
    fontFamily: 'Inter-Medium',
  },
  headline: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
    lineHeight: 24,
    marginBottom: 4,
  },
  subtitle: {
    color: '#A09D98',
    fontSize: 12,
    fontFamily: 'Inter-Regular',
    lineHeight: 17,
    marginBottom: 14,
  },
  ideasScroll: {
    gap: 8,
    paddingRight: 10,
    marginBottom: 16,
  },
  ideaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  ideaText: {
    color: '#F0EFEA',
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter-SemiBold',
  },
  mainCtaBtn: {
    backgroundColor: '#E5A93C',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  mainCtaText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pillText: {
    color: '#FFA834',
    fontSize: 10,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
  },
  pctText: {
    color: '#A09D98',
    fontSize: 11,
    fontFamily: 'Inter-Medium',
  },
  activeTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    fontFamily: 'Inter-Bold',
    marginBottom: 10,
  },
  progressTrack: {
    height: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 14,
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#FFA834',
    borderRadius: 3,
  },
  resumeBtn: {
    backgroundColor: '#FFA834',
    borderRadius: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  resumeBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
  },
});
