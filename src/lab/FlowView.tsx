import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, Maximize2, Minimize2, Scan } from "lucide-react";
import type { CoverageResult, CoverageSeries, OverviewResult } from "../engine/types";

const CW = 204, CH = 62, PW = 178, PH = 28, COL = 310, GAP = 14;
const BRANCH = ["#336fe0", "#e0794a", "#2fa57f", "#9b6fd6", "#c99a12", "#2fa8c9", "#d6558d", "#6f7f99"];
const PENDING = "#e8a317", INK = "#192942", MUTE = "#6b7c94";

export type NodeInfo = { tag: string; hind: boolean };
/** A node card. `pend*` describes its hatched "Pending" terminal chip (rows no child takes). */
type L = { id: string; i: number; parent: number; depth: number; x: number; y: number; top: number; ext: number; color: string; count: number; covered: number; overlap: number; kids: number; shown: number; more: number; a0: number; a1: number; pend: number; px: number; py: number; pa0: number; pa1: number };
const rm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function layout(ov: OverviewResult): { nodes: L[]; W: number; H: number } {
  const n = ov.nodes, N = n.length;
  if (!N) return { nodes: [], W: 0, H: 0 };
  const kids: number[][] = n.map(() => []);
  n.forEach((x, i) => { if (x.parent >= 0) kids[x.parent].push(i); });
  const hasPend = (i: number) => n[i].covered >= 0 && n[i].count > n[i].covered && n[i].kids > 0;
  const ext = new Array<number>(N).fill(0);
  for (let i = N - 1; i >= 0; i--) {
    const slots = kids[i].length + (hasPend(i) ? 1 : 0);
    const block = kids[i].reduce((a, j) => a + ext[j], 0) + (hasPend(i) ? PH : 0) + GAP * Math.max(0, slots - 1);
    ext[i] = Math.max(CH, block);
  }
  const top = new Array<number>(N).fill(0), L: L[] = [];
  let maxD = 0;
  for (let i = 0; i < N; i++) {
    const x = n[i], k = kids[i], slots = k.length + (hasPend(i) ? 1 : 0);
    const block = k.reduce((a, j) => a + ext[j], 0) + (hasPend(i) ? PH : 0) + GAP * Math.max(0, slots - 1);
    let cur = top[i] + (ext[i] - block) / 2;
    for (const j of k) { top[j] = cur; cur += ext[j] + GAP; }
    const color = x.depth === 0 ? "#2b3f5c" : x.more ? "#8a9bb3" : x.depth === 1 ? BRANCH[kids[0].indexOf(i) % BRANCH.length] : L[x.parent].color;
    L.push({ id: x.id, i, parent: x.parent, depth: x.depth, x: x.depth * COL, y: top[i] + (ext[i] - CH) / 2, top: top[i], ext: ext[i], color, count: x.count, covered: x.covered, overlap: x.overlap, kids: x.kids, shown: x.shown, more: x.more, a0: 0, a1: 0, pend: hasPend(i) ? x.count - x.covered : 0, px: 0, py: 0, pa0: 0, pa1: 0 });
    if (hasPend(i)) { L[i].px = (x.depth + 1) * COL; L[i].py = cur; }
    maxD = Math.max(maxD, x.depth + (hasPend(i) ? 1 : 0));
  }
  // band attachment on the parent's right edge: thickness = share of the parent's rows (compressed if children overlap)
  for (let i = 0; i < N; i++) {
    const k = kids[i], p = L[i]; if (!k.length && !p.pend) continue;
    const total = Math.max(1, k.reduce((a, j) => a + L[j].count, 0) + p.pend) / Math.max(1, p.count);
    const sc = CH / Math.max(1, p.count) / Math.max(1, total);
    let cur = p.y;
    for (const j of k) { const t = Math.max(1.5, L[j].count * sc); L[j].a0 = cur; L[j].a1 = cur + t; cur += t; }
    if (p.pend) { const t = Math.max(1.5, p.pend * sc); p.pa0 = cur; p.pa1 = cur + t; }
  }
  return { nodes: L, W: maxD * COL + CW + 40, H: ext[0] };
}

