import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Icon from 'react-native-vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import { TH, SANS_BOLD, SANS_SEMI } from './theme';
import { useAiPlannerStore } from '../aiTripPlanner/store';

const STORAGE_QUIZ_PREFIX = '@palsafar_daily_quiz_';

interface QuizRiddle {
  id: string;
  riddle: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  destination: string;
}

const DAILY_RIDDLES: QuizRiddle[] = [
  {
    id: 'riddle-1',
    riddle: 'I stand on the sacred Narmada river where massive white marble rocks roar under moonlight, creating a mist like smoke. Which famous waterfall am I?',
    options: ['Dhuandhar Falls', 'Jog Falls', 'Hogenakkal Falls', 'Athirappilly Falls'],
    correctAnswer: 'Dhuandhar Falls',
    explanation: 'Dhuandhar Falls in Bhedaghat (Jabalpur) creates a stunning smoky mist as holy Narmada cascades through marble canyons.',
    destination: 'Jabalpur',
  },
  {
    id: 'riddle-2',
    riddle: 'I am the sacred town where Lord Krishna spent his childhood, home to over 5,000 ancient temples, Banke Bihari, and Prem Mandir. Which holy land am I?',
    options: ['Vrindavan', 'Ayodhya', 'Varanasi', 'Tirupati'],
    correctAnswer: 'Vrindavan',
    explanation: 'Vrindavan is revered worldwide as the divine playground of Radha & Krishna, famous for Banke Bihari and Nidhivan.',
    destination: 'Vrindavan',
  },
  {
    id: 'riddle-3',
    riddle: 'Known as the Pink City, I feature a royal facade of 953 honeycomb windows designed for royal ladies to observe street life. What am I?',
    options: ['Hawa Mahal', 'City Palace', 'Amber Fort', 'Jal Mahal'],
    correctAnswer: 'Hawa Mahal',
    explanation: 'Hawa Mahal in Jaipur was built in 1799 by Maharaja Sawai Pratap Singh with 953 ornate jharokhas.',
    destination: 'Jaipur',
  },
  {
    id: 'riddle-4',
    riddle: 'I float magically amidst Lake Pichola in the City of Lakes, reflecting pure white marble in royal Rajput elegance. What am I?',
    options: ['Taj Lake Palace Udaipur', 'Jag Mandir', 'Umaid Bhawan', 'Rambagh Palace'],
    correctAnswer: 'Taj Lake Palace Udaipur',
    explanation: 'Taj Lake Palace in Udaipur was built in 1746 by Maharana Jagat Singh II on a natural four-acre island foundation.',
    destination: 'Udaipur',
  },
  {
    id: 'riddle-5',
    riddle: 'I am carved out of a single gigantic basalt rock cliff, creating the world’s largest monolithic temple dedicated to Lord Shiva. Who am I?',
    options: ['Kailash Temple Ellora', 'Sun Temple Konark', 'Meenakshi Temple', 'Brihadeeswarar Temple'],
    correctAnswer: 'Kailash Temple Ellora',
    explanation: 'The Kailash Temple in Ellora Caves (Cave 16) was carved top-down from a single monolithic rock face in the 8th century.',
    destination: 'Aurangabad',
  },
  {
    id: 'riddle-6',
    riddle: 'Where the Arabian Sea, the Indian Ocean, and the Bay of Bengal unite at the southern tip of the Indian subcontinent. What am I?',
    options: ['Kanyakumari', 'Rameshwaram', 'Dhanushkodi', 'Varkala'],
    correctAnswer: 'Kanyakumari',
    explanation: 'Kanyakumari is the southernmost tip of mainland India, where three great water bodies meet at Triveni Sangam.',
    destination: 'Kanyakumari',
  },
  {
    id: 'riddle-7',
    riddle: 'I am the spiritual capital of India on the banks of Mother Ganga, where evening Maha Aarti echoes with bells and conch shells. Which eternal city am I?',
    options: ['Varanasi', 'Haridwar', 'Rishikesh', 'Prayagraj'],
    correctAnswer: 'Varanasi',
    explanation: 'Varanasi (Kashi) is one of the oldest continuously inhabited cities in human history, famous for Dashashwamedh Ghat aarti.',
    destination: 'Varanasi',
  },
];

const FEATURED_CITIES = [
  {
    id: 'jabalpur',
    city: 'Jabalpur',
    title: 'Marble Rocks & Chausath Yogini Hunt',
    clues: '6 Riddles',
    points: '+120 pts',
    tag: 'Active Hunt',
  },
  {
    id: 'vrindavan',
    city: 'Vrindavan',
    title: 'Banke Bihari & Sacred Groves Trail',
    clues: '8 Riddles',
    points: '+160 pts',
    tag: 'Active Hunt',
  },
  {
    id: 'bhopal',
    city: 'Bhopal',
    title: 'Bhojpur Temple & Lakes Expedition',
    clues: '5 Riddles',
    points: '+100 pts',
    tag: 'Active Hunt',
  },
];

