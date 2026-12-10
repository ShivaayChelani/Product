import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Icon from 'react-native-vector-icons/Ionicons';
import { PalPointsIcon } from '../PalPointsIcon';
import { attemptDailyOpenReward } from '../../services/dailyOpenReward';
import { useUserContext } from '../../context/UserContext';

const STORAGE_KEY_LAST_CLAIM = '@palsafar_daily_streak_last_claim';
const STORAGE_KEY_STREAK_COUNT = '@palsafar_daily_streak_count';

type Props = {
  onRewardClaimed?: (pointsAwarded: number) => void;
  onPointsClaimed?: (newTotal: number) => void;
};

export function DailyStreakCard({ onRewardClaimed, onPointsClaimed }: Props) {
  const { user, setUser, isGuest } = useUserContext();
  const [claimedToday, setClaimedToday] = useState(false);
  const [streakDays, setStreakDays] = useState(1);
  const [claiming, setClaiming] = useState(false);

  const todayDateStr = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    AsyncStorage.multiGet([STORAGE_KEY_LAST_CLAIM, STORAGE_KEY_STREAK_COUNT]).then(
      ([[_, lastClaim], [__, streak]]) => {
        if (lastClaim === todayDateStr) {
          setClaimedToday(true);
        } else {
          setClaimedToday(false);
        }
        if (streak) {
          const count = parseInt(streak, 10);
          if (!Number.isNaN(count) && count > 0) setStreakDays(count);
        }
      },
    );
  }, [todayDateStr]);

  const handleClaim = useCallback(async () => {
    if (claimedToday || claiming) return;
    setClaiming(true);
    try {
      const res = await attemptDailyOpenReward(setUser);
      const pointsAwarded = res?.points || 15;
      const nextStreak = streakDays + (claimedToday ? 0 : 1);
      setStreakDays(nextStreak);
      setClaimedToday(true);
      await AsyncStorage.multiSet([
        [STORAGE_KEY_LAST_CLAIM, todayDateStr],
        [STORAGE_KEY_STREAK_COUNT, nextStreak.toString()],
      ]);
      const currentPts = Number(user.totalPoints || 0);
      onPointsClaimed?.(currentPts + pointsAwarded);
      onRewardClaimed?.(pointsAwarded);
    } catch {
      // Offline fallback: reward locally
      setClaimedToday(true);
      await AsyncStorage.setItem(STORAGE_KEY_LAST_CLAIM, todayDateStr);
    } finally {
      setClaiming(false);
    }
  }, [claimedToday, claiming, streakDays, todayDateStr, user.totalPoints, setUser, onPointsClaimed, onRewardClaimed]);

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.leftCol}>
          <View style={styles.streakBadge}>
            <Text style={styles.flameIcon}>🔥</Text>
            <Text style={styles.streakText}>{streakDays} Day Streak</Text>
          </View>
          <Text style={styles.title}>
            {claimedToday ? 'Daily Bonus Claimed!' : 'Daily Travel Check-in'}
          </Text>
          <Text style={styles.sub}>
            {claimedToday
              ? 'Come back tomorrow to keep your streak going!'
              : 'Claim +15 PalPoints every day you open PalSafar'}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.claimBtn, claimedToday && styles.claimBtnDone]}
          onPress={handleClaim}
          disabled={claimedToday || claiming}
          activeOpacity={0.85}
        >
          {claiming ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : claimedToday ? (
            <View style={styles.claimedRow}>
              <Icon name="checkmark-circle" size={16} color="#FFFFFF" />
              <Text style={styles.claimedText}>Claimed</Text>
            </View>
          ) : (
            <View style={styles.claimInner}>
              <PalPointsIcon size={14} />
              <Text style={styles.claimBtnText}>+15 Pts</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 20,
    marginTop: 16,
  },
  card: {
    backgroundColor: '#1A1816',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.25)',
  },
  leftCol: {
    flex: 1,
    marginRight: 12,
  },
  streakBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 120, 0, 0.18)',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    marginBottom: 6,
  },
  flameIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  streakText: {
    color: '#FFA834',
    fontSize: 11,
    fontWeight: '700',
    fontFamily: 'Inter-Bold',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    fontFamily: 'Inter-Bold',
    marginBottom: 2,
  },
  sub: {
    color: '#A09D98',
    fontSize: 11,
    fontFamily: 'Inter-Regular',
    lineHeight: 15,
  },
  claimBtn: {
    backgroundColor: '#E5A93C',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 88,
  },
  claimBtnDone: {
    backgroundColor: '#2E2B27',
  },
  claimInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  claimBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
    fontFamily: 'Inter-Bold',
  },
  claimedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  claimedText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter-SemiBold',
  },
});
