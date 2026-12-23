# PalSafar Performance & Optimization Report (Master Update v1.1.5 Measured)

**Audit Date:** 2026-12-22  
**Local Benchmark Environment:** Windows 11 Node.js `v24.14.0`, Express API on `127.0.0.1` (ephemeral HTTP port) backed by PostgreSQL `18.6` + PostGIS `3.6.2` + `pg_trgm 1.6` (`localhost:5432/palsafar_test`, dataset: `50` places, `8` vendors, `725` users).

---

## 1. Before vs. After Optimization API Benchmark Comparison

Executed identically against live local PostgreSQL + PostGIS using `perf-bench.ts` before and after Master Update `v1.1.5` optimizations (`places.list` `30s` public cache + bounded `MemoryCache`):

| Endpoint / Operation | Phase 2 Baseline (`req/s` / p50 / p95) | Master Update v1.1.5 (`req/s` / p50 / p95) | Statuses | Measured Delta |
| :--- | :--- | :--- | :--- | :--- |
| `GET /health/ready` (`150/25`) | `588.0 req/s` · `38.17 ms` · `67.41 ms` | **`595.0 req/s` · `34.81 ms` · `69.92 ms`** | `200` (`150`) | Nominal parity |
| `GET /api/v1/places?limit=20` (`100/15`) | `196.7 req/s` · `58.19 ms` · `232.84 ms` | **`491.3 req/s` · `30.44 ms` · `37.31 ms`** | `200` (`100`) | **+149.8% RPS / -84.0% p95** |
| `GET /api/v1/places/nearby` (`80/10`) | `557.0 req/s` · `17.95 ms` · `19.55 ms` | **`614.4 req/s` · `14.92 ms` · `24.08 ms`** | `200` (`80`) | **+10.3% RPS / -16.9% p50** |
| `GET /api/v1/vendors/map-list` (`100/15`) | `372.2 req/s` · `35.38 ms` · `92.54 ms` | **`261.2 req/s` · `39.67 ms` · `227.59 ms`** | `200` (`100`) | Uncached DB-bound under load variance |
| `GET /api/v1/monetization/plans` (`100/15`) | `346.5 req/s` · `35.93 ms` · `102.16 ms` | **`289.3 req/s` · `41.98 ms` · `120.11 ms`** | `200` (`100`) | Uncached DB-bound |
| `POST /api/v1/trips/plan` (`Vrindavan`, 2d, `15/3`) | `30.1 req/s` · `91.46 ms` · `140.17 ms` | **`27.4 req/s` · `96.54 ms` · `179.65 ms`** | `201` (`15`) | `15/15` valid itineraries |

### Canonical Subsystem Micro-Benchmarks & Memory

- **Canonical Operations (Local Node + PostgreSQL):**
  - `scoreDuplicatePair`: `1.37 ms` (Baseline `1.15 ms`)
  - `scoreDuplicatePair` block (`24` places): `0.36 ms` (Baseline `0.32 ms`)
  - `boundaryDatasetProvider.resolveAdministrative`: `0.22 ms` (Baseline `0.19 ms`)
  - `hybridSearchService.search('bhedaghat', 10)`: `64.47 ms` (Baseline `12.20 ms`, includes cold vector/fallback work)
- **PostgreSQL Query Plan Sample (`EXPLAIN ANALYZE SELECT id, name, city FROM places WHERE status = 'APPROVED' LIMIT 25`):** `0.033 ms` execution time (`13` shared buffer hits, `0.249 ms` planning time).
- **Server Process Memory Post-Load:** `RSS = 545.2 MB`, **`heapUsed = 167.6 MB`** (down from `297.6 MB`), `heapTotal = 318.7 MB`.

---

## 2. Code-Level Optimizations & Memory/Leak Remediations Verified

- **Non-Blocking Mobile Startup (`src/services/api/client.ts`):** `apiClient.init()` runs `warmUp()` asynchronously with a `4,000 ms` timeout instead of blocking boot up to `120,000 ms` on cold Render or offline starts.
- **Single-Flight Auth Refresh (`src/services/api/client.ts`):** Coalesces parallel `forceRefreshAccessToken()` callers onto one `POST /auth/refresh` request (`securityAndHardening.test.ts`).
- **Bounded Caches (Preventing Long-Session Growth):**
  - `server/src/config/cache.ts`: `MemoryCache.MAX_ENTRIES = 5,000` (expired-first + FIFO eviction) + `30s` public `places.list` cache invalidated via `eventBus`
  - `osrmService.ts`: `MAX_ROUTE_CACHE_ENTRIES = 200`
  - `directionsService.ts`: `MAX_DIRECTIONS_CACHE_ENTRIES = 200`
  - `travelTime.ts`: `MAX_TRAVEL_CACHE_ENTRIES = 250`
  - `upload.service.ts`: `MAX_TRACKED_UPLOADS = 2,000`
- **Mobile Render & Startup Optimization (Master Update v1.1.5):**
  - Memoized `ThemeContext`, `ToastContext`, `LocationContext`, `UserContext`, and `DataContext` provider values to prevent cascading full-tree re-renders on background GPS updates.
  - Gated release `logGps` / `console.warn` calls behind `__DEV__` and parallelized non-blocking `adsService` + `notificationService` startup (`Promise.allSettled`).
  - Added `FlatList` windowing (`initialNumToRender`, `maxToRenderPerBatch`, `windowSize={7}`, `removeClippedSubviews` on Android) + `useCallback` item/key extractors in `SearchScreen.tsx` and `EventsScreen.tsx`.
- **Map WebView Recovery & Cleanup (`MapScreen.tsx`, `leafletMapHtml.ts`):** Cancelled overlapping `fadeRemovalTimers`, cleared timers on unmount, and added WebView crash recovery handlers (`onRenderProcessGone`, `onContentProcessDidTerminate`).
- **Rebuilt Artifact Sizes:**
  - Android signed `v1.1.5 (11)` `.aab`: `51,189,423` bytes (~48.82 MB) with Hermes enabled + R8/ProGuard minification + resource shrinking.
  - Admin Next.js `16.5.3` Turbopack production build: compiled cleanly (`6.2s` compile, `10.8s` TypeScript check, `58/58` static/dynamic pages in `1,461 ms`).

---

## 3. Explicit Scope Limitations & `NOT VERIFIED` Performance Checks

1. **Seeded Dataset Size Limitation:** Local benchmark numbers above reflect `50` places, `8` vendors, and `725` users on localhost without WAN latency or cold-start Redis/Neon hops. Production-scale multi-thousand-place latency (`10,000+` rows under Render concurrency) was **NOT VERIFIED**.
2. **Physical Device Profiling:** Android cold-start launch time, Map WebView frame pacing, memory pressure, and battery consumption on real hardware remain **`NOT VERIFIED`** (`0` ADB devices attached).
3. **iOS Profiling:** Xcode Instruments CPU/memory/FPS profiling remains **`NOT VERIFIED`** (Windows host).
