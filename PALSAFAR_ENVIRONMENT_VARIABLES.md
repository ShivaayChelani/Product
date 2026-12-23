# PalSafar Environment Variables & Render Configuration Audit (Master Update v1.1.5)

**Audit Date:** 2026-12-22 — **CRITICAL:** Documents variable **names, purposes, active code usage, and validation status only**. No secret values are ever read from live Render/Vercel or printed here.

---

## 1. Local `.env` Audit & Render Secret Verification Status

Executing `cd d:\PalSafar\server && npx ts-node scripts/validate-production-env.ts --profile=closed-beta` against the workstation's non-production `.env` intentionally shows local `DATABASE_URL`, `DIRECT_URL`, and `JWT_SECRET` set while external service keys (`SENTRY_DSN`, `CLOUDINARY_*`, `BREVO_*`, `RAZORPAY_*`, `GOOGLE_MAPS_API_KEY`, `FIREBASE_*`, `GOOGLE_PLAY_*`, `APPLE_IAP_*`) are unset locally and managed exclusively in Render/Vercel dashboards. Live Render runtime values are therefore **NOT VERIFIED** from this workstation.

---

## 2. Backend Environment Variables (`server/` — Render Blueprint `render.yaml`)

### Boot-Required & Security Guards
| Variable | Purpose | Requirement / Status |
| :--- | :--- | :--- |
| `NODE_ENV` | Runtime mode | `production` on Render |
| `PORT` | HTTP listen port | Managed by Render (`5000` blueprint default) |
| `DATABASE_URL` | Primary PostgreSQL connection URL | **Required (Secret)** |
| `DIRECT_URL` | Unpooled PostgreSQL URL for `prisma migrate deploy` | **Required (Secret)** |
| `JWT_SECRET` | HS256 JWT secret (>= 32 chars) | **Required (Secret)** |
| `CLIENT_URL` | Allowed CORS origin & email links | **Required** (`https://admin.palsafar.in`) |
| `SYNC_CANONICAL_CREDENTIALS`, `PRUNE_EXTRA_USERS`, `SYNC_CURATED_PLACES`, `CLEANUP_NULL_ISLAND_PLACES` | Seed/prune safety flags | **MUST be `false` in production** (verified in `render.yaml`) |

### Brevo Transactional Email & OTP Delivery
| Variable | Purpose | Audit Finding |
| :--- | :--- | :--- |
| `BREVO_API_KEY` | Restricted v3 Transactional Email HTTPS API key (`443`) | Preferred over SMTP on Render; fallback key lookup works cleanly; errors masked from logs. `render.yaml` & `validate-production-env.ts` updated. |
| `BREVO_EMAIL_VERIFICATION_TEMPLATE_ID`, `BREVO_PASSWORD_RESET_TEMPLATE_ID` | Numeric Brevo template IDs (`2`, `4`) | Added to `render.yaml` & checked by `validate-production-env.ts` when `BREVO_API_KEY` is set. Live template delivery **NOT VERIFIED** locally. |
| `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` | Verified sender address & name | Required for Brevo sender domain verification. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Legacy SMTP fallback | **Optional / Omit if unused:** When `BREVO_API_KEY` succeeds via HTTPS, SMTP is skipped cleanly. Keep unset on Render if Brevo SMTP credentials aren't maintained to avoid fallback `535` logs. |

### Third-Party Services & Active Integration Audit (`GOOGLE_MAPS_API_KEY`, IAP, Monitoring)
| Variable | Active Code Path Verified? | Production Requirement & Fallback |
| :--- | :--- | :--- |
| `GOOGLE_MAPS_API_KEY` | **YES — Actively used** in `directions.service.ts` (`computeRoutes` traffic-aware ETAs) & `reverseGeocode.ts` (before Nominatim). **Not obsolete.** | Recommended for best Indian road ETA fidelity; safely falls back to OSRM / OSM Nominatim if unset. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | **YES** (`env.ts` enforces on production boot) | **Required (Secret)** |
| `SENTRY_DSN` | **YES** (`app.ts` / `config/sentry.ts`) | **Required for closed-beta/prod** |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | **YES** (`payments.service.ts`) | Required for Razorpay web/vendor payments & webhook HMAC verification. |
| `GOOGLE_PLAY_PACKAGE_NAME`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, `GOOGLE_PLAY_RTDN_TOKEN` | **YES** (`iap.service.ts`) | Added `GOOGLE_PLAY_*` to `render.yaml`. Required before enabling Android Play Billing (`POST /iap/verify`, `POST /iap/google/notifications`). |
| `APPLE_IAP_ISSUER_ID`, `APPLE_IAP_KEY_ID`, `APPLE_IAP_PRIVATE_KEY`, `APPLE_IAP_BUNDLE_ID`, `APPLE_IAP_ENV` | **YES** (`iap.service.ts`) | Added to `render.yaml`. Required before enabling iOS StoreKit purchases & App Store Server Notifications V2 (`/iap/apple/notifications`). |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET` | **YES** (`config/firebase.ts`) | Required for FCM push & Firebase token verification. |
| `GEMINI_API_KEY`, `OPENAI_API_KEY`, `REDIS_URL` | Optional feature enhancements | Gemini polishes deterministic itineraries; OpenAI powers hybrid search (`HYBRID_SEARCH_ENABLED=true`); Redis is checked by `/health/ready` when set. |
| `ANDROID_APP_CERT_FINGERPRINTS`, `IOS_TEAM_ID` | **YES** (`appLink.routes.ts`) | Required on Render for `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association`. |

---

## 3. Admin (`admin/` on Vercel) & CI/CD Secrets
- **Vercel:** `BACKEND_API_URL` / `NEXT_PUBLIC_API_URL` (`https://palsafar-api-fh7i.onrender.com/api/v1`).
- **GitHub Actions (`.github/workflows/deploy.yml`):** `RENDER_SERVICE_ID`, `RENDER_API_KEY`, `RENDER_DEPLOY_HOOK`, `VERCEL_TOKEN`.
- **Android Build Secrets (gitignored):** `android/keystore.properties`, `android/app/palsafar-release.keystore`, `android/app/google-services.json`, `ADMOB_APP_ID`.
