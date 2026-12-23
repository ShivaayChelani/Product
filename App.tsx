import React, { useEffect } from 'react';

import analytics from '@react-native-firebase/analytics';

import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Platform, UIManager } from 'react-native';

const isNewArch = (global as any).nativeFabricUILibrary !== undefined || (global as any).RN$Bridgeless !== undefined;

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental && !isNewArch) {

  UIManager.setLayoutAnimationEnabledExperimental(true);

}

import { QueryClientProvider } from '@tanstack/react-query';
import { travelSocialQueryClient } from './src/features/travelSocial/api/queryClient';

import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ThemeProvider } from './src/context/ThemeContext';

import { UserProvider } from './src/context/UserContext';

import { DataProvider } from './src/context/DataContext';

import { LocationProvider } from './src/context/LocationContext';

import { EntitlementProvider } from './src/context/EntitlementContext';

import { RootNavigator } from './src/navigation';

import ErrorBoundary from './src/components/ErrorBoundary';

import NotificationBannerHost from './src/components/notifications/NotificationBannerHost';

import { ToastProvider } from './src/context/ToastContext';

import { apiClient } from './src/services/api/client';

import { notificationService } from './src/services/notificationService';

import { syncService } from './src/services/syncService';

import { DEV_FLAGS } from './src/config/devFlags';

import { adsService } from './src/services/adsService';

import { captureNonFatal, Sentry, isMonitoringEnabled } from './src/services/monitoring';

import { configureGoogleSignIn } from './src/config/googleAuth';

function AppInitializer({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    let cancelled = false;
    let notificationCleanup: (() => void) | null = null;

    (async () => {
      if (__DEV__) {
        void analytics()
          .logEvent('palsafar_analytics_test', {
            source: 'app_start',
            app_version: '1.1.5',
          })
          .then(() => {
            console.log('[Firebase Analytics] Test event logged successfully');
          })
          .catch((err) => {
            console.warn('[Firebase Analytics] Test event failed:', err);
          });
      }

      try {
        configureGoogleSignIn();
      } catch (err) {
        if (__DEV__) {
          console.warn('[AppInitializer] Google Sign-In configure skipped:', err);
        }
      }

      try {
        if (DEV_FLAGS.USE_SERVER_API) {
          await apiClient.init();
          await syncService.init();
          syncService.sync();
        }
      } catch (err) {
        if (__DEV__) {
          console.warn('[AppInitializer] API client/sync init failed:', err);
        }
        captureNonFatal(err, {
          source: 'AppInitializer',
          step: 'api_sync',
        });
      }

      await Promise.allSettled([
        (async () => {
          try {
            await adsService.refreshConfig();
            if (
              adsService.getConfig().showAds &&
              !adsService.getConfig().killSwitch
            ) {
              await adsService.init();
            }
          } catch (err) {
            if (__DEV__) {
              console.warn('[AppInitializer] Ads init skipped:', err);
            }
            captureNonFatal(err, {
              source: 'AppInitializer',
              step: 'ads',
            });
          }
        })(),
        (async () => {
          try {
            const cleanup = await notificationService.initHandlers();
            if (cancelled) {
              cleanup?.();
              return;
            }
            notificationCleanup = cleanup;
            await notificationService.refreshUnreadBadgeCount();
          } catch (err) {
            if (__DEV__) {
              console.warn('[AppInitializer] Notification handlers failed:', err);
            }
            captureNonFatal(err, {
              source: 'AppInitializer',
              step: 'notifications',
            });
          }
        })(),
      ]);
    })();

    return () => {
      cancelled = true;
      notificationCleanup?.();
    };
  }, []);

  return <>{children}</>;
}


function MonitoringTouchBoundary({ children }: { children: React.ReactNode }) {
  if (!isMonitoringEnabled()) return <>{children}</>;
  return <Sentry.TouchEventBoundary>{children}</Sentry.TouchEventBoundary>;
}

export default function AppWrapper() {

  return (

    <ErrorBoundary>

      <MonitoringTouchBoundary>

        <GestureHandlerRootView style={{ flex: 1 }}>

          <QueryClientProvider client={travelSocialQueryClient}>

          <SafeAreaProvider>

            <NotificationBannerHost>

              <ThemeProvider>

                <UserProvider>

                  <DataProvider>

                    <LocationProvider>

                      <EntitlementProvider>

                        <ToastProvider>

                          <AppInitializer>

                            <RootNavigator />

                          </AppInitializer>

                        </ToastProvider>

                      </EntitlementProvider>

                    </LocationProvider>

                  </DataProvider>

                </UserProvider>

              </ThemeProvider>

            </NotificationBannerHost>

          </SafeAreaProvider>

          </QueryClientProvider>

        </GestureHandlerRootView>

      </MonitoringTouchBoundary>

    </ErrorBoundary>

  );

}


