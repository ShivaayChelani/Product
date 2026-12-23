# PalSafar Production Audit Report (Master Production Update — v1.1.5)

**Audit Date:** 2026-12-22  
**Repository:** `d:\PalSafar` (Branch: `main`, Head at Checkpoint: `1c11e25` + Phase 1, Phase 2 & Master Update v1.1.5 hardening/optimizations)  
**Overall Release Status:** See **three separate track verdicts** in [PALSAFAR_FINAL_RELEASE_REPORT.md](file:///d:/PalSafar/PALSAFAR_FINAL_RELEASE_REPORT.md).

---

## 1. Executive Summary & Architecture Overview

PalSafar is a multi-surface travel discovery and local commerce monorepo consisting of three tightly coupled applications:

1. **Mobile Client (`src/`, `App.tsx`, `android/`, `ios/`)**: React Native `0.81.5` (`React 19.1.0`, TypeScript `~5.9.2`, Hermes enabled, New Architecture enabled on Android via `newArchEnabled=true`, `RCTNewArchEnabled = false` on iOS), `com.palsasafar`, `APP_VERSION = 1.1.5`, Android `versionCode = 11` (`compileSdk 36`, `targetSdk 36`, `minSdk 24`), iOS `MARKETING_VERSION = 1.1.5` / `CURRENT_PROJECT_VERSION = 8`.
2. **Backend API (`server/`)**: Node.js + Express + Zod + Prisma (`v6.19.3`) + PostgreSQL/PostGIS (`palsafar-api`), deployed on Render (`https://palsafar-api-fh7i.onrender.com`), integrating Brevo transactional email (v3 HTTPS API primary, SMTP fallback), Cloudinary uploads, Firebase Messaging/Auth, Razorpay payments, Google Routes + OSRM routing, Google Play / Apple IAP verification, and optional Redis.
3. **Admin Dashboard (`admin/`)**: Next.js `16.5.3` App Router dashboard (`admin@0.1.0`, Turbopack, `58` compiled routes), authenticated via HttpOnly cookies (`ps_admin_token`, `ps_admin_refresh`) proxied through `/api/proxy/[...path]` to the backend API and deployed to Vercel.

```mermaid
flowchart LR
    Mobile["React Native Mobile App\n(Leaflet 1.9.4 + OSM + Hermes)"] -->|HTTPS JSON + JWT| API["Node.js / Express API\n(server/ on Render)"]
    Admin["Next.js Admin Dashboard\n(admin/ on Vercel)"] -->|HttpOnly Cookie Proxy| API
    API -->|Prisma ORM| PG[("PostgreSQL 18 + PostGIS")]
    API -.->|Optional Cache/RateLimit| Redis[("Redis")]
    API -->|HTTPS v3 API / SMTP| Brevo["Brevo Email"]
    API -->|Media Uploads| Cloud["Cloudinary"]
    API -->|Razorpay WebView + Webhook| Rzp["Razorpay"]
    API -->|RTDN / App Store API| Stores["Google Play & Apple IAP"]
    API -->|Push + ID Tokens| Firebase["Firebase / FCM"]
    Mobile -->|Tiles| OSM["OpenStreetMap Tiles"]
    API -->|/routing/directions| Routing["Google Routes -> OSRM Fallback"]
```

---

## 2. Phase 2 Closure Summary vs. Phase 1 Gaps

| Phase 1 Open Blocker / Gap | Phase 2 Action Taken | Verified Current State |
| :--- | :--- | :--- |
| **`server` Integration & E2E Tests `NOT VERIFIED`** | Fixed serial shared-vendor state pollution in `collaborations.test.ts` and `vendor-listing-visibility.test.ts`; executed full PostgreSQL `18.6` + PostGIS `3.6.2` suites + isolated `prisma migrate deploy` across all `25` migrations. | **CLOSED:** `53/53` integration files (`547` tests) + `2/2` E2E files (`37` tests) + migration/rollback check **PASSED**. |
| **`xlsx@0.18.5` High Advisory (`admin/` & `server/`)** | Completely uninstalled `xlsx` and migrated `admin/src/lib/placeImport.ts` & `server/src/modules/riddles/riddles-import.ts` to `read-excel-file` + `write-excel-file`, with legacy `.xls` rejection. | **CLOSED:** `admin` now has **0 production advisories**; `xlsx` removed from both `server/` and `admin/` lockfiles. |
| **Dependency Advisories (`37` root, `16` server, `1` admin)** | Ran non-breaking `npm audit fix` (root & server), upgraded `server` `nodemailer` `9.1.1` → `10.6.10`, audited every remaining CVE/GHSA advisory. | **REDUCED:** Root `37 → 23` (`0` crit, `9` high), Server `16 → 14` (`0` crit, `5` high — Prisma CLI/Zod breaking only), Admin `1 → 0`. |
| **Apple & Google Digital Payment Compliance** | Hardened `server/src/modules/monetization/iap.service.ts` with ES256 `x5c` + Root CA G3 JWS validation, `VENDOR`/`CREATOR`/`USER_PREMIUM` audience support, `/iap/restore`, `/subscriptions/:id/cancel`, and Apple V2 / Google RTDN webhooks. Gated iOS checkout via `src/services/iapBilling.ts` so iOS never opens Razorpay WebView for digital plans. | **PARTIALLY CLOSED (Native SDK Approval Pending):** Store policy risk on iOS WebView is blocked, **but** native StoreKit (`react-native-iap`) & Play Billing native SDKs require explicit approval before installation. |
| **Unused iOS `Always` Location Permission** | Verified `src/context/LocationContext.tsx` only calls `Geolocation.requestAuthorization('whenInUse')`; removed unused `NSLocationAlwaysAndWhenInUseUsageDescription` from `ios/PalSafar/Info.plist`. | **CLOSED.** |
| **`GOOGLE_MAPS_API_KEY` Obsolete Check** | Audited all usages (`directions.service.ts` + `reverseGeocode.ts`). Confirmed actively used as primary routing/geocoding provider with graceful OSRM/OSM fallback when unset. | **VERIFIED ACTIVE (Optional with Fallback).** |
| **Local Perf / Throughput Baselines `NOT VERIFIED`** | Measured API latencies and canonical micro-benchmarks against PostgreSQL 18.6 + PostGIS (`localhost:5432/palsafar_test`) using `perf-bench.ts`. | **CLOSED (Isolated Local):** Measured all 6 endpoints cleanly (`588 rps` health, `557 rps` PostGIS nearby, `30.1 rps` AI trip plan `201`). Physical device & prod traffic remain `NOT VERIFIED`. |
| **Phase 1 Fixes Missing Dedicated Unit Tests** | Added `server/src/__tests__/phase2-security-regressions.unit.test.ts` and `iap-hardening.unit.test.ts`, plus extended `src/__tests__/securityAndHardening.test.ts`. | **CLOSED:** Independent tests pass for `/health/ready`, `database-explorer`, CSV formulas, `revenueAnalytics`, coupon `usageLimit` rollback, `redemptions` `FOR UPDATE` clawback, Razorpay HTML escaping, and iOS checkout block. |

---

## 3. Domain & Subsystem Status Matrix

| Subsystem | Status | Notes & Evidence |
| :--- | :--- | :--- |
| **Authentication, OTP & Sessions** | **VERIFIED** | OTP bypass fixed, `delete-acct:` isolated, refresh concurrency coalesced (`authEpoch`), PostgreSQL auth integration tests (`apple-auth`, `google-auth`, `auth-account`) pass. |
| **Authorization, IDOR & Privacy** | **VERIFIED** | `linkedSpotIds` stripped, `vendorCode` & `listBlocks` emails masked, `database-explorer` redacted, push screen targets & deep links allowlisted. |
| **Monetization & IAP Backend** | **VERIFIED (API/Logic)** | Coupon concurrency, `FOR UPDATE` clawback, Apple ES256 `x5c` JWS + RTDN/Apple V2 webhooks & restore verified via unit tests and DB E2E tests (`monetization.integration.test.ts`: `34/34`). |
| **Android & iOS Native Billing UI** | **BLOCKED FOR PUBLIC LAUNCH** | iOS Razorpay WebView blocked under 3.1.1; native StoreKit + Google Play Billing client packages require approval & Play/App Store Connect product setup before public release. |
| **CI/CD & Production Env Governance** | **VERIFIED (Repo Config)** | `ci.yml`, `deploy.yml`, `server-ci.yml`, `render.yaml`, and `validate-production-env.ts` aligned (Render/Vercel live secret values remain `NOT VERIFIED` from workstation). |
| **Android Build Artifact** | **VERIFIED (Rebuilt 1.1.5 Bundle)** | Rebuilt signed `app-release.aab` (`51,189,423` bytes, `com.palsasafar` `1.1.5` / `versionCode 11`, SHA-256 `1C003DC0BE4935E25F01E5D821387B3DA3EF4F3EE703C84A24D46FE0BCB96F39`, `jarsigner` verified). Live device smoke install `NOT VERIFIED` (`0` ADB devices). |
| **iOS Xcode Archive & Device Run** | **NOT VERIFIED** | Built/tested on Windows 11; requires macOS Xcode archive, CocoaPods, distribution certs, and TestFlight run. |
