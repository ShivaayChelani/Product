# PalSafar Final Release Readiness Report (Master Production Update — v1.1.5)

**Audit & Hardening Completed:** 2026-12-22  
**Workspace:** `d:\PalSafar` (branch `main`, recoverable backups preserved in brain scratch `checkpoint_phase2_pre`, including `app-release.aab.bak` & `app-release-1.1.4-build10.aab.bak`)

---

## 1. Master Update Release Verdicts

### 1. PRODUCTION UPDATE READY — ANDROID *(Internal Testing Track Only)*
- **Status:** **READY FOR GOOGLE PLAY INTERNAL TESTING TRACK** (`com.palsasafar` `1.1.5`, `versionCode 11`).
- **Basis:** All **`2,852` automated tests (`0` failures)** pass after the final v1.1.5 performance, telemetry, upgrade, offline sync, and security edits (including `53/53` PostgreSQL `18.6` + PostGIS `3.6.2` integration files and `2/2` E2E files), `admin/` has `0` production advisories, root & backend critical CVEs are eliminated, live-user `1.1.x -> 1.1.5` AsyncStorage hydration passes regression checks, and the rebuilt signed `app-release.aab` (**`51,189,423` bytes**, SHA-256 `1C003DC0BE4935E25F01E5D821387B3DA3EF4F3EE703C84A24D46FE0BCB96F39`) verified cleanly via `jarsigner -verify` and merged release manifest inspection (`versionCode="11"`, `versionName="1.1.5"`, `allowBackup="false"`, `cleartextTrafficPermitted="false"`).
- **Android Public Production Hold:** Not yet promoted to Public Production — see Section 2 Blockers (`1` Play Billing / India User Choice Billing native integration for digital plans, `2` physical Android clean + upgrade install test, `3` live Render env & Brevo/Razorpay smoke check).

### 2. PRODUCTION UPDATE READY — iOS
- **Status:** **NOT READY** (see Section 2 Blockers: native StoreKit 2 SDK not yet linked pending approval, and macOS Xcode archive / TestFlight verification is `NOT VERIFIED` on Windows 11).

### 3. NOT READY — Exact Unresolved Blockers
1. **Google Play Digital Payments Policy (Android Public Production Blocker):** `RazorpayCheckoutScreen.tsx` currently handles consumer digital plans without native Google Play Billing co-existence / India Alternative Billing API wiring (`react-native-iap` / Play Billing Library v7 awaiting explicit approval before native SDK installation).
2. **Apple StoreKit 2 Native SDK Linking (`Guideline 3.1.1` — iOS Blocker):** External Razorpay WebView is safely blocked on iOS (`src/services/iapBilling.ts`), and backend ES256/`x5c`/Root-G3 JWS verification + Apple V2 webhooks are complete (`iap.service.ts`), **but** native StoreKit 2 package installation awaits approval (unless `VENDOR`/`CREATOR` are configured strictly as off-app SaaS per `3.1.3(f)`).
3. **Physical Hardware & Clean/Upgrade Smoke Run (`NOT VERIFIED`):** `0` Android ADB devices/emulators and no iPhone hardware attached locally — real-device install + `1.1.4 -> 1.1.5` upgrade verification is required via Internal Testing / TestFlight before public promotion.
4. **macOS Xcode Archive & CocoaPods Build (`NOT VERIFIED`):** Windows 11 workstation cannot run `pod install` or `xcodebuild archive`; must execute on macOS / `.github/workflows/ios-release.yml` with Apple Distribution signing & `IOS_TEAM_ID`.
5. **Live Render Environment & Webhook Smoke Verification (`NOT VERIFIED`):** Live Render secrets (`BREVO_API_KEY`, `BREVO_*_TEMPLATE_ID`, `SENTRY_DSN`, `CLOUDINARY_*`, `RAZORPAY_*`, `GOOGLE_PLAY_*`, `APPLE_IAP_*`, `GOOGLE_MAPS_API_KEY`) are managed remotely and excluded locally; run `npm run validate:env --profile=production` on Render before public promotion.

---

## 2. Exact Native Billing Implementation Plan (Awaiting Approval Before SDK Installation)

No native IAP packages have been installed yet (`react-native-iap`, BillingClient, or StoreKit). Upon your approval, the exact Phase 3 native billing integration plan is:

1. **Product Classification Under Apple Guideline 3.1.1 & Google Play Payments Policy:**
   - **Must Use Native Store Billing (`APPLE_IAP` on iOS, `GOOGLE_PLAY` on Android — or Google Play User Choice Billing in India with Play Billing co-existence):**
     - `USER_PREMIUM` (`user-premium`: ad-free experience, premium UI/features).
     - `CREATOR` (`creator-pro`: creator analytics, upload quota, badge — digital app entitlement).
     - `VENDOR` (`vendor-starter`, `vendor-growth`, `vendor-unlimited`: in-app map promotion, analytics, offer/moment quotas — in-app digital service visibility unless handled strictly off-app via `3.1.3(f)` SaaS companion rules with zero in-app purchase prompts).
   - **Exempt Physical/Offline Travel Services (May keep deep links / external booking):** Ride-hailing redirects (`uber`, `ola`, `rapido`, `blusmart`) and offline merchant coupon/PalPoints redemptions.