function hatch(): CanvasPattern | null {
  const c = document.createElement("canvas"); c.width = c.height = 8;
  const g = c.getContext("2d")!; g.fillStyle = "#fdeec3"; g.fillRect(0, 0, 8, 8); g.strokeStyle = PENDING; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-2, 10); g.lineTo(10, -2); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(6, 10); g.lineTo(10, 6); g.stroke();
  return g.createPattern(c, "repeat");
}
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);

type Props = {
  data: OverviewResult | null; selected: string; playId: number; label: (id: string) => string; info: (id: string) => NodeInfo;
  onSelect: (id: string) => void; onMenu: (id: string, x: number, y: number, pending?: boolean) => void;
  budget: number; onBudget: (n: number) => void;
};
type Hit = { i: number; pend: boolean };

export default function FlowView({ data, selected, playId, label, info, onSelect, onMenu, budget, onBudget }: Props) {
  const wrap = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: 20, y: 20, k: 1, moved: false });
  const [full, setFull] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; h: Hit } | null>(null);
  const lay = useMemo(() => (data ? layout(data) : { nodes: [] as L[], W: 0, H: 0 }), [data]);
  const live = useRef({ lay, selected, hov: null as Hit | null, reveal: 0, label, info });
  live.current.lay = lay; live.current.selected = selected; live.current.label = label; live.current.info = info;
  const patt = useRef<CanvasPattern | null>(null);

  const fitBox = useCallback((x0: number, y0: number, x1: number, y1: number) => {
    const el = wrap.current; if (!el) return;
    const W = el.clientWidth, H = el.clientHeight, pad = 28;
    const k = Math.max(0.03, Math.min(1.3, Math.min((W - pad * 2) / Math.max(1, x1 - x0), (H - pad * 2) / Math.max(1, y1 - y0))));
    Object.assign(view.current, { k, x: (W - (x1 - x0) * k) / 2 - x0 * k, y: (H - (y1 - y0) * k) / 2 - y0 * k });
  }, []);
  const fitAll = useCallback(() => { view.current.moved = false; fitBox(0, 0, lay.W, lay.H); }, [fitBox, lay]);
  const focusSel = useCallback(() => {
    const s = lay.nodes.find((n) => n.id === selected); if (!s) return;
    let x1 = s.x + CW + (s.pend ? COL : 0), y0 = s.top, y1 = s.top + s.ext;
    for (const n of lay.nodes) { let p = n.i; while (p >= 0 && p !== s.i) p = lay.nodes[p].parent; if (p === s.i) x1 = Math.max(x1, n.x + CW + (n.pend ? COL : 0)); }
    view.current.moved = true; fitBox(s.x, y0, x1, y1);
  }, [lay, selected, fitBox]);

  useEffect(() => { if (!view.current.moved) fitAll(); live.current.reveal = rm() ? 0 : performance.now() + 1200; }, [lay, playId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => { if (!view.current.moved) fitAll(); }, 60); return () => clearTimeout(t); }, [full]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!full) return; const f = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, [full]);

  // ---- render loop ---------------------------------------------------------------------
  useEffect(() => {
    const c = cv.current!, el = wrap.current!;
    patt.current = hatch();
    let raf = 0, W = 0, H = 0, dpr = 1;
    const resize = () => { dpr = devicePixelRatio || 1; W = el.clientWidth; H = el.clientHeight; c.width = W * dpr; c.height = H * dpr; };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    const g = c.getContext("2d")!;
    const band = (xa: number, a0: number, a1: number, xb: number, yc: number, t: number) => {
      const cx = (xa + xb) / 2;
      g.beginPath(); g.moveTo(xa, a0); g.bezierCurveTo(cx, a0, cx, yc - t / 2, xb, yc - t / 2); g.lineTo(xb, yc + t / 2); g.bezierCurveTo(cx, yc + t / 2, cx, a1, xa, a1); g.closePath();
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const { lay, selected, reveal, hov } = live.current, v = view.current, nodes = lay.nodes;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      if (!nodes.length) return;
      g.save(); g.translate(v.x, v.y); g.scale(v.k, v.k);
      const vx0 = -v.x / v.k - 60, vx1 = (W - v.x) / v.k + 60, vy0 = -v.y / v.k - 60, vy1 = (H - v.y) / v.k + 60;
      const sel = nodes.find((n) => n.id === selected), still = rm();
      const revealP = reveal > now ? 1 - (reveal - now) / 1200 : 1;
      const lod = v.k >= 0.4 ? 2 : v.k >= 0.14 ? 1 : 0;
      let dots = 420;
      const flow = (xa: number, a0: number, a1: number, xb: number, yc: number, color: string, key: number, isPend: boolean, parentI: number, emph: boolean) => {
        const t = Math.max(1.5, a1 - a0);
        g.save();
        if (sel && parentI === sel.i && revealP < 1) { g.beginPath(); g.rect(xa, -1e6, (xb - xa) * (isPend ? Math.max(0, (revealP - 0.4) / 0.6) : revealP), 2e6); g.clip(); }
        band(xa, a0, a1, xb, yc, t);
        if (isPend) { g.globalAlpha = emph ? 0.85 : 0.6; g.fillStyle = patt.current ?? "#fdeec3"; } else { g.globalAlpha = emph ? 0.5 : 0.27; g.fillStyle = color; }
        g.fill();
        if (lod >= 1 && dots > 0 && !still) {
          const nD = Math.max(1, Math.min(5, Math.round((t * v.k) / 5)));
          for (let d = 0; d < nD && dots-- > 0; d++) {
            const u = (now / 2800 + d / nD + key * 0.137) % 1, m = 1 - u, cx = (xa + xb) / 2, ya = (a0 + a1) / 2;
            const x = m ** 3 * xa + 3 * m * m * u * cx + 3 * m * u * u * cx + u ** 3 * xb;
            const y = m ** 3 * ya + 3 * m * m * u * ya + 3 * m * u * u * yc + u ** 3 * yc + ((d + 0.5) / nD - 0.5) * t * 0.7;
            g.globalAlpha = isPend ? 0.95 * (1 - u * u) : 0.85; g.fillStyle = isPend ? PENDING : color; g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fill();
          }
        }
        g.restore();
      };
      // 1) bands
      for (const n of nodes) {
        const p = n.parent >= 0 ? nodes[n.parent] : null;
        if (p && !(n.x < vx0 || p.x + CW > vx1 || Math.max(n.y, p.y) + CH < vy0 || Math.min(n.y, p.y) > vy1))
          flow(p.x + CW, n.a0, n.a1, n.x, n.y + CH / 2, n.color, n.i, false, n.parent, hov?.i === n.i || hov?.i === n.parent);
        if (n.pend && !(n.px < vx0 || n.x + CW > vx1 || n.py + PH < vy0 || n.py > vy1))
          flow(n.x + CW, n.pa0, n.pa1, n.px, n.py + PH / 2, PENDING, n.i + 7000, true, n.i, !!hov && hov.i === n.i);
      }
      g.globalAlpha = 1;
      // 2) pending terminals
      for (const n of nodes) {
        if (!n.pend || n.px > vx1 || n.px + PW < vx0 || n.py > vy1 || n.py + PH < vy0) continue;
        const h = hov?.i === n.i && hov.pend, pulse = still ? 1 : 0.7 + 0.3 * Math.sin(now / 420);
        rr(g, n.px, n.py, PW, PH, PH / 2);
        g.fillStyle = patt.current ?? "#fdeec3"; g.fill();
        g.setLineDash([5, 3]); g.strokeStyle = PENDING; g.globalAlpha = h ? 1 : pulse; g.lineWidth = (h ? 2.2 : 1.4); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
        if (lod >= 1) {
          g.font = "700 11px 'DM Sans', sans-serif"; g.textBaseline = "middle"; g.fillStyle = "#6b4a00";
          const t = `Pending · ${n.pend.toLocaleString()} · ${((n.pend / Math.max(1, n.count)) * 100).toFixed(0)}%`;
          g.fillStyle = "rgba(255,255,255,.75)"; const w = Math.min(PW - 20, g.measureText(t).width + 12); rr(g, n.px + (PW - w) / 2, n.py + 5, w, PH - 10, 6); g.fill();
          g.fillStyle = "#6b4a00"; g.textAlign = "center"; g.fillText(t, n.px + PW / 2, n.py + PH / 2 + 0.5); g.textAlign = "left";
        }
      }
      // 3) node cards
      for (const n of nodes) {
        if (n.x > vx1 || n.x + CW < vx0 || n.y > vy1 || n.y + CH < vy0) continue;
        const isSel = n.id === selected, h = hov?.i === n.i && !hov.pend, root = n.depth === 0;
        const full = n.pend ? n.covered / Math.max(1, n.count) : 1, hasMini = n.covered >= 0 && n.kids > 0;
        if (lod === 0) { g.fillStyle = n.color; g.globalAlpha = 0.9; g.fillRect(n.x, n.y, CW, CH); g.globalAlpha = 1; if (isSel) { g.strokeStyle = INK; g.lineWidth = 3 / v.k; g.strokeRect(n.x, n.y, CW, CH); } continue; }
        g.save(); g.shadowColor = "rgba(21,40,64,.14)"; g.shadowBlur = h || isSel ? 12 : 5; g.shadowOffsetY = 2;
        rr(g, n.x, n.y, CW, CH, 8); g.fillStyle = root ? "#2b3f5c" : "#fff"; g.fill(); g.restore();
        rr(g, n.x, n.y, CW, CH, 8); g.lineWidth = isSel ? 2.2 : 1; g.strokeStyle = isSel ? INK : h ? n.color : "#d5deeb"; g.stroke();
        if (!root) { g.save(); rr(g, n.x, n.y, CW, CH, 8); g.clip(); g.fillStyle = n.color; g.fillRect(n.x, n.y, 5, CH); g.restore(); }
        if (n.overlap > 0) { g.strokeStyle = "#d8473f"; g.lineWidth = 2; rr(g, n.x - 3, n.y - 3, CW + 6, CH + 6, 10); g.stroke(); }
        if (lod >= 2) {
          const inf = live.current.info(n.id), name = n.more ? `+${n.more} more groups` : root ? "Data pile" : live.current.label(n.id);
          g.textBaseline = "middle";
          const tag = n.more ? "MORE" : root ? "ALL ROWS" : inf.tag;
          g.font = "800 8.5px 'DM Sans', sans-serif"; const tw = g.measureText(tag).width + 10;
          rr(g, n.x + 14, n.y + 8, tw, 14, 4); g.fillStyle = root ? "rgba(255,255,255,.18)" : "#eaf0f9"; g.fill();
          g.fillStyle = root ? "#fff" : "#4a6285"; g.fillText(tag, n.x + 19, n.y + 15.5);
          if (inf.hind) { g.fillStyle = "#fdf0d4"; rr(g, n.x + 14 + tw + 5, n.y + 8, 52, 14, 4); g.fill(); g.fillStyle = "#8a5f00"; g.fillText("HINDSIGHT", n.x + 14 + tw + 9, n.y + 15.5); }
          g.font = "600 12px 'DM Sans', sans-serif"; g.fillStyle = root ? "#fff" : INK; g.fillText(clip(name, 31), n.x + 14, n.y + 32);
          const par = n.parent >= 0 ? nodes[n.parent] : null;
          g.font = "11px 'DM Sans', sans-serif"; g.fillStyle = root ? "#c8d4e5" : MUTE;
          g.fillText(`${n.count.toLocaleString()} rows${par && par.count ? " · " + ((n.count / par.count) * 100).toFixed(1) + "%" : ""}${n.kids > n.shown && !n.more ? " · ▸ " + n.kids + " hidden" : ""}`, n.x + 14, n.y + 47);
          if (n.overlap > 0) { g.fillStyle = "#d8473f"; g.textAlign = "right"; g.fillText(`⚠ ${n.overlap} overlap`, n.x + CW - 10, n.y + 47); g.textAlign = "left"; }
        }
        if (hasMini) {   // coverage mini-bar: how much of this node its groups take
          const bx = n.x + 14, bw = CW - 28, by = n.y + CH - 7;
          g.fillStyle = "#eef1f6"; g.fillRect(bx, by, bw, 3.5);
          g.fillStyle = root ? "#7fb2ff" : n.color; g.fillRect(bx, by, bw * full, 3.5);
          if (n.pend) { g.fillStyle = PENDING; g.fillRect(bx + bw * full, by, bw * (1 - full), 3.5); }
        }
      }
      g.restore();
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  // ---- pointer ---------------------------------------------------------------------------
  const world = (e: { clientX: number; clientY: number }) => { const r = cv.current!.getBoundingClientRect(), v = view.current; return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k }; };
  const hit = (e: { clientX: number; clientY: number }): Hit | null => {
    const p = world(e);
    for (const n of lay.nodes) {
      if (p.x >= n.x && p.x <= n.x + CW && p.y >= n.y && p.y <= n.y + CH) return { i: n.i, pend: false };
      if (n.pend && p.x >= n.px && p.x <= n.px + PW && p.y >= n.py && p.y <= n.py + PH) return { i: n.i, pend: true };
    }
    return null;
  };
  useEffect(() => {
    const el = cv.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current, r = el.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = Math.max(0.03, Math.min(2.5, v.k * Math.exp(-e.deltaY * 0.0015)));
      v.x = mx - ((mx - v.x) / v.k) * k; v.y = my - ((my - v.y) / v.k) * k; v.k = k; v.moved = true;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; dist: number } | null>(null);
  const idOf = (i: number) => { const n = lay.nodes[i]; return n.more ? lay.nodes[n.parent].id : n.id; };
  const summary = data ? `Flow diagram showing ${data.nodes.length} of ${data.total} nodes` : "";

  return (
    <section className={"lab-flow" + (full ? " full" : "")} aria-label="Hierarchy flow diagram">
      <div className="flow-bar">
        <b>Flow</b>
        <span className="flow-sub">{data ? `${data.nodes.length.toLocaleString()} of ${data.total.toLocaleString()} nodes drawn${data.cut ? " · deeper levels collapsed" : " · whole tree"}` : "…"}</span>
        <span className="grow" />
        <label className="flow-sel">Detail
          <select value={budget} onChange={(e) => onBudget(Number(e.target.value))}>{[25, 40, 100, 250, 600].map((n) => <option key={n} value={n}>{n} nodes</option>)}</select></label>
        <button className="secondary sm" onClick={focusSel} title="Zoom to the selected branch"><Crosshair size={13} /> Focus branch</button>
        <button className="secondary sm" onClick={fitAll} title="Fit the whole tree in view"><Scan size={13} /> Fit all</button>
        <button className="secondary sm" onClick={() => setFull((f) => !f)} aria-pressed={full}>{full ? <><Minimize2 size={13} /> Exit</> : <><Maximize2 size={13} /> Full screen</>}</button>
      </div>
      <div className="flow-legend" aria-hidden="true">
        <span><i className="sw flow" /> band width = share of the parent's rows</span>
        <span><i className="sw pend" /> pending chip — rows no group takes yet (click to cover them)</span>
        <span><i className="sw ov" /> overlap — rows in more than one group</span>
        <span className="hint">drag · scroll to zoom · right-click a card</span>
      </div>
      <div ref={wrap} className="flow-stage">
        <canvas ref={cv} role="img" aria-label={summary + ". Use the hierarchy list for keyboard access."}
          onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, vx: view.current.x, vy: view.current.y, dist: 0 }; }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) { d.dist = Math.max(d.dist, Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y)); if (d.dist > 4) { view.current.x = d.vx + e.clientX - d.x; view.current.y = d.vy + e.clientY - d.y; view.current.moved = true; setTip(null); live.current.hov = null; return; } }
            const h = hit(e); live.current.hov = h;
            const r = wrap.current!.getBoundingClientRect();
            setTip(h ? { x: e.clientX - r.left, y: e.clientY - r.top, h } : null);
          }}
          onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && d.dist <= 4) { const h = hit(e); if (h) { onSelect(idOf(h.i)); if (h.pend) onMenu(idOf(h.i), e.clientX, e.clientY, true); } } }}
          onPointerLeave={() => { live.current.hov = null; setTip(null); }}
          onDoubleClick={(e) => { const h = hit(e); if (h && !h.pend) { onSelect(idOf(h.i)); setTimeout(focusSel, 0); } }}
          onContextMenu={(e) => { e.preventDefault(); const h = hit(e); if (h) { onSelect(idOf(h.i)); onMenu(idOf(h.i), e.clientX, e.clientY, h.pend); } }} />
        {tip && lay.nodes[tip.h.i] && (() => {
          const n = lay.nodes[tip.h.i], par = n.parent >= 0 ? lay.nodes[n.parent] : null;
          return <div className="flow-tip" style={{ left: Math.min(tip.x + 14, (wrap.current?.clientWidth ?? 600) - 270), top: tip.y + 14 }}>
            {tip.h.pend ? <>
              <b className="amber">Pending rows of “{n.depth === 0 ? "Data pile" : label(n.id)}”</b>
              <span>{n.pend.toLocaleString()} rows ({((n.pend / Math.max(1, n.count)) * 100).toFixed(1)}%) are in no group.</span>
              <span>Click to add a rule that takes them.</span>
            </> : <>
              <b>{n.more ? `+${n.more} more groups` : n.depth === 0 ? "Data pile" : label(n.id)}</b>
              <span>{n.count.toLocaleString()} rows{par && par.count ? ` · ${((n.count / par.count) * 100).toFixed(1)}% of parent` : ""}</span>
              {n.covered >= 0 && n.kids > 0 && <span className={n.pend > 0 ? "amber" : ""}>{n.pend > 0 ? `${n.pend.toLocaleString()} rows pending (${((n.pend / Math.max(1, n.count)) * 100).toFixed(1)}%)` : "all rows taken by its groups"}</span>}
              {n.overlap > 0 && <span className="red">{n.overlap.toLocaleString()} rows in more than one group</span>}
              {n.kids > n.shown && !n.more && <span>{n.kids} group{n.kids === 1 ? "" : "s"} — raise Detail to draw them</span>}
            </>}
          </div>;
        })()}
      </div>
    </section>
  );
}

