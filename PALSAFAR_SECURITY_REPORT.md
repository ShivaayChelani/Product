# PalSafar Security Audit, Dependency Closure & Remediation Report (Master Update v1.1.5)

**Audit Date:** 2026-12-22  
**Standards:** OWASP API Security Top 10 (2023) & OWASP MASVS

---

## 1. Phase 1 P0/P1 Vulnerabilities — Independently Retested in Phase 2

Every Phase 1 security fix was re-inspected in source code and covered by automated unit & PostgreSQL integration regressions. Six Phase 1 fixes that previously relied only on static/build checks now have dedicated executable unit tests in `server/src/__tests__/phase2-security-regressions.unit.test.ts` and `src/__tests__/securityAndHardening.test.ts`:

| ID | Severity | Vulnerability & Fix | Phase 2 Independent Test Proof |
| :--- | :--- | :--- | :--- |
| **SEC-01** | **P0** | Email verification OTP bypass (`verifyRegisterEmail` for already-verified users + atomic `deleteMany`). | `production-security-hardening.unit.test.ts` + live PG integration (`auth-account.test.ts`) — **PASS** |
| **SEC-02** | **P1** | Vendor `linkedSpotIds` IDOR mass-assignment removal. | `production-security-hardening.unit.test.ts` — **PASS** |
| **SEC-03** | **P1** | PalPoints Partner `vendorCode` leak & vendor self-redemption block. | `production-security-hardening.unit.test.ts` — **PASS** |
| **SEC-04** | **P1** | Account-deletion OTP namespace (`delete-acct:<email>`), rate limiter, and social OTP-only deletion. | `production-security-hardening.unit.test.ts` + `auth-account.test.ts` — **PASS** |
| **SEC-05** | **P1** | Admin Database Explorer PII/secret masking (`vendorCode`, `email`, `password`, `rawPayload`, `providerSignature`). | **New Phase 2 test** in `phase2-security-regressions.unit.test.ts` — **PASS** |
| **SEC-06** | **P1** | Coupon 100%-discount `$transaction` atomicity & `usedCount < usageLimit` race guard; admin `includeRawPayload` RBAC. | **New Phase 2 test** in `phase2-security-regressions.unit.test.ts` + `monetization.integration.test.ts` (`34` tests) — **PASS** |
| **SEC-07** | **P1** | Redemption refund `SELECT ... FOR UPDATE` row lock & conditional vendor clawback. | **New Phase 2 test** in `phase2-security-regressions.unit.test.ts` + `redemptions.test.ts` — **PASS** |
| **SEC-08** | **P1** | SSRF protection (`::ffff:`, NAT64 `64:ff9b::`, `2002::`, DNS rebinding checks) preserving public IPs. | `production-security-hardening.unit.test.ts` + `safe-fetch-url.unit.test.ts` — **PASS** |
| **SEC-09** | **P1** | `listBlocks` email anonymization & `revokeOtherSessions` SHA-256 refresh token lookup. | `production-security-hardening.unit.test.ts` — **PASS** |
| **SEC-10** | **P1** | Admin HTML print report stored-XSS neutralization (`escapeHtml()`). | `admin/src/lib/securityHardening.test.ts` — **PASS** |
| **SEC-11** | **P1** | CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) neutralization in server & admin exports. | **New Phase 2 test** in `phase2-security-regressions.unit.test.ts` + `admin/src/lib/securityHardening.test.ts` — **PASS** |
| **SEC-12** | **P1** | Admin `/api/proxy/[...path]` traversal, `Origin` CSRF check, `/health/ready` `503` on DB/shutdown, `revenueAnalytics` parameterized `city` filter. | **New Phase 2 tests** in `phase2-security-regressions.unit.test.ts` + `admin/src/lib/securityHardening.test.ts` — **PASS** |
| **SEC-13** | **P1** | Mobile `RazorpayCheckoutScreen` `safeInlineJson` script/HTML breakout escaping, `BillingHistoryScreen` `encodeURIComponent`, deep-link & push allowlists, `apiClient` concurrency/epoch safety. | **Extended Phase 2 tests** in `src/__tests__/securityAndHardening.test.ts` (`6` security tests, `16` total with monetization UI) — **PASS** |
| **SEC-14 / 15** | **P2** | Scoped rate limits, Pino/Sentry redaction, GPS & boot `__DEV__` telemetry gating (`LocationContext`, `MapScreen`, `SpotDetailScreen`, `App.tsx`), unsafe `<a href>` scheme filtering, bounded `MemoryCache` (`5,000` entries). | Jest/Vitest/lint/tsc/audit — **PASS** |

