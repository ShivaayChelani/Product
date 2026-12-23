# PalSafar Test & Verification Report (Master Update v1.1.5 Final Rerun)

**Report Date:** 2026-12-22  
**All checks below were genuinely re-executed after the final v1.1.5 source, optimization, and version edits.**

---

## 1. Automated Test & Build Scorecard

| Workspace | Check | Command Executed | Measured Outcome | Scope & Counts |
| :--- | :--- | :--- | :--- | :--- |
| **Backend (`server/`)** | Prisma Schema Validation | `npx prisma validate` | **PASS** | Schema valid (`25` migrations) |
| **Backend (`server/`)** | Isolated Migration Deploy & Rollback | `npx prisma migrate deploy` + rollback tx test on `palsafar_migration_test` | **PASS** | `25/25` migrations applied cleanly; rollback left `0` rows |
| **Backend (`server/`)** | TypeScript Check | `cd server && npm run typecheck` | **PASS** | `prisma generate && tsc --noEmit -p tsconfig.json` (`0` errors) |
| **Backend (`server/`)** | ESLint | `cd server && npm run lint` | **PASS** | `eslint src --ext .ts` (`0` errors) |
| **Backend (`server/`)** | Unit Suite (Vitest) | `cd server && npm run test:unit` | **PASS** | **`108` files passed, `1,060` tests passed (`25.02s`)** |
| **Backend (`server/`)** | PostgreSQL `18.6` + PostGIS `3.6.2` Integration Suite | `cd server && npm run test:integration` | **PASS** | **`53` files passed, `547` tests passed (`332.87s`)** (`0` failures) |
| **Backend (`server/`)** | PostgreSQL + PostGIS E2E Suite | `cd server && npm run test:e2e` | **PASS** | **`2` files passed, `37` tests passed (`22.09s`)** (`0` failures) |
| **Backend (`server/`)** | Production Build | `cd server && npm run build` | **PASS** | `tsc --project tsconfig.build.json && prisma generate` |
| **Mobile (`src/`)** | TypeScript Check | `npx tsc --noEmit` | **PASS** | `0` errors |
| **Mobile (`src/`)** | ESLint | `npx eslint src/ App.tsx --quiet` | **PASS** | `0` errors |
| **Mobile (`src/`)** | Jest Test Suite | `npx jest --silent` | **PASS** | **`131` suites passed, `1,114` tests passed (`19.612s`)** |
| **Admin (`admin/`)** | TypeScript Check | `cd admin && npm run typecheck` | **PASS** | `0` errors |
| **Admin (`admin/`)** | ESLint | `cd admin && npm run lint` | **PASS** | `--max-warnings 0` (`0` errors, `0` warnings) |
| **Admin (`admin/`)** | Vitest Suite | `cd admin && npm test` | **PASS** | **`15` files passed, `94` tests passed (`3.77s`)** |
| **Admin (`admin/`)** | Production Build | `cd admin && npm run build` | **PASS** | Next.js `16.5.3` Turbopack, `58/58` routes |
| **Android Release** | Signed App Bundle | `.\android\gradlew.bat -p android :app:bundleRelease --no-daemon --console=plain` | **PASS** | `app-release.aab` v1.1.5 (`11`) (`51,189,423` bytes), `jarsigner -verify` **`jar verified.`** |

**Total Automated Tests Executed & Passed Across Monorepo:**  
`1,060` (backend unit) + `547` (PostgreSQL integration) + `37` (PostgreSQL E2E) + `1,114` (mobile Jest) + `94` (admin Vitest) = **`2,852` passing tests, `0` failures, `0` skipped.**

---

## 2. Phase 2 Regression Suites Added & Executed

1. **`server/src/__tests__/iap-hardening.unit.test.ts` (`4` tests — PASSED):**
   - Runtime ES256 X.509 `x5c` certificate chain + JWS verification, wrong-algorithm rejection, tampered payload rejection, and unpinned root CA rejection.
   - Rejects revoked (`revocationDate`), Sandbox receipts on `production`, wrong `bundleId`, and cross-account transaction replay (`409`).
   - Validates approved `VENDOR` IAP activation with exact store `expiresDate`, blocks unapproved `PENDING` vendor accounts (`403`).
   - Verifies signed Apple `REFUND` notifications and Google Play RTDN `REVOKED (12)` notifications with `USER_PREMIUM` and `VENDOR` side-effect synchronization.