2. **Mobile Native SDK Additions (Requires Approval & Rebuild):**
   - Install `react-native-iap` (StoreKit 2 on iOS + Google Play Billing Library v7 on Android) OR implement platform-specific native modules.
   - Update `src/services/iapBilling.ts` to:
     - Fetch localized SKUs (`googleProductIdMonthly`/`Yearly`, `appleProductIdMonthly`/`Yearly`) matching backend `SubscriptionPlan`.
     - Trigger native StoreKit sheet (`ios`) or Play Billing flow (`android`), finish transaction ONLY after `POST /api/v1/monetization/iap/verify` returns `200`, and wire a `"Restore Purchases"` button to `POST /api/v1/monetization/iap/restore`.
     - *(Optional Alternative for Vendor/Creator B2B plans on iOS)*: Keep `VENDOR`/`CREATOR` as web-subscribed B2B plans per Apple `3.1.3(f)` ("Reader/Companion" rules: hide purchase buttons, pricing tiers, and external links inside the iOS app completely).
     - *(Optional India Play Alternative Billing)*: Enroll in Play Console India User Choice Billing, expose Play Billing alongside Razorpay in the store's mandatory choice sheet, and report external tokens to Google Play `ExternalTransactions` API within 24 hours.
3. **Store Console & Backend Credentials Required Before Go-Live:**
   - App Store Connect: Create subscription products matching `appleProductIdMonthly`/`Yearly`, configure App Store Server Notifications V2 URL -> `https://palsafar-api-fh7i.onrender.com/api/v1/monetization/iap/apple/notifications`, set `APPLE_IAP_ISSUER_ID`, `APPLE_IAP_KEY_ID`, `APPLE_IAP_PRIVATE_KEY`, `APPLE_IAP_BUNDLE_ID=com.palsasafar`.
   - Google Play Console: Link service account (`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`), enable RTDN Pub/Sub push -> `https://palsafar-api-fh7i.onrender.com/api/v1/monetization/iap/google/notifications?token=<GOOGLE_PLAY_RTDN_TOKEN>`, set `GOOGLE_PLAY_RTDN_TOKEN`.

---

## 3. Master Verification Evidence Summary (Post-Final-Edit)

| Target | Checks Executed | Measured Result |
| :--- | :--- | :--- |
| **Backend (`server/`)** | `typecheck` · `lint` · `test:unit` (`108` files / `1,060` tests) · `test:integration` (`53` files / `547` tests) · `test:e2e` (`2` files / `37` tests) · `build` | **PASS (`1,644` backend tests, `0` failures)** |
| **PostgreSQL Migrations** | `npx prisma validate` · `prisma migrate deploy` (`25` migrations) + rollback tx test on isolated DB | **PASS** |
| **Mobile (`src/`)** | `tsc --noEmit` · `eslint` · `jest` (`131` suites / `1,114` tests) | **PASS** |
| **Admin (`admin/`)** | `typecheck` · `lint` (`--max-warnings 0`) · `vitest` (`15` files / `94` tests) · `next build` (`58` routes) | **PASS** |
| **Dependency Audits (`--omit=dev`)** | Root `23` (`0` crit, `9` high, `14` mod) · Server `14` (`0` crit, `5` high, `9` mod) · Admin **`0`** | **REMEDIATED** (`xlsx` removed everywhere; remaining high/mod are build/CLI/breaking major transitives documented in Security Report) |
| **Android Signed `.aab`** | `:app:bundleRelease` · `jarsigner -verify` · manifest inspection | **PASS** (`51,189,423` bytes, `com.palsasafar` `1.1.5` / `11`) |
| **Local Performance Bench** | `perf-bench.ts` before/after across `6` API routes + canonical ops on local PostgreSQL `18.6` | **PASS** (`/places` `491.3 rps` / `37.31 ms` p95; `/trips/plan` `15/15` `201`s) |
| **Physical Android Device / macOS Xcode / Live Render Env** | Real hardware runs & live third-party secrets | **NOT VERIFIED** (no attached Android device, Windows host, local dev `.env`) |

---

## 4. Staged Rollout, Monitoring SLA & Rollback Playbook

- **Rollout Cadence:** Internal Testing track soak (24–48h on physical low/mid/high-end Android devices testing fresh + `1.1.4 -> 1.1.5` upgrade) → Production staged rollout at **`5% -> 20% -> 50% -> 100%`**.
- **Alert Thresholds (Halt Rollout Immediately If Breached):** Crash-free sessions `< 99.5%`, Android ANR rate `> 0.47%`, API `5xx > 1%`, API p95 latency `> 800 ms`, OTP verification failures, or Razorpay/IAP webhook errors.
- **Rollback:** Halt Play Console staged rollout immediately (`1.1.4 (10)` backup preserved at `app-release-1.1.4-build10.aab.bak`); toggle Render service deploy rollback or runtime safety flags (`adsConfig.killSwitch`, `PLACES_PUBLIC_VERIFIED_ONLY`) with zero destructive DB down-migrations.
