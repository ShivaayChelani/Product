interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class MemoryCache {
  private static readonly MAX_ENTRIES = 5000;
  private store = new Map<string, CacheEntry<unknown>>();
  private hitCount = 0;
  private missCount = 0;

  private evictIfNeeded(key: string): void {
    if (this.store.has(key) || this.store.size < MemoryCache.MAX_ENTRIES) {
      return;
    }
    const now = Date.now();
    for (const [k, entry] of this.store) {
      if (now > entry.expiresAt) {
        this.store.delete(k);
      }
    }
    while (this.store.size >= MemoryCache.MAX_ENTRIES) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  async get<T>(key: string): Promise<T | null> {
    const entry = this.store.get(key);
    if (!entry) {
      this.missCount++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.missCount++;
      return null;
    }
    this.hitCount++;
    return entry.value as T;
  }

  async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
    this.evictIfNeeded(key);
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async delPattern(pattern: string): Promise<void> {
    for (const key of this.store.keys()) {
      if (key.startsWith(pattern)) {
        this.store.delete(key);
      }
    }
  }

  async flush(): Promise<void> {
    this.store.clear();
    this.hitCount = 0;
    this.missCount = 0;
  }

  get stats() {
    const total = this.hitCount + this.missCount;
    return {
      size: this.store.size,
      hitCount: this.hitCount,
      missCount: this.missCount,
      hitRate: total > 0 ? (this.hitCount / total * 100).toFixed(1) + '%' : '0%',
    };
  }
}

export const cache = new MemoryCache();

export function cacheKey(...parts: string[]): string {
  return parts.join(':');
}
