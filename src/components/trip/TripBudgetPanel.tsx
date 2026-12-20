import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import type { TripPlan } from '../../services/api/trips';
import { useUserContext } from '../../context/UserContext';
import {
  computeTripBudget,
  formatBudgetApprox,
  formatInr,
  getStopEntryFee,
} from '../../utils/tripBudget';
import {
  normalizeTripDays,
} from '../../utils/normalizeTripPlan';

const C = {
  text: '#000000',
  textSub: '#6B6B6B',
  textMuted: '#6B6B6B',
  border: 'rgba(183, 121, 31, 0.18)',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  ink: '#000000',
  green: '#111111',
  greenBg: '#F2F2F2',
};

const H_PAD = 16;

function feeLabel(fee: number | null): string {
  if (fee === null) return '—';
  if (fee <= 0) return 'Free';
  return formatInr(fee);
}

type Props = {
  trip: TripPlan;
};

export default function TripBudgetPanel({ trip }: Props) {
  const { user } = useUserContext();
  const days = normalizeTripDays(trip.tripDays);
  const budget = computeTripBudget({ ...trip, tripDays: days }, { travelerCity: user?.city });
  const hasStops = budget.lineItems.length > 0;

  if (!hasStops) {
    return (
      <View style={styles.empty}>
        <Icon name="wallet-outline" size={40} color={C.textMuted} />
        <Text style={styles.emptyTitle}>No costs yet</Text>
        <Text style={styles.emptySub}>Add places to your journey to see entry fees and transport estimates.</Text>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.totalCard}>
        <Text style={styles.totalLabel}>Estimated trip cost</Text>
        <Text style={styles.totalValue}>{formatBudgetApprox(budget.grandTotal)}</Text>
        <Text style={styles.totalSub}>
          {formatInr(budget.perPersonTotal)}/pp · {budget.travellerCount} traveller{budget.travellerCount !== 1 ? 's' : ''}
          {budget.includesTravel && budget.totalDistanceKm > 0 ? ` · ${budget.totalDistanceKm.toFixed(1)} km` : ''}
        </Text>
      </View>

      <View style={styles.breakdownGrid}>
        <BreakdownChip icon="ticket-outline" label="Entry fees" value={formatInr(budget.entryTotal)} color="#111111" bg="#F7F6F1" />
        <BreakdownChip icon="car-outline" label="Local transport" value={budget.includesTravel ? formatInr(budget.transportTotal) : 'Walk'} color="#111111" bg="rgba(183,121,31,0.12)" />
        <BreakdownChip icon="restaurant-outline" label="Food est." value={formatInr(budget.foodTotal)} color="#111111" bg="#F7F6F1" />
        {budget.includesStay ? (
          <BreakdownChip icon="bed-outline" label={`Stay (${budget.nights}N)`} value={formatInr(budget.stayTotal)} color="#111111" bg="rgba(183,121,31,0.12)" />
        ) : null}
      </View>

      {budget.includesStay ? (
        <View style={styles.stayCard}>
          <View style={styles.dayHead}>
            <Text style={styles.dayTitle}>Accommodation ({budget.nights} Night{budget.nights !== 1 ? 's' : ''})</Text>
            <Text style={styles.dayTotal}>{formatInr(budget.stayTotal)}</Text>
          </View>
          <View style={styles.dayFoot}>
            <Text style={styles.dayFootText}>
              {budget.rooms} room{budget.rooms !== 1 ? 's' : ''} · {budget.tier.toLowerCase()} stay tier
            </Text>
            <Text style={styles.dayFootVal}>
              {formatInr(Math.round(budget.stayTotal / Math.max(budget.nights, 1)))}/night
            </Text>
          </View>
        </View>
      ) : null}

      <Text style={styles.sectionTitle}>Daily on-ground spend</Text>
      {budget.byDay.filter(d => d.items.length > 0).map((day, dayIdx) => (
        <View key={`${day.dayId}-${dayIdx}`} style={styles.dayCard}>
          <View style={styles.dayHead}>
            <Text style={styles.dayTitle}>Day {day.dayNumber}</Text>
            <Text style={styles.dayTotal}>{formatInr(day.dayTotal)}</Text>
          </View>
          {day.items.map((item, itemIdx) => (
            <View key={`${item.stopId}-${itemIdx}`} style={styles.lineRow}>
              <View style={styles.lineLeft}>
                <Text style={styles.lineName} numberOfLines={1}>{item.name}</Text>
                {item.transportKm > 0 ? (
                  <Text style={styles.lineMeta}>
                    + {item.transportKm.toFixed(1)} km leg · {formatInr(item.transportCost)}
                  </Text>
                ) : null}
              </View>
              <Text style={[
                styles.lineFee,
                item.entryFee !== null && item.entryFee <= 0 && styles.lineFeeFree,
              ]}>
                {feeLabel(item.entryFee)}
              </Text>
            </View>
          ))}
          {day.transportTotal > 0 ? (
            <View style={styles.dayFoot}>
              <Text style={styles.dayFootText}>Local rides & cab/auto allowance</Text>
              <Text style={styles.dayFootVal}>{formatInr(day.transportTotal)}</Text>
            </View>
          ) : null}
          <View style={styles.dayFoot}>
            <Text style={styles.dayFootText}>Meals & snacks ({budget.travellerCount} traveller{budget.travellerCount !== 1 ? 's' : ''})</Text>
            <Text style={styles.dayFootVal}>{formatInr(day.foodEstimate)}</Text>
          </View>
        </View>
      ))}

      <Text style={styles.note}>
        {`Includes ${budget.scopeLabel.toLowerCase()} calibrated to your ${budget.tier.toLowerCase()} budget tier. Intercity flights/trains and personal shopping are not included.`}
      </Text>
    </View>
  );
}

