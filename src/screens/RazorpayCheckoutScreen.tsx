import React, { useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBottomSafePadding } from '../design/responsive';
import { WebView } from 'react-native-webview';
import Icon from 'react-native-vector-icons/Ionicons';
import { monetizationApi } from '../services/api/monetization';
import { parseJsonObject } from '../utils/safeJson';
import { useEntitlements } from '../context/EntitlementContext';
import { isDigitalPurchaseAvailableInApp } from '../services/iapBilling';

type Props = {
  onBack?: () => void;
  planId: string;
  period: 'MONTHLY' | 'SEMIANNUAL' | 'YEARLY' | 'QUARTERLY' | 'LIFETIME';
  planName?: string;
  amountPaise?: number;
  orderId: string;
  keyId: string;
  currency?: string;
  prefillEmail?: string;
  prefillName?: string;
  purchaseKind?: 'DIGITAL_SUBSCRIPTION' | 'REAL_WORLD_SERVICE';
};

/**
 * Razorpay Checkout via WebView.
 * Strictly restricted to real-world/physical travel services; digital subscriptions
 * are blocked whenever compliant native store billing (Play Billing / StoreKit) is unlinked.
 */
export default function RazorpayCheckoutScreen({
  onBack,
  planId,
  period,
  planName,
  amountPaise,
  orderId,
  keyId,
  currency = 'INR',
  prefillEmail,
  prefillName,
  purchaseKind = 'DIGITAL_SUBSCRIPTION',
}: Props) {
  const insets = useSafeAreaInsets();
  const contentPadBottom = useBottomSafePadding(24);
  const { refreshEntitlements } = useEntitlements();
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'checkout' | 'verifying' | 'success' | 'failed'>('checkout');
  const [failMessage, setFailMessage] = useState<string | null>(null);
  const handled = useRef(false);

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

  const html = useMemo(() => {
    const amount = Number.isFinite(amountPaise) && Number(amountPaise) > 0 ? Math.round(Number(amountPaise)) : 0;
    const name = planName || 'PalSafar Subscription';
    const email = prefillEmail || '';
    const displayName = prefillName || '';
    return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</head><body style="font-family:sans-serif;background:#FFFFFF;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
<p id="status" style="color:#000000;font-weight:700">Opening secure checkout…</p>
<script>
var options = {
  key: ${safeInlineJson(keyId)},
  amount: ${amount},
  currency: ${safeInlineJson(currency)},
  name: 'PalSafar',
  description: ${safeInlineJson(name)},
  order_id: ${safeInlineJson(orderId)},
  prefill: ${safeInlineJson({ email, name: displayName })},
  theme: { color: '#111111' },
  handler: function (response) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'success', response: response }));
  },
  modal: {
    ondismiss: function () {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'dismiss' }));
    }
  }
};
var rzp = new Razorpay(options);
rzp.on('payment.failed', function (resp) {
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'failed', response: resp }));
});
rzp.open();
</script></body></html>`;
  }, [amountPaise, currency, keyId, orderId, planName, prefillEmail, prefillName]);

  const onMessage = async (event: any) => {
    if (handled.current || busy) return;
    const parsed = parseJsonObject(String(event?.nativeEvent?.data || ''));
    if (!parsed) return;
    const payload = parsed as {
      type?: string;
      response?: { error?: { description?: string }; razorpay_payment_id?: string; razorpay_order_id?: string; razorpay_signature?: string };
    };

    if (payload.type === 'dismiss') {
      onBack?.();
      return;
    }
    if (payload.type === 'failed') {
      setPhase('failed');
      setFailMessage(payload.response?.error?.description || 'Please try again');
      Alert.alert('Payment failed', payload.response?.error?.description || 'Please try again');
      return;
    }
    if (payload.type !== 'success') return;

    handled.current = true;
    setBusy(true);
    setPhase('verifying');
    try {
      const r = payload.response || {};
      if (!r.razorpay_order_id || !r.razorpay_payment_id || !r.razorpay_signature) {
        throw new Error('Incomplete payment response');
      }
      await monetizationApi.verifyRazorpayPayment({
        razorpayOrderId: r.razorpay_order_id,
        razorpayPaymentId: r.razorpay_payment_id,
        razorpaySignature: r.razorpay_signature,
        planId,
        period,
      });
      await refreshEntitlements();
      setPhase('success');
      Alert.alert('Subscription active', 'Payment verified. Your plan is now active.', [
        { text: 'OK', onPress: () => onBack?.() },
      ]);
    } catch (e: any) {
      handled.current = false;
      setPhase('failed');
      setFailMessage(e?.message || 'Server could not verify payment');
      Alert.alert('Verification failed', e?.message || 'Server could not verify payment');
    } finally {
      setBusy(false);
    }
  };

  const isDigitalBlocked =
    Platform.OS === 'ios' ||
    (purchaseKind !== 'REAL_WORLD_SERVICE' && !isDigitalPurchaseAvailableInApp());

  if (isDigitalBlocked) {
    return (
      <View style={[styles.safe, { paddingBottom: contentPadBottom }]}>
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) }]}>
          <TouchableOpacity onPress={onBack} style={styles.back}>
            <Icon name="close" size={22} color="#000000" />
          </TouchableOpacity>
          <Text style={styles.title}>Checkout Unavailable</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.center}>
          <Icon name="card-outline" size={40} color="#111111" />
          <Text style={[styles.hint, { textAlign: 'center', paddingHorizontal: 24 }]}>
            In-app digital subscription purchases are currently disabled in this version. Existing subscribers retain full access.
          </Text>
          <TouchableOpacity onPress={onBack} style={[styles.back, { width: 'auto', paddingHorizontal: 20 }]}>
            <Text style={styles.title}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.safe, { paddingBottom: contentPadBottom }]}>
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) }]}>
        <TouchableOpacity onPress={onBack} style={styles.back}>
          <Icon name="close" size={22} color="#000000" />
        </TouchableOpacity>
        <Text style={styles.title}>Secure checkout</Text>
        <View style={{ width: 40 }} />
      </View>
      {phase === 'verifying' || busy ? (
        <View style={styles.center}>
          <ActivityIndicator color="#111111" />
          <Text style={styles.hint}>Verifying payment with PalSafar…</Text>
        </View>
      ) : phase === 'success' ? (
        <View style={styles.center}>
          <Icon name="checkmark-circle" size={42} color="#111111" />
          <Text style={styles.hint}>Payment verified. Your plan is active.</Text>
        </View>
      ) : phase === 'failed' ? (
        <View style={styles.center}>
          <Text style={styles.hint}>{failMessage || 'Payment failed'}</Text>
          <TouchableOpacity onPress={() => { handled.current = false; setPhase('checkout'); }} style={styles.back}>
            <Text style={styles.title}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <WebView
          originWhitelist={['https://checkout.razorpay.com', 'https://api.razorpay.com', 'about:blank']}
          source={{ html }}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled
          allowFileAccess={false}
          allowUniversalAccessFromFileURLs={false}
          mixedContentMode="never"
          startInLoadingState
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontWeight: '800', color: '#000000', fontSize: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  hint: { color: '#6B6B6B', fontWeight: '600' },
});