---

## 2. Phase 2 Security Enhancements Implemented (`iap.service.ts` & Mobile Compliance Gate)

- **SEC-16 (P1 Fixed): Unverified Apple `signedTransactionInfo` JWS Payload in `server/src/modules/monetization/iap.service.ts`:**
  - *Previous Gap:* `verifyApple()` called Apple's App Store Server API and returned raw JSON without verifying the JWS `x5c` certificate chain, signature, `bundleId`, `productId`, `revocationDate`, `expiresDate`, or `Sandbox` vs `Production` environment mismatch; `verifyAndActivate` restricted IAP to `USER_PREMIUM` only and lacked cross-account replay enforcement on verified transaction IDs, restore, or App Store Server V2 / Play RTDN webhooks.
  - *Fix:* Implemented `verifyAppleSignedJws()` using Node `crypto.X509Certificate` chain verification + ES256 (`ieee-p1363`) verification + Apple Root CA G3 SHA-256 fingerprint pin (`APPLE_ROOT_CA_G3_SHA256`), enforced `bundleId`, `productId`, `revocationDate`, `expiresDate`, environment mismatch, `VENDOR`/`CREATOR` approval checks, `POST /iap/restore`, `POST /subscriptions/:id/cancel`, and webhook handlers (`/iap/apple/notifications`, `/iap/google/notifications`).
  - *Test:* `server/src/__tests__/iap-hardening.unit.test.ts` (`4` suites passing).
- **SEC-17 (Store Policy Fixed on iOS): Platform Payment Compliance Guard (`src/services/iapBilling.ts`):**
  - Prevented iOS builds from opening `RazorpayCheckoutScreen` WebView for in-app digital subscriptions (`USER_PREMIUM`, `CREATOR`, `VENDOR`) per Apple App Review Guideline 3.1.1. Native StoreKit SDK & Google Play Billing SDK wiring remain pending user approval (see Native Billing Plan in `PALSAFAR_FINAL_RELEASE_REPORT.md`).

---

## 3. Production Dependency Security Audit (`npm audit --omit=dev --json`)

### Summary Counts (Phase 1 → Phase 2)

| Workspace | Phase 1 Baseline | Phase 2 Verified Result | Actions Taken |
| :--- | :--- | :--- | :--- |
| **`admin/`** | `1` (`1 high`: `xlsx@0.18.5`) | **`0` (`0` crit, `0` high, `0` mod)** | Uninstalled `xlsx@0.18.5` (`GHSA-4r6h-8v6p-xvw6` Prototype Pollution, `GHSA-5pgg-2g8v-p4x9` ReDoS); migrated to `read-excel-file` + `write-excel-file`. |
| **`server/`** | `16` (`9 mod, 7 high, 0 crit`) | **`14` (`9 mod, 5 high, 0 crit`)** | Uninstalled `xlsx@0.18.5` (migrated `riddles-import.ts` to `read-excel-file`), upgraded `nodemailer` `9.1.1 → 10.6.10`, ran non-breaking `npm audit fix --legacy-peer-deps`. |
| **Root Mobile (`package.json`)** | `37` (`0 low, 17 mod, 18 high, 2 crit`) | **`23` (`0 low, 14 mod, 9 high, 0 crit`)** | Ran non-breaking `npm audit fix --legacy-peer-deps`: eliminated **both criticals** (`shell-quote`, `websocket-driver`) and 12 other advisories (`zod`, `undici`, `ws`, `@xmldom/xmldom`, `brace-expansion`, `decode-uri-component`, `@react-navigation/core`, `terser`). |

### Detailed Inventory of Remaining Production Advisories (`server/` = 14, Root = 23, `admin/` = 0)

#### Backend (`server/` — 14 remaining: 5 high, 9 moderate, 0 critical)