function BreakdownChip({
  icon,
  label,
  value,
  color,
  bg,
}: {
  icon: string;
  label: string;
  value: string;
  color: string;
  bg: string;
}) {
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      <Icon name={icon as any} size={14} color={color} />
      <Text style={[styles.chipLabel, { color }]}>{label}</Text>
      <Text style={[styles.chipValue, { color: C.text }]}>{value}</Text>
    </View>
  );
}

export { getStopEntryFee, feeLabel };

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: H_PAD, paddingTop: 12, paddingBottom: 24, gap: 14 },
  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 32, gap: 8 },
  emptyTitle: { fontSize: 16, fontFamily: 'Inter-Bold', color: C.text },
  emptySub: { fontSize: 12, fontFamily: 'Inter-Medium', color: C.textSub, textAlign: 'center', lineHeight: 18 },

  totalCard: {
    backgroundColor: C.ink,
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
  },
  totalLabel: { fontSize: 12, fontFamily: 'Inter-Medium', color: 'rgba(247,246,241,0.75)' },
  totalValue: { fontSize: 28, fontFamily: 'Inter-Black', color: '#FFFFFF', marginTop: 4 },
  totalSub: { fontSize: 11, fontFamily: 'Inter-Medium', color: 'rgba(247,246,241,0.65)', marginTop: 6 },

  breakdownGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { width: '48%', flexGrow: 1, borderRadius: 12, padding: 10, alignItems: 'center', gap: 4 },
  chipLabel: { fontSize: 9, fontFamily: 'Inter-Bold', textTransform: 'uppercase', letterSpacing: 0.3 },
  chipValue: { fontSize: 12, fontFamily: 'Inter-Bold' },
  stayCard: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },

  sectionTitle: { fontSize: 14, fontFamily: 'Inter-Bold', color: C.text, marginTop: 4 },
  dayCard: {
    backgroundColor: C.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  dayHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: C.card,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  dayTitle: { fontSize: 13, fontFamily: 'Inter-Bold', color: C.text },
  dayTotal: { fontSize: 13, fontFamily: 'Inter-Bold', color: C.ink },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
    gap: 10,
  },
  lineLeft: { flex: 1, minWidth: 0 },
  lineName: { fontSize: 13, fontFamily: 'Inter-SemiBold', color: C.text },
  lineMeta: { fontSize: 10, fontFamily: 'Inter-Medium', color: C.textMuted, marginTop: 2 },
  lineFee: { fontSize: 13, fontFamily: 'Inter-Bold', color: C.ink },
  lineFeeFree: { color: C.green },
  dayFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FAFAF8',
  },
  dayFootText: { fontSize: 11, fontFamily: 'Inter-Medium', color: C.textSub },
  dayFootVal: { fontSize: 11, fontFamily: 'Inter-Bold', color: C.textSub },
  note: { fontSize: 10, fontFamily: 'Inter-Medium', color: C.textMuted, lineHeight: 15, marginTop: 4 },
});
