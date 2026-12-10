import React, { useEffect, useRef, useState } from "react";
import { recentFrameTimes, recentStats, startFrameMonitor, WindowStats } from "./frames";

export type HudInfo = { rows: number; nodes: number; workerBusy: number; bytes: number; lastMs: Record<string, number> };

/** Always-on main-thread health strip: if the UI ever buffers, the sparkline spikes and the counters move. */
export default function Hud({ info }: { info: HudInfo }) {
  const [s, setS] = useState<WindowStats>(() => recentStats());
  const [heap, setHeap] = useState(0);
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    startFrameMonitor();
    const iv = setInterval(() => {
      setS(recentStats(5000));
      const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      if (m) setHeap(m.usedJSHeapSize);
    }, 500);
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = cv.current; if (!c) return;
      const g = c.getContext("2d")!, w = c.width, h = c.height, ft = recentFrameTimes(120);
      g.clearRect(0, 0, w, h);
      const y = (ms: number) => h - Math.min(1, ms / 100) * h;
      g.strokeStyle = "#d6dfec"; g.beginPath(); g.moveTo(0, y(16.7)); g.lineTo(w, y(16.7)); g.stroke();
      ft.forEach((ms, i) => { g.fillStyle = ms > 50 ? "#d8473f" : ms > 20 ? "#e0a21b" : "#36b389"; const bh = Math.max(2, h - y(ms)); g.fillRect(i * (w / 120), h - bh, Math.max(1, w / 120 - 1), bh); });
    };
    raf = requestAnimationFrame(draw);
    return () => { clearInterval(iv); cancelAnimationFrame(raf); };
  }, []);
  const tone = s.worst > 100 || s.p95 > 33 ? "bad" : s.p95 > 20 || s.worst > 50 ? "warn" : "ok";
  return (
    <footer className="lab-hud" aria-label="Performance monitor">
      <canvas ref={cv} width={240} height={34} aria-hidden="true" />
      <div className={"hud-cell " + tone}><small>UI FPS (5s)</small><b>{s.fps.toFixed(0)}</b></div>
      <div className={"hud-cell " + tone}><small>p95 frame</small><b>{s.p95.toFixed(1)} ms</b></div>
      <div className={"hud-cell " + tone}><small>worst frame</small><b>{s.worst.toFixed(0)} ms</b></div>
      <div className={"hud-cell " + (s.longTasks ? "warn" : "ok")}><small>long tasks</small><b>{s.longTasks}</b></div>
      <div className={"hud-cell " + (info.workerBusy ? "warn" : "ok")}><small>worker</small><b>{info.workerBusy ? "computing…" : "idle"}</b></div>
      <div className="hud-cell"><small>rows in worker</small><b>{info.rows.toLocaleString()}</b></div>
      <div className="hud-cell"><small>columns (est.)</small><b>{(info.bytes / 1048576).toFixed(0)} MB</b></div>
      <div className="hud-cell"><small>nodes</small><b>{info.nodes.toLocaleString()}</b></div>
      {heap > 0 && <div className="hud-cell"><small>main heap</small><b>{(heap / 1048576).toFixed(0)} MB</b></div>}
      {Object.entries(info.lastMs).map(([k, v]) => <div key={k} className="hud-cell"><small>{k}</small><b>{v < 10 ? v.toFixed(1) : v.toFixed(0)} ms</b></div>)}
    </footer>
  );
}
