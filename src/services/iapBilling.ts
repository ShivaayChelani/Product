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
 * Reports native billing readiness for App Store (Guideline 3.1.1 / 3.1.3) and
 * Google Play Payments policy.
 * When native StoreKit (iOS) or Google Play Billing (Android) is not linked, in-app
 * digital subscription purchases and external payment links must stay hidden.
 */
export function getStoreBillingCapabilities(): StoreBillingCapabilities {
  if (Platform.OS === 'ios') {
    return {
      platform: 'ios',
      iosStoreKitLinked: false,
      androidPlayBillingLinked: false,
      allowWebCheckoutInApp: false,
      complianceNote:
        'Digital purchases on iOS are hidden until native Apple In-App Purchase (StoreKit) is linked.',
    };
  }

  return {
    platform: Platform.OS,
    iosStoreKitLinked: false,
    androidPlayBillingLinked: false,
    allowWebCheckoutInApp: false,
    complianceNote:
      'Digital purchases on Android are hidden until Google Play Billing (or enrolled India User Choice Billing) is linked.',
  };
}

/**
 * True only when the running platform has a store-compliant native IAP SDK linked
 * for digital subscriptions/features.
 */
export function isDigitalPurchaseAvailableInApp(): boolean {
  const caps = getStoreBillingCapabilities();
  return Platform.OS === 'ios' ? caps.iosStoreKitLinked : caps.androidPlayBillingLinked;
}

/**
 * Guard in-app digital subscription checkouts against store policy violations.
 * Returns false on both Android and iOS while native store billing is unlinked.
 */
export async function ensurePlatformCheckoutAllowed(options: {
  audience: DigitalPlanAudience;
  onRefreshEntitlements?: () => Promise<void>;
}): Promise<boolean> {
  if (isDigitalPurchaseAvailableInApp()) {
    return true;
  }

  const storeName = Platform.OS === 'ios' ? 'App Store' : 'Google Play';
  Alert.alert(
    'Purchases Unavailable',
    `New digital subscriptions cannot be purchased in this ${storeName} release. Existing active subscribers retain full access.`,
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
