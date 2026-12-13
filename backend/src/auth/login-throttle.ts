/**
 * Small in-process login throttle.
 *
 * It protects a single API process from online password guessing without
 * locking the account itself: a successful login clears the counter. Deployments
 * with multiple API replicas should put a shared limiter (gateway/WAF/Redis) in
 * front; this map is deliberately process-local and bounded.
 */

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 10_000;

interface Entry {
  failures: number;
  firstFailureAt: number;
  blockedUntil: number;
}

const entries = new Map<string, Entry>();

export function loginThrottleKey(ip: string, email: string): string {
  return `${ip}|${email.trim().toLowerCase()}`;
}

function prune(now: number): void {
  for (const [key, entry] of entries) {
    if (entry.blockedUntil <= now && now - entry.firstFailureAt > WINDOW_MS) {
      entries.delete(key);
    }
  }
  // Hard cap: drop oldest insertion order entries, not active blocks.
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/** Seconds until the key may try again; 0 means allowed. */
export function retryAfterSeconds(key: string, now = Date.now()): number {
  const entry = entries.get(key);
  if (!entry) return 0;
  if (entry.blockedUntil > now) {
    return Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000));
  }
  if (now - entry.firstFailureAt > WINDOW_MS) {
    entries.delete(key);
    return 0;
  }
  return 0;
}

export function recordLoginFailure(key: string, now = Date.now()): void {
  prune(now);
  const existing = entries.get(key);
  if (!existing || now - existing.firstFailureAt > WINDOW_MS) {
    entries.set(key, { failures: 1, firstFailureAt: now, blockedUntil: 0 });
    return;
  }
  existing.failures += 1;
  if (existing.failures >= MAX_FAILURES) {
    existing.blockedUntil = now + BLOCK_MS;
  }
}

export function clearLoginFailures(key: string): void {
  entries.delete(key);
}

/** Test hook; never called by production code. */
export function resetLoginThrottleForTests(): void {
  entries.clear();
}
