const memCache = new Map<string, unknown>();

export function getCached<T>(key: string): T | null {
  if (memCache.has(key)) {
    return memCache.get(key) as T;
  }
  try {
    const raw = sessionStorage.getItem(`tansen-cache:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    memCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function setCached<T>(key: string, value: T): void {
  memCache.set(key, value);
  try {
    sessionStorage.setItem(`tansen-cache:${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors (e.g. many drink photos); in-memory cache still works seamlessly
  }
}

export function clearAppCache(): void {
  memCache.clear();
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith("tansen-cache:")) toRemove.push(k);
    }
    toRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}
