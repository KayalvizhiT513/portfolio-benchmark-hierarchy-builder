/** Main-thread health monitor: frame times via rAF + Long Tasks API. Used by the HUD and the stress test. */
export type WindowStats = { frames: number; fps: number; p50: number; p95: number; worst: number; over50: number; longTasks: number; longTaskMs: number };

const frames: { t: number; dt: number }[] = [];
const longs: { t: number; d: number }[] = [];
let started = false, lastT = 0;

export function startFrameMonitor() {
  if (started) return;
  started = true;
  const tick = (t: number) => {
    if (lastT) { frames.push({ t, dt: t - lastT }); if (frames.length > 40000) frames.splice(0, 10000); }
    lastT = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) { longs.push({ t: e.startTime, d: e.duration }); if (longs.length > 2000) longs.splice(0, 500); }
    }).observe({ entryTypes: ["longtask"] });
  } catch { /* Long Tasks API unavailable (e.g. Safari): frame gaps still catch stalls */ }
}

export function statsBetween(t0: number, t1: number): WindowStats {
  const dts: number[] = [];
  for (let i = frames.length - 1; i >= 0 && frames[i].t >= t0; i--) if (frames[i].t <= t1) dts.push(frames[i].dt);
  dts.sort((a, b) => a - b);
  const q = (p: number) => (dts.length ? dts[Math.min(dts.length - 1, Math.floor(p * dts.length))] : 0);
  const lt = longs.filter((l) => l.t >= t0 && l.t <= t1);
  const span = Math.max(1, t1 - t0);
  return {
    frames: dts.length, fps: (dts.length / span) * 1000, p50: q(0.5), p95: q(0.95), worst: dts.length ? dts[dts.length - 1] : 0,
    over50: dts.filter((x) => x > 50).length, longTasks: lt.length, longTaskMs: lt.reduce((a, b) => a + b.d, 0),
  };
}
export const recentStats = (ms = 5000) => { const n = performance.now(); return statsBetween(n - ms, n); };
export const recentFrameTimes = (n: number) => frames.slice(-n).map((f) => f.dt);
