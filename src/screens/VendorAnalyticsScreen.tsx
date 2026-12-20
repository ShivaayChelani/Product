import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  ActivityIndicator,
  Alert,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { Ionicons } from '../utils/Icons';
import { Svg, Path, Circle } from 'react-native-svg';
import { PalPointsIcon } from '../components/PalPointsIcon';
import { redemptionsApi, ServerRedemption, vendorsApi } from '../services/api';
import { VendorUI } from '../design/vendorLayout';
import { useDataContext } from '../context/DataContext';
import { useFocusEffect, useNavigation } from '@react-navigation/native';

const C = {
  bg: '#F7F6F1',
  white: '#FFFFFF',
  soft: '#FFFFFF',
  softOrange: '#F7F6F1',
  softGreen: '#F2F2F2',
  softPurple: '#F7F6F1',
  softBlue: '#F7F6F1',
  text: '#000000',
  textSecondary: '#6B6B6B',
  textMuted: '#6B6B6B',
  primary: '#111111',
  deep: '#000000',
  bronze: '#111111',
  success: '#111111',
  border: '#F2F2F2',
  pink: '#E8A0BF',
  purple: '#6B6B6B',
  visitors: '#000000',
};

interface VendorAnalyticsScreenProps {
  onBack: () => void;
  vendorId: string;
  vendorName: string;
}

type DateRange = 7 | 30 | 90;

const PERIODS: { days: DateRange; label: string; short: string }[] = [
  { days: 7, label: 'Last 7 Days', short: '7D' },
  { days: 30, label: 'Last 30 Days', short: '30D' },
  { days: 90, label: 'Last 90 Days', short: '90D' },
];

function extractList(response: any): ServerRedemption[] {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.data?.data)) return response.data.data;
  if (Array.isArray(response?.redemptions)) return response.redemptions;
  return [];
}

function compact(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return n.toLocaleString('en-IN');
}

function trendFromSplit(current: number, previous: number): { pct: number; up: boolean } {
  if (previous <= 0) return { pct: current > 0 ? 100 : 0, up: current > 0 };
  const pct = Math.round(((current - previous) / previous) * 100);
  return { pct: Math.abs(pct), up: pct >= 0 };
}