/** Coverage of the selected node: how much of it the groups below it take, and on how many dates. */
export function CoverageMeter({ cov, series, dates, nodeLabel }: { cov: CoverageResult | null; series: CoverageSeries | null; dates: string[]; nodeLabel: string }) {
  const strip = useMemo(() => {
    if (!series) return null;
    const D = series.weight.length; let min = 1, d = "";
    for (let i = 0; i < D; i++) { min = Math.min(min, series.weight[i]); d += (i ? "L" : "M") + ((i / (D - 1)) * 300).toFixed(1) + " " + (28 - series.weight[i] * 26).toFixed(1); }
    return { d, min };
  }, [series]);
  if (!cov) return null;
  const n = cov.parentCount, pend = n - cov.coveredCount, has = cov.children.length > 0, pct = n ? (cov.coveredCount / n) * 100 : 100;
  const text = !has ? `No groups below “${nodeLabel}” yet — right-click its bar to branch out.` : pend === 0 ? `Groups cover all ${n.toLocaleString()} rows of “${nodeLabel}”.` : `${pend.toLocaleString()} of ${n.toLocaleString()} rows (${(100 - pct).toFixed(1)}%) are pending — no group below “${nodeLabel}” takes them.`;
  return (
    <div className="lab-cover">
      <div className="cover-main">
        <div className="cover-bar" role="img" aria-label={text}><span className="cov" style={{ width: (has ? pct : 0) + "%" }} /></div>
        <div className="cover-txt"><b className={has && pend === 0 ? "ok" : "warn"}>{!has ? "Not split yet" : pend === 0 ? "Fully covered" : `${pend.toLocaleString()} rows pending`}</b>
          <span>{text}</span>{cov.overlapCount > 0 && <span className="overlap">{cov.overlapCount.toLocaleString()} rows are in more than one group and would be counted twice.</span>}</div>
      </div>
      {strip && has && <div className="flow-strip" title="Share of the node's weight covered by its groups, on every date">
        <small>Covered on every date · lowest {(strip.min * 100).toFixed(0)}%</small>
        <svg viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true"><path d={strip.d} fill="none" stroke={strip.min < 0.999 ? PENDING : "#2fa57f"} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          <line x1={(cov.day / (dates.length - 1)) * 300} x2={(cov.day / (dates.length - 1)) * 300} y1="0" y2="30" stroke="#192942" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" /></svg>
      </div>}
    </div>
  );
}
