import { Alert, Platform } from 'react-native';
import { monetizationApi } from './api/monetization';

export type DigitalPlanAudience = 'USER_PREMIUM' | 'CREATOR' | 'VENDOR';

export type StoreBillingCapabilities = {
  platform: string;
  iosStoreKitLinked: boolean;
  androidPlayBillingLinked: boolean;
  allowWebCheckoutInApp: boolean;
  complianceNote: string;
};

/**
 * Reports native billing readiness for App Store (3.1.1) and Google Play Payments policy.
 * On iOS, external Razorpay WebView checkout for digital features is disallowed by Guideline 3.1.1.
 */
export function getStoreBillingCapabilities(): StoreBillingCapabilities {
  if (Platform.OS === 'ios') {
    return {
      platform: 'ios',
      iosStoreKitLinked: false,
      androidPlayBillingLinked: false,
      allowWebCheckoutInApp: false,
      complianceNote:
        'Digital plans on iOS must use Apple In-App Purchase (StoreKit). External web checkout is disabled on iOS.',
    };
  }

  return {
    platform: Platform.OS,
    iosStoreKitLinked: false,
    androidPlayBillingLinked: false,
    allowWebCheckoutInApp: true,
    complianceNote:
      'Android release builds require Google Play Billing (or enrolled India User Choice Billing with Play Billing co-existence) prior to Play Store production launch.',
  };
}

/**
 * Guard in-app digital subscription checkouts against store policy violations.
 * Returns false when checkout was handled/blocked by platform policy (e.g. iOS Guideline 3.1.1).
 */
export async function ensurePlatformCheckoutAllowed(options: {
  audience: DigitalPlanAudience;
  onRefreshEntitlements?: () => Promise<void>;
}): Promise<boolean> {
  if (Platform.OS !== 'ios') {
    return true;
  }

  Alert.alert(
    'Apple In-App Purchase Required',
    'Digital subscriptions on iOS must be completed via Apple In-App Purchase (StoreKit). This build does not have native StoreKit product IDs linked yet.',
    [
      {
        text: 'Refresh Status',
        onPress: () => {
          if (options.onRefreshEntitlements) {
            void options.onRefreshEntitlements();
          }
        },
      },
      { text: 'OK', style: 'cancel' },
    ],
  );
  return false;
}

export async function restoreStorePurchases(
  purchases: Array<{ productId: string; purchaseToken: string; transactionId?: string }>,
) {
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  return monetizationApi.restoreIap(platform, purchases);
}
