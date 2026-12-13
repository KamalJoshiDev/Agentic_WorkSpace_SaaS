// A small in-memory limiter for the agent route. State lives in the server process, so with
// several serverless instances each one counts on its own: this stops a single client hammering
// the route, but it is not a hard global cap. For one of those, swap in a shared store (e.g.
// Upstash Redis) behind these same functions. The monthly prompt quota in lib/billing.ts is
// the real spending limit; this only guards against bursts.

const windows = new Map<string, number[]>();
const inFlight = new Map<string, number>();

// Counts a hit for `key` and reports whether it is within `limit` hits per `windowMs`.
export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const recent = (windows.get(key) ?? []).filter((t) => now - t < windowMs);

  if (recent.length >= limit) {
    windows.set(key, recent);
    return { ok: false as const, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
  }

  recent.push(now);
  windows.set(key, recent);

  // Keep the map from growing forever: now and then drop keys that have gone quiet.
  if (windows.size > 5000) {
    for (const [k, times] of windows) if (now - times[times.length - 1] > windowMs) windows.delete(k);
  }
  return { ok: true as const };
}

// Caps how many streaming requests one key can have running at once. Returns a release function
// (safe to call more than once), or null when the key is already at the cap. The timeout
// releases a slot even if a stream never reports back, so a dropped connection can't lock a user out.
export function acquireSlot(key: string, max: number, releaseAfterMs: number) {
  const current = inFlight.get(key) ?? 0;
  if (current >= max) return null;
  inFlight.set(key, current + 1);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    const left = (inFlight.get(key) ?? 1) - 1;
    if (left <= 0) inFlight.delete(key);
    else inFlight.set(key, left);
  };
  const timer = setTimeout(release, releaseAfterMs);
  return release;
}
