# PalSafar Android & iOS Production Release Checklist (Master Update v1.1.5)

**App Identity:** `com.palsasafar` | **Version Name:** `1.1.5` | **Android `versionCode`:** `11` | **iOS `CURRENT_PROJECT_VERSION`:** `8`

---

## 1. Android Production Release Readiness (Google Play)

| Check | Status | Details & Evidence |
| :--- | :--- | :--- |
| Application ID & Versioning | **PASS** | Merged release manifest verified: `package="com.palsasafar"`, `versionCode="11"`, `versionName="1.1.5"`, `compileSdk 36`, `targetSdk 36`, `minSdk 24` (`android/app/build.gradle`), aligned with `src/config/monitoringConfig.ts`. |
| Rebuilt Release `.aab` Artifact | **PASS** | `D:\PalSafar\android\app\build\outputs\bundle\release\app-release.aab` — **`51,189,423` bytes**, SHA-256 `1C003DC0BE4935E25F01E5D821387B3DA3EF4F3EE703C84A24D46FE0BCB96F39`, `jarsigner -verify` → **`jar verified.`** (`SHA256withRSA, 2048-bit key`, `CN=PalSafar`). Previous `.aab`s preserved in brain checkpoint (`app-release.aab.bak` & `app-release-1.1.4-build10.aab.bak`). |
| Hermes, ProGuard/R8 & Backup | **PASS** | `hermesEnabled=true`, `newArchEnabled=true`, `minifyEnabled true`, `shrinkResources true`, `allowBackup="false"`, `cleartextTrafficPermitted="false"` (`network_security_config.xml`). |
| Remote API & No Debug Endpoints | **PASS** | Release builds force `REMOTE_API_URL = 'https://palsafar-api-fh7i.onrender.com/api/v1'` (`__DEV__` gated in `src/config/api.ts`). |
| Permissions & Privacy | **PASS** | `INTERNET`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`, `CAMERA`, `VIBRATE`, `WAKE_LOCK`; broad media storage permissions explicitly removed (`tools:node="remove"`). |
| AdMob Application ID | **PASS** | Merged release manifest injects `ca-app-pub-8325735283795010~7841348028`. Confirm AdMob console ID matches the intended production app ID before Play Store public promotion. |
| Physical Device Smoke Test | **NOT VERIFIED** | `0` ADB devices attached during audit. Required on Internal Testing track before public promotion. |
| **Google Play Payments Policy (Consumer Digital Subscriptions)** | **BLOCKER FOR PUBLIC PRODUCTION** | Mobile Android currently invokes Razorpay WebView (`RazorpayCheckoutScreen.tsx`) alone without Google Play Billing (`GOOGLE_PLAY` native checkout / India User Choice Billing co-existence). Acceptable only for **Internal Testing track**; **must integrate Play Billing (or India Alternative Billing with UX/24h ExternalTransactions reporting) before Public Production submission.** |

---

## 2. iOS Production Release Readiness (Apple App Store)

| Check | Status | Details & Evidence |
| :--- | :--- | :--- |
| Bundle ID & Version Sync | **PASS** | `MARKETING_VERSION = 1.1.5`, `CURRENT_PROJECT_VERSION = 8`, aligned with `APP_BUILD_IOS = '8'` (`src/config/monitoringConfig.ts`). |
| Location Permission Cleanup (`Info.plist`) | **PASS (Phase 2 Fixed)** | Verified foreground-only `whenInUse` calls in `src/context/LocationContext.tsx`; removed unused `NSLocationAlwaysAndWhenInUseUsageDescription` from `ios/PalSafar/Info.plist`. |
| Privacy Manifest (`PrivacyInfo.xcprivacy`) | **PASS** | Declares `PreciseLocation`, `Name`, `EmailAddress`, `UserID`, `PhotosorVideos`, `CrashData`, `PerformanceData`, required-reason APIs, `NSPrivacyTracking = false`. |
| App Store Guideline 3.1.1 Payment Compliance | **PARTIALLY CLOSED / BLOCKER FOR SUBMISSION** | `src/services/iapBilling.ts` now blocks Razorpay WebView inside iOS (`ensurePlatformCheckoutAllowed`), eliminating external-gateway rejection risk. However, **native StoreKit 2 purchase execution (`react-native-iap`) is NOT yet linked** (or `VENDOR`/`CREATOR` B2B web-account flows must avoid in-app digital checkout UI). Backend ES256/x5c verification & Apple V2 webhooks are ready (`iap.service.ts`). |
| Xcode Archive & Device TestFlight | **NOT VERIFIED** | Unavailable on Windows 11 host (`pod install` + `xcodebuild archive` + TestFlight required on macOS). |

---

## 3. Store Compliance & Ops Pre-Flight Items

- [x] **In-App Account Deletion:** Verified (`DeleteAccountScreen.tsx` + `/auth/account` integration/unit tests) including passwordless Google/Apple accounts via email OTP.
- [x] **UGC Moderation, Reporting & Blocking:** Verified (`ViewCreatorProfileScreen`, `ReelsFeedScreen`, `ReelDetailScreen`, `PrivacyNotificationScreens`).
- [ ] **Render Env & App Links Check:** Verify live Render variables (`npm run validate:env --profile=production`), `ANDROID_APP_CERT_FINGERPRINTS`, and `IOS_TEAM_ID` for `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association`.
- [ ] **Play Console Data Safety & App Store Nutrition Sync:** Match console forms to `PrivacyInfo.xcprivacy`.
- [ ] **Staged Rollout & Monitoring Gate:** Promote via `5% -> 20% -> 50% -> 100%` holding 24h at each step; halt rollout if crash-free sessions `< 99.5%`, Android ANR `> 0.47%`, API `5xx > 1%`, p95 `> 800 ms`, or OTP/payment webhook failures spike; preserve `app-release-1.1.4-build10.aab.bak` & Render previous deploy hash for immediate rollback.