function MultiLineChart({
  series,
  labels,
  width,
  height = 160,
}: {
  series: { color: string; values: number[] }[];
  labels: string[];
  width: number;
  height?: number;
}) {
  const max = Math.max(...series.flatMap((s) => s.values), 1);
  const pad = { top: 12, bottom: 8, left: 8, right: 8 };
  const chartH = height - pad.top - pad.bottom;
  const innerW = width - pad.left - pad.right;
  const len = Math.max(series[0]?.values.length || 1, 1);

  const toPoints = (values: number[]) =>
    values.map((v, i) => ({
      x: pad.left + i * (innerW / Math.max(len - 1, 1)),
      y: pad.top + chartH - (v / max) * chartH,
    }));

  return (
    <View>
      <Svg width={width} height={height}>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = pad.top + chartH * (1 - t);
          return (
            <Path
              key={t}
              d={`M ${pad.left} ${y} L ${pad.left + innerW} ${y}`}
              stroke="#F7F6F1"
              strokeWidth={1}
            />
          );
        })}
        {series.map((s, si) => {
          const pts = toPoints(s.values);
          const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
          return (
            <React.Fragment key={si}>
              <Path d={d} stroke={s.color} strokeWidth={2.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
              {pts.map((p, i) => (
                <Circle key={`${si}-${i}`} cx={p.x} cy={p.y} r={3.5} fill={s.color} stroke="#fff" strokeWidth={1.5} />
              ))}
            </React.Fragment>
          );
        })}
      </Svg>
      <View style={styles.chartLabels}>
        {labels.map((label, i) => (
          <Text
            key={`${label}-${i}`}
            style={[
              styles.chartLabel,
              {
                textAlign: i === 0 ? 'left' : i === labels.length - 1 ? 'right' : 'center',
                opacity: i === 0 || i === labels.length - 1 || i === Math.floor(labels.length / 2) ? 1 : 0,
              },
            ]}
          >
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}

export default function VendorAnalyticsScreen({ onBack: _onBack, vendorId }: VendorAnalyticsScreenProps) {
  const insets = useSafeAreaInsets();
  const contentPadBottom = Math.max(insets.bottom + 120, 140);
  const { currentVendor } = useDataContext();
  const navigation = useNavigation<any>();
  const { width: screenW } = useWindowDimensions();
  const [dateRange, setDateRange] = useState<DateRange>(30);
  const [redemptions, setRedemptions] = useState<ServerRedemption[]>([]);
  const [peopleSawOffers, setPeopleSawOffers] = useState(0);
  const [peopleTappedOffers, setPeopleTappedOffers] = useState(0);
  const [totalReelViews, setTotalReelViews] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const periodLabel = PERIODS.find((p) => p.days === dateRange)?.label ?? 'Last 30 Days';

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const period = dateRange === 7 ? '7d' : dateRange === 90 ? '90d' : '30d';
      const [redRes, analyticsRes, dashRes, reelsRes] = await Promise.all([
        redemptionsApi.vendorRedemptions(1, 200).catch((e) => e),
        vendorsApi.getAnalytics(period).catch((e) => e),
        vendorsApi.getDashboard().catch((e) => e),
        currentVendor?.id
          ? vendorsApi.getVendorReels(currentVendor.id).catch(() => [])
          : Promise.resolve([]),
      ]);

      const redFailed = redRes instanceof Error;
      const analyticsFailed = analyticsRes instanceof Error;
      const dashFailed = dashRes instanceof Error;
      if (redFailed && analyticsFailed && dashFailed) {
        throw redRes;
      }

      setRedemptions(redFailed ? [] : extractList(redRes));

      const analytics = analyticsFailed ? null : ((analyticsRes as any)?.data ?? analyticsRes);
      const dashboard = dashFailed ? null : ((dashRes as any)?.data ?? dashRes);
      const views =
        analytics?.overview?.totalViews ??
        analytics?.totalViews ??
        analytics?.stats?.totalViews ??
        dashboard?.stats?.totalViews ??
        0;
      const clicks =
        analytics?.overview?.totalClicks ??
        analytics?.totalClicks ??
        analytics?.stats?.totalClicks ??
        dashboard?.stats?.totalClicks ??
        0;
      setPeopleSawOffers(Number(views) || 0);
      setPeopleTappedOffers(Number(clicks) || 0);

      const reelsList = Array.isArray((reelsRes as any)?.data)
        ? (reelsRes as any).data
        : Array.isArray(reelsRes)
          ? reelsRes
          : [];
      const reelViewsSum = reelsList.reduce(
        (sum: number, r: any) => sum + (Number(r?.views ?? r?.viewCount ?? 0) || 0),
        0,
      );
      setTotalReelViews(reelViewsSum);
    } catch (e: any) {
      setError(e?.message || 'Could not load analytics');
      setRedemptions([]);
      setPeopleSawOffers(0);
      setPeopleTappedOffers(0);
      setTotalReelViews(0);
    } finally {
      setLoading(false);
    }
  }, [dateRange, currentVendor?.id]);

  useEffect(() => {
    void loadAnalytics();
  }, [vendorId, loadAnalytics]);

  useFocusEffect(
    useCallback(() => {
      void loadAnalytics();
    }, [loadAnalytics]),
  );

  const filtered = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - dateRange);
    return redemptions.filter((r) => new Date(r.createdAt) >= cutoff);
  }, [redemptions, dateRange]);

  const previousFiltered = useMemo(() => {
    const end = new Date();
    end.setDate(end.getDate() - dateRange);
    const start = new Date();
    start.setDate(start.getDate() - dateRange * 2);
    return redemptions.filter((r) => {
      const d = new Date(r.createdAt);
      return d >= start && d < end;
    });
  }, [redemptions, dateRange]);

  const summary = useMemo(() => {
    const usedOffers = filtered.length;
    const customers = new Set(filtered.map((r) => r.userId)).size;
    const pointsReceived = filtered.reduce((sum, r) => sum + (Number(r.pointsSpent) || 0), 0);
    const prevPoints = previousFiltered.reduce((sum, r) => sum + (Number(r.pointsSpent) || 0), 0);
    const prevCustomers = new Set(previousFiltered.map((r) => r.userId)).size;
    const prevUsed = previousFiltered.length;

    return {
      usedOffers,
      customers,
      pointsReceived,
      prevUsed,
      prevCustomers,
      prevPoints,
    };
  }, [filtered, previousFiltered]);

  const chartData = useMemo(() => {
    const points = Math.min(dateRange, 8);
    const labels: string[] = [];
    const customersSeries: number[] = [];
    const redeemsSeries: number[] = [];
    const step = Math.max(1, Math.floor(dateRange / points));

    for (let i = points - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i * step);
      d.setHours(0, 0, 0, 0);
      const next = new Date(d);
      next.setDate(next.getDate() + step);
      labels.push(`${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })}`);
      const dayReds = filtered.filter((r) => {
        const rd = new Date(r.createdAt);
        return rd >= d && rd < next;
      });
      customersSeries.push(new Set(dayReds.map((r) => r.userId)).size);
      redeemsSeries.push(dayReds.length);
    }
    return { labels, customersSeries, redeemsSeries };
  }, [filtered, dateRange]);

  const redeemTrend = trendFromSplit(summary.usedOffers, summary.prevUsed);
  const pointsTrend = trendFromSplit(summary.pointsReceived, summary.prevPoints);
  const visitorsTrend = trendFromSplit(summary.customers, summary.prevCustomers);

  const insightText = useMemo(() => {
    if (summary.usedOffers === 0 && peopleSawOffers === 0 && totalReelViews === 0) {
      return 'No offer views or PalPoints redemptions recorded yet. Publish an active offer and set your GPS location in Business Settings so travellers can discover your business.';
    }
    if (summary.usedOffers === 0) {
      return `${compact(peopleSawOffers)} offer views and ${compact(totalReelViews)} promotion views recorded so far, with 0 redemptions in the last ${dateRange} days.`;
    }
    if (redeemTrend.up && redeemTrend.pct > 0) {
      return `Redemptions are up ${redeemTrend.pct}% (${summary.usedOffers} in the last ${dateRange} days) with ${compact(summary.pointsReceived)} PalPoints redeemed.`;
    }
    return `${summary.usedOffers} redemptions by ${summary.customers} customers in the last ${dateRange} days (${compact(summary.pointsReceived)} PalPoints).`;
  }, [summary.usedOffers, summary.customers, summary.pointsReceived, peopleSawOffers, totalReelViews, dateRange, redeemTrend]);

  const openPeriodPicker = () => {
    Alert.alert('Select period', 'Choose a time range for your statistics', [
      ...PERIODS.map((p) => ({
        text: p.label,
        onPress: () => setDateRange(p.days),
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  const showMetricDetail = (label: string, value: string, subtitle: string) => {
    Alert.alert(label, `${value} total — ${subtitle}.`);
  };

  const chartWidth = screenW - 64;

  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 16) }]}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: contentPadBottom }}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.titleRow}>
              <Text style={styles.title}>Statistics</Text>
              <MaterialCommunityIcons name="chart-line-variant" size={22} color={C.bronze} style={{ marginLeft: 6 }} />
            </View>
            <Text style={styles.subtitle}>Track your performance on PalSafar</Text>
          </View>
          <TouchableOpacity style={styles.periodBtn} onPress={openPeriodPicker} activeOpacity={0.85}>
            <Ionicons name="calendar-outline" size={15} color={C.deep} />
            <Text style={styles.periodBtnText}>{periodLabel}</Text>
            <Ionicons name="chevron-down" size={14} color={C.textSecondary} />
          </TouchableOpacity>
        </View>



        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color={C.primary} />
            <Text style={styles.loadingText}>Loading your statistics…</Text>
          </View>
        ) : error ? (
          <View style={styles.loadingBox}>
            <Text style={styles.loadingText}>{error}</Text>
            <TouchableOpacity onPress={loadAnalytics} style={styles.retryBtn}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {/* Performance Overview Header + Range Pills */}
            <View style={styles.perfHeaderCard}>
              <View style={styles.perfTopHeaderRow}>
                <View style={styles.perfTitleWrap}>
                  <Text style={styles.perfMainTitle}>Performance Overview</Text>
                  <Ionicons name="information-circle-outline" size={16} color={C.textMuted} style={{ marginLeft: 4 }} />
                </View>
                <View style={styles.rangePillsRow}>
                  {PERIODS.map((p) => (
                    <TouchableOpacity
                      key={p.days}
                      style={[styles.rangePillBtn, dateRange === p.days && styles.rangePillBtnActive]}
                      onPress={() => setDateRange(p.days)}
                    >
                      <Text style={[styles.rangePillBtnText, dateRange === p.days && styles.rangePillBtnTextActive]}>
                        {p.short}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* 5 Horizontal Metric Cards */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.metricsFiveRow}
              >
                {[
                  {
                    key: 'offerViews',
                    label: 'Offer Views',
                    value: compact(peopleSawOffers),
                    subtitle: 'All-time offer views',
                    trend: null as { pct: number; up: boolean } | null,
                    icon: 'eye-outline' as const,
                    iconBg: '#F2F2F2',
                    iconColor: '#111111',
                  },
                  {
                    key: 'offerClicks',
                    label: 'Offer Taps',
                    value: compact(peopleTappedOffers),
                    subtitle: 'All-time offer clicks',
                    trend: null as { pct: number; up: boolean } | null,
                    icon: 'hand-left-outline' as const,
                    iconBg: '#F7F6F1',
                    iconColor: '#111111',
                  },
                  {
                    key: 'reelViews',
                    label: 'Reel Views',
                    value: compact(totalReelViews),
                    subtitle: 'All-time promotion views',
                    trend: null as { pct: number; up: boolean } | null,
                    icon: 'videocam-outline' as const,
                    iconBg: '#F7F6F1',
                    iconColor: '#111111',
                  },
                  {
                    key: 'usersUsed',
                    label: 'Users Used Offer',
                    value: compact(summary.customers),
                    subtitle: `${visitorsTrend.pct}% ${visitorsTrend.up ? 'up' : 'down'} vs last ${dateRange} days`,
                    trend: visitorsTrend,
                    icon: 'people-outline' as const,
                    iconBg: '#F7F6F1',
                    iconColor: '#6B6B6B',
                  },
                  {
                    key: 'offerRedeems',
                    label: 'Offer Redemptions',
                    value: compact(summary.usedOffers),
                    subtitle: `${redeemTrend.pct}% ${redeemTrend.up ? 'up' : 'down'} vs last ${dateRange} days`,
                    trend: redeemTrend,
                    icon: 'gift-outline' as const,
                    iconBg: '#F8F0E1',
                    iconColor: '#B7791F',
                  },
                  {
                    key: 'pointsRedeemed',
                    label: 'PalPoints Redeemed',
                    value: compact(summary.pointsReceived),
                    subtitle: `${pointsTrend.pct}% ${pointsTrend.up ? 'up' : 'down'} vs last ${dateRange} days`,
                    trend: pointsTrend,
                    palPoints: true,
                    iconBg: '#F7F6F1',
                    iconColor: '#B7791F',
                  },
                ].map((m) => (
                  <TouchableOpacity
                    key={m.key}
                    style={styles.fiveMetricCard}
                    onPress={() => showMetricDetail(m.label, m.value, m.subtitle)}
                    activeOpacity={0.85}
                  >
                    <View style={styles.metricCardHeaderRow}>
                      <View style={[styles.metricFiveIcon, { backgroundColor: m.iconBg }]}>
                        {m.palPoints ? (
                          <PalPointsIcon size={16} />
                        ) : (
                          <Ionicons name={m.icon!} size={16} color={m.iconColor} />
                        )}
                      </View>
                      <Text style={styles.metricFiveLabel}>{m.label}</Text>
                    </View>
                    <Text style={styles.metricFiveValue}>{m.value}</Text>
                    <View style={styles.trendFiveRow}>
                      {m.trend ? (
                        <>
                          <Ionicons
                            name={m.trend.up ? 'arrow-up' : 'arrow-down'}
                            size={11}
                            color={m.trend.up ? C.success : '#C94A4A'}
                          />
                          <Text style={[styles.trendFiveText, { color: m.trend.up ? C.success : '#C94A4A' }]}>
                            {m.trend.pct}% vs last {dateRange} days
                          </Text>
                        </>
                      ) : (
                        <Text style={[styles.trendFiveText, { color: C.textSecondary }]}>
                          {m.subtitle}
                        </Text>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Multi-Line Performance Graph */}
              <View style={styles.graphLegendRow}>
                {[
                  { color: '#6B6B6B', label: 'Users Used Offer' },
                  { color: '#B7791F', label: 'Offer Redemptions' },
                ].map((l) => (
                  <View key={l.label} style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: l.color }]} />
                    <Text style={styles.legendText}>{l.label}</Text>
                  </View>
                ))}
              </View>

              {summary.usedOffers === 0 ? (
                <View style={{ paddingVertical: 28, alignItems: 'center' }}>
                  <Text style={styles.historyEmptyText}>
                    No redemptions recorded in the last {dateRange} days yet.
                  </Text>
                </View>
              ) : (
                <MultiLineChart
                  width={chartWidth}
                  series={[
                    { color: '#6B6B6B', values: chartData.customersSeries },
                    { color: '#B7791F', values: chartData.redeemsSeries },
                  ]}
                  labels={chartData.labels}
                />
              )}

              {/* Insight Banner */}
              <View style={styles.insightBanner}>
                <Ionicons name="bulb-outline" size={16} color="#111111" />
                <Text style={styles.insightBannerText}>
                  <Text style={{ fontWeight: '800', color: '#000000' }}>Insight: </Text>
                  {insightText}
                </Text>
              </View>
            </View>

            {/* PalPoints History & Vendor Redemptions */}
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>PalPoints History & Redemptions</Text>
                <TouchableOpacity onPress={() => navigation.navigate('VendorCustomers')} hitSlop={8}>
                  <Text style={styles.viewAllLinkText}>View all ›</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.palPointsHistoryCard}>
                {redemptions.length === 0 ? (
                  <Text style={styles.historyEmptyText}>
                    No PalPoints redemptions yet. When a traveler redeems at your shop, it will show up here.
                  </Text>
                ) : (
                  redemptions.slice(0, 8).map((r) => (
                    <View key={r.id} style={styles.historyItemRow}>
                      <View style={[styles.historyIconCircle, { backgroundColor: '#F2F2F2' }]}>
                        <MaterialCommunityIcons name="gift-outline" size={18} color="#111111" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.historyItemTitle} numberOfLines={1}>
                          {(r as any).userName || 'Tourist'} redeemed PalPoints
                        </Text>
                        <Text style={styles.historyItemSub} numberOfLines={1}>
                          {r.offerTitle || 'Points transfer'} • {new Date(r.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </Text>
                      </View>
                      <View style={styles.historyRightCol}>
                        <Text style={styles.historyPointsBadge}>+{r.pointsSpent || 0} pts</Text>
                        <View style={styles.completedStatusPill}>
                          <Text style={styles.completedStatusText}>Completed</Text>
                        </View>
                      </View>
                    </View>
                  ))
                )}
              </View>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  scroll: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: VendorUI.space.screen,
    paddingBottom: 14,
    gap: 10,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: {
    fontSize: 26,
    fontWeight: '800',
    color: C.deep,
    letterSpacing: -0.4,
  },
  subtitle: { fontSize: 13, color: C.textSecondary, marginTop: 4, fontWeight: '500' },
  periodBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  periodBtnText: { fontSize: 12, fontWeight: '700', color: C.deep },

  // Dark Luxury Business Banner
  darkBizBanner: {
    marginHorizontal: VendorUI.space.screen,
    backgroundColor: '#000000',
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 8,
  },
  darkBizLeftRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  darkBizAvatarRing: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2,
    borderColor: '#B7791F',
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkBizAvatarImg: {
    width: 50,
    height: 50,
    borderRadius: 25,
  },
  darkBizAvatarFallback: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkBizAvatarLetter: {
    fontSize: 20,
    fontWeight: '800',
    color: '#F7F6F1',
  },
  darkBizCheckOverlay: {
    position: 'absolute',
    bottom: -2,
    right: -2,
  },
  darkBizNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  darkBizName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#F7F6F1',
    flexShrink: 1,
  },
  darkBizCategory: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(247,246,241,0.8)',
    marginTop: 2,
  },
  darkBizLocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  darkBizLoc: {
    fontSize: 11,
    color: 'rgba(247,246,241,0.75)',
    flexShrink: 1,
  },
  darkBizViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginLeft: 8,
  },
  darkBizViewBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#F7F6F1',
  },

  // Performance Overview Header
  perfHeaderCard: {
    backgroundColor: C.white,
    borderRadius: 20,
    marginHorizontal: VendorUI.space.screen,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: C.border,
    shadowColor: 'rgba(0, 0, 0,0.06)',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },
  perfTopHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  perfTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  perfMainTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: C.deep,
  },
  rangePillsRow: {
    flexDirection: 'row',
    backgroundColor: '#F7F6F1',
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  rangePillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
  },
  rangePillBtnActive: {
    backgroundColor: C.deep,
  },
  rangePillBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: C.textSecondary,
  },
  rangePillBtnTextActive: {
    color: C.white,
  },

  // 5 Horizontal Metric Cards
  metricsFiveRow: {
    gap: 12,
    paddingBottom: 14,
  },
  fiveMetricCard: {
    width: 144,
    backgroundColor: '#F7F6F1',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: C.border,
  },
  metricCardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  metricFiveIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricFiveLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: C.textSecondary,
    flexShrink: 1,
  },
  metricFiveValue: {
    fontSize: 20,
    fontWeight: '800',
    color: C.deep,
    marginBottom: 4,
  },
  trendFiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  trendFiveText: {
    fontSize: 10,
    fontWeight: '700',
  },

  // Graph Legend & Insight
  graphLegendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 4,
    marginBottom: 12,
    justifyContent: 'flex-end',
  },
  insightBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F7F6F1',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#F7F6F1',
    marginTop: 14,
  },
  insightBannerText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '500',
    color: '#6B6B6B',
    lineHeight: 16,
  },

  // PalPoints History & Redemptions
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  viewAllLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.bronze,
  },
  palPointsHistoryCard: {
    backgroundColor: C.white,
    borderRadius: 14,
  },
  historyItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#F7F6F1',
  },
  historyIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyItemTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: C.deep,
  },
  historyItemSub: {
    fontSize: 11,
    fontWeight: '500',
    color: C.textSecondary,
    marginTop: 2,
  },
  historyEmptyText: {
    fontSize: 13,
    fontWeight: '500',
    color: C.textSecondary,
    lineHeight: 19,
    textAlign: 'center',
    paddingVertical: 12,
  },
  historyRightCol: {
    alignItems: 'flex-end',
  },
  historyPointsBadge: {
    fontSize: 13,
    fontWeight: '800',
    color: C.success,
  },
  completedStatusPill: {
    backgroundColor: '#F2F2F2',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 3,
  },
  completedStatusText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#111111',
  },

  bizBanner: {
    marginHorizontal: VendorUI.space.screen,
    backgroundColor: '#000000',
    borderRadius: 18,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
    overflow: 'hidden',
  },
  bizThumb: { width: 52, height: 52, borderRadius: 12, backgroundColor: '#000000' },
  bizThumbFallback: { alignItems: 'center', justifyContent: 'center' },
  bizNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bizName: { fontSize: 16, fontWeight: '800', color: '#F7F6F1', flexShrink: 1 },
  bizLocRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  bizLoc: { fontSize: 12, color: 'rgba(247,246,241,0.75)', flexShrink: 1 },

  loadingBox: { paddingVertical: 80, alignItems: 'center' },
  loadingText: { marginTop: 12, fontSize: 14, color: C.textMuted },
  retryBtn: {
    marginTop: 12,
    backgroundColor: C.deep,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
  },
  retryText: { color: '#FFFFFF', fontWeight: '700' },

  metricsRow: {
    paddingHorizontal: VendorUI.space.screen,
    gap: 10,
    paddingBottom: 4,
  },
  metricCard: {
    width: 148,
    backgroundColor: C.white,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: C.border,
  },
  metricIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  metricLabel: { fontSize: 11, fontWeight: '600', color: C.textSecondary },
  metricValue: { fontSize: 24, fontWeight: '800', color: C.deep, marginTop: 4, letterSpacing: -0.5 },
  trendRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 6 },
  trendText: { fontSize: 10, fontWeight: '700', flexShrink: 1 },

  card: {
    marginHorizontal: VendorUI.space.screen,
    marginTop: 14,
    backgroundColor: C.white,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitle: { fontSize: 16, fontWeight: '800', color: C.deep, marginBottom: 12 },
  rangePills: { flexDirection: 'row', gap: 6 },
  rangePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.soft,
  },
  rangePillActive: { backgroundColor: C.deep },
  rangePillText: { fontSize: 11, fontWeight: '800', color: C.textSecondary },
  rangePillTextActive: { color: '#F7F6F1' },
  legendRow: { flexDirection: 'row', gap: 14, marginBottom: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 11, fontWeight: '600', color: C.textSecondary },
  chartLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 },
  chartLabel: { fontSize: 9, color: C.textMuted, fontWeight: '600', flex: 1 },

  tableHead: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    marginBottom: 4,
  },
  th: { fontSize: 11, fontWeight: '700', color: C.textMuted },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  offerCell: { flex: 1.6, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, paddingRight: 4 },
  offerThumb: { width: 36, height: 36, borderRadius: 8, backgroundColor: C.soft },
  offerThumbFallback: { alignItems: 'center', justifyContent: 'center' },
  offerTitle: { flex: 1, fontSize: 12, fontWeight: '700', color: C.deep },
  td: { fontSize: 12, fontWeight: '700', color: C.deep, textAlign: 'right' },
  tdGreen: { color: C.success },
  emptyHint: { fontSize: 13, color: C.textMuted, paddingVertical: 12, textAlign: 'center' },
  viewAllBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.soft,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  viewAllText: { flex: 1, fontSize: 13, fontWeight: '700', color: C.deep },

  funnelBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    padding: 14,
  },
  funnelIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  funnelLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  funnelValue: { fontSize: 20, fontWeight: '800', color: C.deep, marginTop: 2 },
  funnelArrow: { alignItems: 'center', paddingVertical: 6 },
  conversionRate: {
    marginTop: 12,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '800',
    color: C.success,
  },

  heatHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  heatDay: { textAlign: 'center', fontSize: 10, fontWeight: '700', color: C.textMuted },
  heatRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 3 },
  heatHour: { width: 42, fontSize: 9, fontWeight: '600', color: C.textMuted },
  heatCell: { borderRadius: 3, marginHorizontal: 1 },
  peakFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    backgroundColor: C.soft,
    borderRadius: 12,
    padding: 12,
  },
  peakText: { flex: 1, fontSize: 12, fontWeight: '700', color: C.deep },

  reelWrap: {
    height: 180,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: C.soft,
    marginBottom: 12,
  },
  reelThumb: { width: '100%', height: '100%' },
  reelThumbFallback: { alignItems: 'center', justifyContent: 'center' },
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  reelTitle: { fontSize: 15, fontWeight: '800', color: C.deep, marginBottom: 10 },
  reelStats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 12 },
  reelStat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  reelStatText: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  customersGenerated: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.soft,
    borderRadius: 12,
    padding: 12,
  },
  customersGeneratedText: { fontSize: 13, fontWeight: '700', color: C.deep },

  typeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    padding: 14,
  },
  typeIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeLabel: { flex: 1, fontSize: 14, fontWeight: '700', color: C.deep },
  typePct: { fontSize: 20, fontWeight: '800' },
});