interface Props {
  city?: string | null;
  onRewardAwarded?: (points: number) => void;
}

export function DailyTravelQuizSection({ city, onRewardAwarded }: Props) {
  const navigation = useNavigation<any>();
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [answeredToday, setAnsweredToday] = useState(false);
  const [wasCorrect, setWasCorrect] = useState(false);

  // Compute daily riddle based on day index
  const dayIndex = Math.floor(Date.now() / 86400000) % DAILY_RIDDLES.length;
  const currentRiddle = DAILY_RIDDLES[dayIndex];
  const todayKey = `${STORAGE_QUIZ_PREFIX}${new Date().toISOString().slice(0, 10)}`;

  useEffect(() => {
    AsyncStorage.getItem(todayKey).then(stored => {
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          setAnsweredToday(true);
          setSelectedOption(parsed.selected);
          setWasCorrect(parsed.correct);
        } catch {
          // ignore
        }
      }
    });
  }, [todayKey]);

  const handleSelectOption = async (option: string) => {
    if (answeredToday || selectedOption) return;

    setSelectedOption(option);
    const correct = option === currentRiddle.correctAnswer;
    setWasCorrect(correct);
    setAnsweredToday(true);

    try {
      await AsyncStorage.setItem(
        todayKey,
        JSON.stringify({
          selected: option,
          correct,
          time: Date.now(),
        }),
      );
    } catch {
      // ignore
    }

    if (correct) {
      onRewardAwarded?.(20);
    }
  };

  const handlePlanTripToHunt = (huntCity: string) => {
    useAiPlannerStore.getState().setDestination(huntCity);
    useAiPlannerStore.getState().hydrate({ days: 2 });
    navigation.navigate('AITripPlanner');
  };

  return (
    <View style={styles.container}>
      {/* Quiz Card */}
      <View style={styles.quizCard}>
        <View style={styles.quizBadgeRow}>
          <View style={styles.quizBadge}>
            <Icon name="sparkles" size={13} color={TH.gold} style={{ marginRight: 4 }} />
            <Text style={styles.quizBadgeText}>DAILY TRAVEL RIDDLE</Text>
          </View>
          <View style={styles.pointsPill}>
            <Text style={styles.pointsPillText}>+20 PalPoints</Text>
          </View>
        </View>

        <Text style={styles.quizQuestion}>{currentRiddle.riddle}</Text>

        {/* Options */}
        <View style={styles.optionsWrap}>
          {currentRiddle.options.map(option => {
            const isSelected = selectedOption === option;
            const isCorrectOption = option === currentRiddle.correctAnswer;

            let optionStyle: any = styles.optionItem;
            let iconName = 'ellipse-outline';
            let iconColor = '#8A8A8E';

            if (answeredToday) {
              if (isCorrectOption) {
                optionStyle = [styles.optionItem, styles.optionCorrect];
                iconName = 'checkmark-circle';
                iconColor = '#15803D';
              } else if (isSelected) {
                optionStyle = [styles.optionItem, styles.optionWrong];
                iconName = 'close-circle';
                iconColor = '#DC2626';
              }
            } else if (isSelected) {
              optionStyle = [styles.optionItem, styles.optionSelected];
            }

            return (
              <TouchableOpacity
                key={option}
                style={optionStyle}
                onPress={() => handleSelectOption(option)}
                disabled={answeredToday}
                activeOpacity={0.8}
              >
                <Icon name={iconName} size={18} color={iconColor} style={{ marginRight: 10 }} />
                <Text
                  style={[
                    styles.optionText,
                    answeredToday && isCorrectOption && styles.optionTextCorrect,
                    answeredToday && isSelected && !isCorrectOption && styles.optionTextWrong,
                  ]}
                >
                  {option}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Answer Feedback */}
        {answeredToday && (
          <View style={[styles.feedbackBox, wasCorrect ? styles.feedbackBoxCorrect : styles.feedbackBoxWrong]}>
            <Icon
              name={wasCorrect ? 'trophy' : 'information-circle'}
              size={20}
              color={wasCorrect ? '#15803D' : '#854D0E'}
              style={{ marginRight: 8, marginTop: 2 }}
            />
            <View style={{ flex: 1 }}>
              <Text style={[styles.feedbackTitle, wasCorrect ? styles.feedbackTitleCorrect : styles.feedbackTitleWrong]}>
                {wasCorrect ? 'Spot On! +20 PalPoints Earned 🎉' : 'Nice try! Keep exploring!'}
              </Text>
              <Text style={styles.feedbackDesc}>{currentRiddle.explanation}</Text>
            </View>
          </View>
        )}
      </View>

      {/* Featured Hunt Cities */}
      <View style={styles.featuredSection}>
        <View style={styles.featuredHeader}>
          <Icon name="compass-outline" size={18} color={TH.brown} />
          <Text style={styles.featuredSectionTitle}>Featured Treasure Hunt Cities</Text>
        </View>
        <Text style={styles.featuredSectionSub}>
          Planning a trip? Solve on-site riddles when you visit these cities to unlock massive rewards!
        </Text>

        {FEATURED_CITIES.map(item => (
          <View key={item.id} style={styles.cityCard}>
            <View style={styles.cityInfo}>
              <View style={styles.cityTitleRow}>
                <Text style={styles.cityName}>{item.city}</Text>
                <View style={styles.huntTag}>
                  <Text style={styles.huntTagText}>{item.tag}</Text>
                </View>
              </View>
              <Text style={styles.cityHuntTitle}>{item.title}</Text>
              <View style={styles.cityStatsRow}>
                <Text style={styles.cityStat}>{item.clues}</Text>
                <Text style={styles.cityStatDot}>•</Text>
                <Text style={styles.cityStatHighlight}>{item.points}</Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.planBtn}
              onPress={() => handlePlanTripToHunt(item.city)}
              activeOpacity={0.85}
            >
              <Text style={styles.planBtnText}>Plan Trip</Text>
              <Icon name="arrow-forward" size={14} color="#FFFFFF" style={{ marginLeft: 4 }} />
            </TouchableOpacity>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 16,
    marginBottom: 24,
  },
  quizCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#EFEFEA',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 3,
  },
  quizBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  quizBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5ED',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  quizBadgeText: {
    fontFamily: SANS_BOLD,
    fontSize: 10,
    color: '#8A5D16',
    letterSpacing: 0.5,
  },
  pointsPill: {
    backgroundColor: '#111111',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  pointsPillText: {
    fontFamily: SANS_BOLD,
    fontSize: 11,
    color: '#FFFFFF',
  },
  quizQuestion: {
    fontFamily: SANS_SEMI,
    fontSize: 15,
    color: '#1C1C1E',
    lineHeight: 22,
    marginBottom: 16,
  },
  optionsWrap: {
    gap: 10,
  },
  optionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F9F9F8',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#E8E8E4',
  },
  optionSelected: {
    borderColor: '#111111',
    backgroundColor: '#F3F3EF',
  },
  optionCorrect: {
    borderColor: '#2F6F4E',
    backgroundColor: '#F2F7F3',
  },
  optionWrong: {
    borderColor: '#C94A4A',
    backgroundColor: '#FBEAEA',
  },
  optionText: {
    fontFamily: SANS_SEMI,
    fontSize: 14,
    color: '#2C2C2E',
    flex: 1,
  },
  optionTextCorrect: {
    color: '#23533A',
    fontFamily: SANS_BOLD,
  },
  optionTextWrong: {
    color: '#C94A4A',
  },
  feedbackBox: {
    marginTop: 16,
    flexDirection: 'row',
    borderRadius: 12,
    padding: 12,
  },
  feedbackBoxCorrect: {
    backgroundColor: '#F2F7F3',
    borderWidth: 1,
    borderColor: '#C6DFCE',
  },
  feedbackBoxWrong: {
    backgroundColor: '#F8F0E1',
    borderWidth: 1,
    borderColor: '#E6D3B0',
  },
  feedbackTitle: {
    fontSize: 13,
    marginBottom: 4,
  },
  feedbackTitleCorrect: {
    fontFamily: SANS_BOLD,
    color: '#23533A',
  },
  feedbackTitleWrong: {
    fontFamily: SANS_BOLD,
    color: '#8A5D16',
  },
  feedbackDesc: {
    fontFamily: SANS_SEMI,
    fontSize: 12,
    color: '#4B5563',
    lineHeight: 17,
  },
  featuredSection: {
    marginTop: 24,
  },
  featuredHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  featuredSectionTitle: {
    fontFamily: SANS_BOLD,
    fontSize: 16,
    color: '#1C1C1E',
  },
  featuredSectionSub: {
    fontFamily: SANS_SEMI,
    fontSize: 12,
    color: '#6B6B6B',
    lineHeight: 17,
    marginBottom: 14,
  },
  cityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#EFEFEA',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cityInfo: {
    flex: 1,
    marginRight: 12,
  },
  cityTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  cityName: {
    fontFamily: SANS_BOLD,
    fontSize: 15,
    color: '#111111',
  },
  huntTag: {
    backgroundColor: '#F8F0E1',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  huntTagText: {
    fontFamily: SANS_BOLD,
    fontSize: 10,
    color: '#B57C1E',
  },
  cityHuntTitle: {
    fontFamily: SANS_SEMI,
    fontSize: 12,
    color: '#6B6B6B',
    marginBottom: 4,
  },
  cityStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cityStat: {
    fontFamily: SANS_SEMI,
    fontSize: 11,
    color: '#8A8A8E',
  },
  cityStatDot: {
    fontSize: 10,
    color: '#8A8A8E',
  },
  cityStatHighlight: {
    fontFamily: SANS_BOLD,
    fontSize: 11,
    color: '#B45309',
  },
  planBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111111',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  planBtnText: {
    fontFamily: SANS_BOLD,
    fontSize: 12,
    color: '#FFFFFF',
  },
});
