import fs from 'fs';
import path from 'path';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { APP_BUNDLE_ID, APP_VERSION, APP_BUILD } from '../config/monitoringConfig';
import { loadAppPreferences, loadUserProgress } from '../services/localStorageService';
import { syncService } from '../services/syncService';
import { placesApi } from '../services/api';

jest.mock(
  '@react-native-async-storage/async-storage',
  () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../services/api', () => ({
  placesApi: {
    checkIn: jest.fn(),
    save: jest.fn(),
    unsave: jest.fn(),
  },
}));

describe('Master Update 1.1.5: version parity, offline integrity & iOS checkout route guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps app identity and 1.1.5 version numbers aligned across package.json, monitoringConfig, Android Gradle, and iOS Xcode', () => {
    const root = path.resolve(__dirname, '..', '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const buildGradle = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
    const pbxproj = fs.readFileSync(path.join(root, 'ios', 'PalSafar.xcodeproj', 'project.pbxproj'), 'utf8');

    expect(APP_BUNDLE_ID).toBe('com.palsasafar');
    expect(APP_VERSION).toBe('1.1.5');
    expect(pkg.version).toBe('1.1.5');
    expect(APP_BUILD).toBe(Platform.OS === 'ios' ? '8' : '11');

    expect(buildGradle).toContain('applicationId "com.palsasafar"');
    expect(buildGradle).toContain('versionCode 11');
    expect(buildGradle).toContain('versionName "1.1.5"');

    expect(pbxproj).toContain('MARKETING_VERSION = 1.1.5;');
    expect(pbxproj).toContain('CURRENT_PROJECT_VERSION = 8;');
  });

  it('hydrates legacy 1.1.x AsyncStorage user progress without losing PalPoints or visited spots', async () => {
    const legacyStored = {
      uid: 'u-live-112',
      email: 'traveler@example.com',
      displayName: 'Aarav',
      totalPoints: 340,
      visitedSpots: ['spot-1', 'spot-2'],
    };
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(JSON.stringify(legacyStored));

    const hydrated = await loadUserProgress();
    expect(hydrated).not.toBeNull();
    expect(hydrated?.uid).toBe('u-live-112');
    expect(hydrated?.totalPoints).toBe(340);
    expect(hydrated?.visitedSpots).toEqual(['spot-1', 'spot-2']);
    expect(hydrated?.currentItinerary).toEqual([]);
    expect(hydrated?.completedItineraryStops).toEqual([]);
    expect(hydrated?.completedActivities).toEqual([]);
    expect(hydrated?.redemptions).toEqual([]);
  });

  it('returns null safely when persisted user progress or preferences JSON is corrupt during an upgrade', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('{bad-json');
    expect(await loadUserProgress()).toBeNull();

    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('not-json');
    expect(await loadAppPreferences()).toBeNull();
  });

  it('preserves offline queued check-in/save actions on 401 or AbortError and drops only permanent 4xx rejections', async () => {
    (placesApi.save as jest.Mock).mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }));
    (placesApi.checkIn as jest.Mock).mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));

    await syncService.queueAction('SAVE_PLACE', { placeId: 'place-keep-401' });
    await syncService.queueAction('CHECK_IN', { placeId: 'place-drop-404' });
    await syncService.sync();

    const remaining = syncService.getQueue();
    expect(remaining.some((a) => a.dedupeKey === 'SAVE_PLACE:place-keep-401')).toBe(true);
    expect(remaining.some((a) => a.dedupeKey === 'CHECK_IN:place-drop-404')).toBe(false);

    // Once auth/network recovers, queued action replays and drains cleanly.
    (placesApi.save as jest.Mock).mockResolvedValue({ ok: true });
    await syncService.sync();
    expect(syncService.getQueue().some((a) => a.dedupeKey === 'SAVE_PLACE:place-keep-401')).toBe(false);
  });

  it('blocks RazorpayCheckoutScreen from loading WebView checkout on iOS at the screen boundary', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '..', 'screens', 'RazorpayCheckoutScreen.tsx'),
      'utf8',
    );
    expect(src).toMatch(/if\s*\(\s*Platform\.OS\s*===\s*'ios'\s*\)/);
    expect(src).toContain('External web checkout is disabled on iOS');
  });
});
