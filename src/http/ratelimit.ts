/** Small in-memory fixed-window limiter. Fine for one process; replace with a shared store when scaling out. */
export class RateLimiter {
  windows = new Map<string, { start: number; count: number }>();
  windowMs: number;
  constructor(windowMs = 60_000) {
    this.windowMs = windowMs;
  }
  hit(key: string, limit: number, now = Date.now()): boolean {
    const w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      if (this.windows.size > 10_000) this.prune(now);
      return true;
    }
    w.count++;
    return w.count <= limit;
  }
  private prune(now: number): void {
    for (const [k, w] of this.windows) if (now - w.start >= this.windowMs) this.windows.delete(k);
  }
}