2. **`server/src/__tests__/phase2-security-regressions.unit.test.ts` (`6` tests — PASSED):**
   - `/health/ready` returns `503` when DB readiness fails or server is shutting down, and `200` when ready.
   - `databaseExplorerService.getTableRecords('vendors', ...)` masks `vendorCode`, `email`, `password`, `rawPayload`, and `providerSignature`.
   - `reportsService` & `redemptionsService` CSV exports neutralize `=cmd`, `+`, `-`, `@` formulas.
   - `revenueAnalyticsService.getDashboard` keeps SQL parameters cleanly parameterized against crafted `city` strings.
   - `paymentsService.createRazorpayOrder` aborts 100%-coupon checkout inside `$transaction` when `coupon.updateMany` matches `0` rows (preventing invoice/race leakage).
   - `redemptionsService.refund` locks vendor wallet via `SELECT ... FOR UPDATE` and aborts if balance is insufficient for clawback.
3. **`src/__tests__/securityAndHardening.test.ts` (`+2` new Phase 2 tests, `6` total — PASSED):**
   - Blocks iOS external Razorpay WebView checkout via `ensurePlatformCheckoutAllowed` per Guideline 3.1.1.
   - Verifies `\u003c` JSON escaping in `RazorpayCheckoutScreen.tsx` and `encodeURIComponent(invoiceId)` in `BillingHistoryScreen.tsx`.
4. **`server/src/__tests__/master-update-cache.unit.test.ts` (`4` tests — PASSED):**
   - Verifies `MemoryCache` `MAX_ENTRIES = 5000` cap, expired-first pruning, `places:list` caching for anonymous public traffic, bypass for admin/authenticated viewers, and full `places:` invalidation (`places:list`, `places:nearby`, `places:map`, `places:recommendations`) on `PLACE_DELETED`.
5. **`src/__tests__/master-update-upgrade.test.ts` (`5` tests — PASSED):**
   - Verifies `1.1.5` version alignment across `package.json`, `monitoringConfig.ts`, `android/app/build.gradle` (`versionCode 11`), and `ios/PalSafar.xcodeproj/project.pbxproj` (`CURRENT_PROJECT_VERSION = 8`), legacy `1.1.x` `AsyncStorage` hydration & corruption safety, `syncService` offline `401`/recovery retention vs. permanent `404` drop, and component-level iOS WebView block in `RazorpayCheckoutScreen.tsx`.

---

## 3. Checks Explicitly Classified as `NOT VERIFIED`

| Area | Why Not Executed | Required to Verify |
| :--- | :--- | :--- |
| **Physical Android Device Smoke Run** | `adb devices` reported `0` attached physical devices/emulators during verification. | Attach a physical Android device (or Play Internal Testing tester device) and verify cold launch, OTP flow, Mapbox/Leaflet rendering, GPS checkpoints, uploads, Razorpay checkout, push delivery, and deletion end-to-end. |
| **iOS Xcode Archive & TestFlight** | Execution environment is Windows 11; Xcode, CocoaPods, and Apple Distribution certificates are unavailable. | Run `pod install` + `xcodebuild archive` on macOS runner via `.github/workflows/ios-release.yml` with Apple Developer certificates and TestFlight device testing. |
| **Live Production Secrets & Third-Party Roundtrips (Brevo/Render/Razorpay/FCM/Google Maps)** | Live production secrets are stored only on Render/Vercel and excluded locally (`server/.env` lacks `BREVO_API_KEY`, `SENTRY_DSN`, `CLOUDINARY_*`, `RAZORPAY_*`, `GOOGLE_MAPS_API_KEY`, `GOOGLE_PLAY_*`, `APPLE_IAP_*`). | Run `cd server && npm run validate:env --profile=production` inside Render shell or CI release environment and trigger live sandbox/staging verification of registration/reset emails and webhooks. |
| **Native StoreKit 2 & Google Play Billing Client Purchases** | Native store billing libraries (`react-native-iap` / Play Billing) are not installed yet pending user approval. | Install approved native IAP library, configure App Store Connect & Play Console SKUs, and execute Sandbox / License Tester purchases. |