| Package | Severity | Vulnerable Range | Relationship | Advisories | Reachability in PalSafar Runtime | Patched Upgrade & Technical Reason Deferred |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `zod` | **high** | `<4.6.6` (installed `3.24.3`) | Direct prod dep | `GHSA-mrhx-c7xc-m3w5` (memory exhaustion on oversized constrained collections) | **Limited / Mitigated:** Express `app.use(express.json({ limit: '1mb' }))` caps incoming request payloads; most schemas bound array/string sizes. | Requires major breaking jump to `zod@4.6.7` (`--force` avoided per non-breaking rule; Zod v4 alters schema methods/types across `~30` server validation files). Schedule coordinated Zod v4 migration. |
| `prisma` / `@prisma/config` / `deepmerge-ts` / `effect` | **high** | `prisma` CLI `6.x` → `@prisma/config` → `deepmerge-ts <8.0.0`, `effect <=3.22.0` | Direct/transitive (`prisma` in `dependencies`) | `GHSA-ggr8-5vv4-36mx`, `GHSA-7589-6fvf-x4pw` | **Not reachable in HTTP runtime:** `@prisma/config`, `deepmerge-ts`, and `effect` execute only in `prisma` CLI build/migration commands (`prisma generate` / `prisma migrate deploy`), not inside Express request handling (`@prisma/client`). | Requires moving `prisma` CLI to `devDependencies` (if Render build installs devDeps) or upgrading Prisma v6 → v8 breaking major. |
| `googleapis` / `googleapis-common` / `gaxios` / `uuid` | **moderate** | `googleapis <=149.0.0`, `uuid <11.1.1` | Direct prod dep (`googleapis@148`) | `GHSA-w5hq-g745-h8pq` (buffer bounds check when custom `buf` supplied to UUID v3/v5/v6) | **Not reachable:** Used only for Google Play AndroidPublisher v3 REST client (`iap.service.ts`), not custom UUID buffer generation. | Fix requires breaking jump `googleapis@191.0.0`. |
| `swagger-jsdoc` / `glob` / `rimraf` / `minimatch` / `google-gax` | **moderate** | `glob <=14.0.5`, `minimatch <=11.0.7` | Direct (`swagger-jsdoc`) & transitive (`@google-cloud/firestore-api` → `google-gax`) | `GHSA-3g3m-2fjr-6pw4`, `GHSA-c6wh-w8c3-cv3g`, `GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4` | **Not reachable in untrusted user input:** `swagger-jsdoc` reads static server source globs once at boot in non-prod/docs mode. | No non-breaking upstream patch in `swagger-jsdoc@6.x` / `google-gax@5.0.x`. |

#### Root Mobile (`package.json` — 23 remaining: 9 high, 14 moderate, 0 critical)

| Package Chain | Severity | Relationship | Advisories | Reachability in Mobile Runtime | Reason Deferred |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `@react-native-firebase/{app,analytics,auth,messaging}@25.1.0` → `firebase` → `@firebase/firestore*` → `@grpc/grpc-js <=1.13.5` | **high** (7 chain entries) | Direct RN native wrapper + transitive Node web SDK metadata | `GHSA-m9gg-hp2v-232j`, `GHSA-f596-whhp-79r4` (`@grpc/grpc-js` authContext/error handling) | **Not reachable in RN native Android/iOS runtime:** Mobile app uses native Android/iOS Firebase SDKs, not `@firebase/firestore` Node gRPC client. | npm reports downgrade/breaking `@react-native-firebase/app@20.1.0` (`--force`). Unsafe to downgrade native Firebase v25 -> v20. |
| `image-size` (`0.6.3 - 2.0.2`) | **high** | Transitive build/CLI asset helper | `GHSA-5p2g-fcmc-qvqq`, `GHSA-w3rx-r6r6-pgpr` (DoS loops on JXL/HEIF/ICNS headers) | **Build/dev tooling only:** Not executed on untrusted uploads at mobile runtime (server uses `sharp` / magic-byte checks). | Grouped under RN build tooling lock constraints; monitor upstream RN CLI release. |
| `react-native-svg` (`>=10.1.0`) → `css-select` / `css-what` | **moderate** (3 entries) | Direct dep (`react-native-svg@^15.15.5`) | `GHSA-4x64-245j-54h4`, `GHSA-2xp8-p559-r942`, `GHSA-9j36-46c5-8qff` | **Not reachable for user-supplied CSS:** Renders static bundled SVG icons/UI only. | Audit suggests downgrading to `react-native-svg@10.0.0` (breaking downgrade). |
| `react-native@0.81.5` → `@react-native/{codegen,community-cli-plugin,dev-middleware}` / `babel-jest` / `babel-plugin-istanbul` / `chromium-edge-launcher` / `glob` / `rimraf` / `test-exclude` | **moderate** (11 entries) | Direct RN framework CLI/test dependencies (`react-native@0.81.5` listed in `dependencies`) | `GHSA-c6wh-w8c3-cv3g` (glob brace bypass), etc. | **Build/Metro/Jest dev-time only:** Not shipped inside Hermes release JS bundle or executed in production app runtime. | Fix requires upgrading `react-native` `0.81.5 → 0.89.1` (major RN native/Android/iOS upgrade). |
