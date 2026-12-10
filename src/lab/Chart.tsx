import React, { useEffect, useRef } from "react";
import type { Rule, SeriesResult } from "../engine/types";

/** Two stacked canvas plots: node NAV, and constituent count + overlap with the latest snapshot. */
export default function Chart({ series, dates, rule, day }: { series: SeriesResult | null; dates: string[]; rule: Rule | null; day: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext("2d")!; g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    g.font = "10px 'DM Sans', sans-serif";
    if (!series) { g.fillStyle = "#8794aa"; g.fillText("Computing history in the worker…", 12, 22); return; }
    const D = series.nav.length, L = 44, R = 40, gap = 26, ph = (H - gap - 36) / 2;
    const x = (d: number) => L + (d / (D - 1)) * (W - L - R);
    const plot = (y0: number, title: string) => {
      g.strokeStyle = "#e4e9f1"; g.strokeRect(L, y0, W - L - R, ph);
      g.fillStyle = "#5b6d86"; g.font = "600 10px 'DM Sans', sans-serif"; g.fillText(title, L, y0 - 6);
      if (rule?.t === "dated") rule.segments.forEach((s, i) => {
        const a = Math.max(0, dates.findIndex((d) => d >= s.from)), bi = dates.findIndex((d) => d > s.to), b = bi < 0 ? D - 1 : bi - 1;
        g.fillStyle = i % 2 ? "rgba(224,162,27,.14)" : "rgba(51,111,224,.12)"; g.fillRect(x(a), y0, x(b) - x(a), ph);
      });
    };
    const line = (arr: ArrayLike<number>, y0: number, lo: number, hi: number, color: string, fill = false) => {
      g.beginPath();
      for (let d = 0; d < D; d++) { const yy = y0 + ph - ((arr[d] - lo) / (hi - lo || 1)) * ph; d ? g.lineTo(x(d), yy) : g.moveTo(x(d), yy); }
      g.strokeStyle = color; g.lineWidth = 1.4; g.stroke();
      if (fill) { g.lineTo(x(D - 1), y0 + ph); g.lineTo(x(0), y0 + ph); g.closePath(); g.fillStyle = color + "22"; g.fill(); }
    };
    // plot 1: NAV
    const y1 = 16; plot(y1, "Node return index (100 = start)");
    let lo = Infinity, hi = -Infinity; for (let d = 0; d < D; d++) { lo = Math.min(lo, series.nav[d]); hi = Math.max(hi, series.nav[d]); }
    line(series.nav, y1, lo, hi, "#336fe0");
    g.fillStyle = "#8794aa"; g.font = "10px 'DM Sans', sans-serif"; g.fillText(hi.toFixed(0), 6, y1 + 8); g.fillText(lo.toFixed(0), 6, y1 + ph);
    // plot 2: counts + overlap
    const y2 = y1 + ph + gap; plot(y2, "Constituents (area)  ·  % also in today's snapshot (line)");
    let mx = 1; for (let d = 0; d < D; d++) mx = Math.max(mx, series.count[d]);
    line(series.count, y2, 0, mx, "#36b389", true);
    line(series.overlapLatest, y2, 0, 1, "#d8473f");
    g.fillStyle = "#8794aa"; g.fillText(mx.toLocaleString(), 6, y2 + 8); g.fillText("100%", W - R + 4, y2 + 8); g.fillText("0", W - R + 4, y2 + ph);
    // as-of marker + date axis
    g.strokeStyle = "#192942"; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x(day), y1); g.lineTo(x(day), y2 + ph); g.stroke(); g.setLineDash([]);
    g.fillStyle = "#5b6d86"; g.fillText(dates[0], L, H - 4); g.fillText(dates[D - 1], W - R - 52, H - 4);
    g.fillStyle = "#192942"; g.font = "600 10px 'DM Sans', sans-serif"; g.fillText("as of " + dates[day], W - R - 80, y1 - 6);
  }, [series, dates, rule, day]);
  return <canvas ref={ref} className="lab-chart" role="img" aria-label="Node history: return index, constituent count and overlap with today's constituents" />;
}
