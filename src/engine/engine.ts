import type { Dataset } from "./dataset";
import type { Cond, CoverageResult, CoverageSeries, Info, OverviewNode, OverviewResult, Level, MaterializeResult, Metric, NodeDef, PreviewResult, Rule, SeriesResult, SliceResult } from "./types";

/** Constituents of a node on one date: row indexes into the dataset + optional effective weights. */
export type Members = { idx: Uint32Array; w: Float32Array | null };
type Applier = (day: number, src: Members) => Members;
const EMPTY: Members = { idx: new Uint32Array(0), w: null };

type TNode = { id: string; parent: string | null; rule: Rule | null; children: string[]; applier?: Applier; ver?: number };

const ABORT = Symbol("abort");
const sleep0 = () => new Promise<void>((r) => setTimeout(r, 0));
const SLICE_MS = 24;

export class Engine {
  ds: Dataset | null = null;
  dsVer = 0;
  nodes = new Map<string, TNode>();
  /** key -> id of the latest request; older requests of the same key abort at their next yield */
  latest: Record<string, number> = {};
  private stamp = new Int32Array(0);
  private selStamp = new Int32Array(0);
  private stampCtr = 0;
  private sum = new Float64Array(0);
  private wsum = new Float64Array(0);
  private touched = new Int32Array(0);

  setDataset(ds: Dataset) {
    this.ds = ds; this.dsVer++;
    const m = Math.max(ds.P, ds.S, ds.A);
    this.stamp = new Int32Array(m); this.selStamp = new Int32Array(m);
    this.sum = new Float64Array(m); this.wsum = new Float64Array(m); this.touched = new Int32Array(m);
    this.stampCtr = 0;
  }

  // ---- tree maintenance ------------------------------------------------------
  upsert(defs: NodeDef[]) {
    for (const d of defs) {
      const prev = this.nodes.get(d.id);
      if (prev && prev.parent !== d.parent && prev.parent) {
        const p = this.nodes.get(prev.parent);
        if (p) p.children = p.children.filter((c) => c !== d.id);
      }
      const node: TNode = prev ?? { id: d.id, parent: d.parent, rule: d.rule, children: [] };
      node.parent = d.parent; node.rule = d.rule; node.applier = undefined;
      this.nodes.set(d.id, node);
      if (d.parent) {
        const p = this.nodes.get(d.parent);
        if (p && !p.children.includes(d.id)) p.children = [...p.children, d.id];
      }
    }
  }
  remove(ids: string[]) {
    const set = new Set(ids);
    for (const id of ids) {
      const n = this.nodes.get(id);
      if (n?.parent && !set.has(n.parent)) {
        const p = this.nodes.get(n.parent);
        if (p) p.children = p.children.filter((c) => c !== id);
      }
      this.nodes.delete(id);
    }
  }
  clearTree() { this.nodes.clear(); }

  // ---- rule compilation -------------------------------------------------------
  private entOf(level: Level): (row: number) => number {
    const { rowPos, posAcct, posSec } = this.ds!;
    return level === "position" ? (r) => rowPos[r] : level === "security" ? (r) => posSec[rowPos[r]] : (r) => posAcct[rowPos[r]];
  }
  private entCount(level: Level) { const d = this.ds!; return level === "position" ? d.P : level === "security" ? d.S : d.A; }
  private metricGetter(metric: Metric, info: Info): (row: number) => number {
    const d = this.ds!;
    if (info === "pit") { const a = d[metric]; return (r) => a[r]; }
    const { rowPos, posSec } = d;
    if (metric === "weight") return (r) => d.hindW[rowPos[r]];
    if (metric === "vol63") return (r) => d.hindVol[posSec[rowPos[r]]];
    return (r) => d.hindRet[posSec[rowPos[r]]];
  }
  private filter(src: Members, pred: (row: number, i: number) => boolean): Members {
    const n = src.idx.length;
    const idx = new Uint32Array(n);
    const w = src.w ? new Float32Array(n) : null;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const r = src.idx[i];
      if (pred(r, i)) { idx[k] = r; if (w) w[k] = src.w![i]; k++; }
    }
    return { idx: idx.slice(0, k), w: w ? w.slice(0, k) : null };
  }

  /** Select ranks [lo,hi] (0 = best) among entities scored by `metric`; hi/lo may depend on the valid count m. */
  private rankSelect(src: Members, level: Level, metric: Metric, info: Info, range: (m: number) => [number, number]): Members {
    const ds = this.ds!;
    const get = this.metricGetter(metric, info), ent = this.entOf(level);
    const isSum = metric === "weight";
    const cur = ++this.stampCtr;
    const { stamp, sum, wsum, touched } = this;
    let m = 0;
    const n = src.idx.length;
    for (let i = 0; i < n; i++) {
      const r = src.idx[i], v = get(r);
      if (v !== v) continue; // NaN: not enough history yet -> not rankable
      const e = ent(r), w = src.w ? src.w[i] : ds.weight[r];
      if (stamp[e] !== cur) { stamp[e] = cur; sum[e] = 0; wsum[e] = 0; touched[m++] = e; }
      if (isSum) sum[e] += v; else { sum[e] += v * w; wsum[e] += w; }
    }
    if (m === 0) return EMPTY;
    const scores = new Float64Array(m);
    for (let i = 0; i < m; i++) { const e = touched[i]; scores[i] = isSum ? sum[e] : wsum[e] > 0 ? sum[e] / wsum[e] : -Infinity; }
    let [lo, hi] = range(m);
    lo = Math.max(0, lo); hi = Math.min(m - 1, hi);
    if (hi < lo) return EMPTY;
    const sorted = scores.slice().sort(); // native numeric sort, ascending
    const tHi = sorted[m - 1 - lo], tLo = sorted[m - 1 - hi];
    const flags = new Uint8Array(m);
    if (tHi === tLo) {
      let q = hi - lo + 1;
      for (let i = 0; i < m && q > 0; i++) if (scores[i] === tHi) { flags[i] = 1; q--; }
    } else {
      let qHi = 0, qLo = 0;
      for (let r = lo; r <= hi && sorted[m - 1 - r] === tHi; r++) qHi++;
      for (let r = hi; r >= lo && sorted[m - 1 - r] === tLo; r--) qLo++;
      for (let i = 0; i < m; i++) {
        const v = scores[i];
        if (v > tLo && v < tHi) flags[i] = 1;
        else if (v === tHi && qHi > 0) { flags[i] = 1; qHi--; }
        else if (v === tLo && qLo > 0) { flags[i] = 1; qLo--; }
      }
    }
    const { selStamp } = this;
    for (let i = 0; i < m; i++) if (flags[i]) selStamp[touched[i]] = cur;
    return this.filter(src, (r) => selStamp[ent(r)] === cur);
  }

  private condPred(c: Cond): (row: number) => boolean {
    const ds = this.ds!;
    const f = ds.fields.find((x) => x.name === c.field);
    if (!f) throw new Error("Unknown field " + c.field);
    const { rowPos, posAcct, posSec } = ds;
    if (f.kind === "cat") {
      const dictV = ds.dict[c.field];
      const wanted = new Set((c.op === "in" ? c.value.split(",") : [c.value]).map((s) => s.trim()));
      const mask = new Uint8Array(256);
      dictV.forEach((v, i) => { if (wanted.has(v)) mask[i] = 1; });
      const neg = c.op === "neq";
      const codes = f.entity === "account" ? ds.accCodes[c.field] : ds.secCodes[c.field];
      const ent = f.entity === "account" ? (r: number) => posAcct[rowPos[r]] : (r: number) => posSec[rowPos[r]];
      return neg ? (r) => !mask[codes[ent(r)]] : (r) => mask[codes[ent(r)]] === 1;
    }
    const arr = ds[c.field as Metric];
    const x = Number(c.value) / 100; // metrics are entered as percentages
    return c.op === "lt" ? (r) => arr[r] < x : (r) => arr[r] > x;
  }

  compile(rule: Rule): Applier {
    const ds = this.ds!;
    const { rowPos, posAcct, posSec } = ds;
    switch (rule.t) {
      case "account":
      case "security": {
        const isAcc = rule.t === "account";
        const dictV = ds.dict[rule.field];
        if (!dictV) throw new Error("Unknown field " + rule.field);
        const mask = new Uint8Array(256);
        dictV.forEach((v, i) => { if (rule.values.includes(v)) mask[i] = 1; });
        const codes = isAcc ? ds.accCodes[rule.field] : ds.secCodes[rule.field];
        return (_d, src) => this.filter(src, isAcc ? (r) => mask[codes[posAcct[rowPos[r]]]] === 1 : (r) => mask[codes[posSec[rowPos[r]]]] === 1);
      }
      case "returns": {
        const get = this.metricGetter(rule.metric, rule.info), x = rule.threshold / 100;
        return rule.op === "gt" ? (_d, src) => this.filter(src, (r) => get(r) > x) : (_d, src) => this.filter(src, (r) => get(r) < x);
      }
      case "topN": return (_d, src) => this.rankSelect(src, rule.level, rule.metric, rule.info, () => [0, rule.n - 1]);
      case "bottomN": return (_d, src) => this.rankSelect(src, rule.level, rule.metric, rule.info, (m) => [m - rule.n, m - 1]);
      case "rank": return (_d, src) => this.rankSelect(src, rule.level, rule.metric, rule.info, () => [rule.from - 1, rule.to - 1]);
      case "percentile": return (_d, src) => this.rankSelect(src, rule.level, rule.metric, rule.info, (m) => [Math.floor((m * rule.from) / 100), Math.ceil((m * rule.to) / 100) - 1]);
      case "logical": {
        const preds = rule.conds.map((c) => this.condPred(c));
        if (!preds.length) return (_d, src) => src;
        return rule.join === "AND"
          ? (_d, src) => this.filter(src, (r) => { for (let i = 0; i < preds.length; i++) if (!preds[i](r)) return false; return true; })
          : (_d, src) => this.filter(src, (r) => { for (let i = 0; i < preds.length; i++) if (preds[i](r)) return true; return false; });
      }
      case "explicit": {
        const isAcc = rule.level === "account";
        const mask = new Uint8Array(isAcc ? ds.A : ds.S);
        const map = isAcc ? ds.accIndex : ds.secIndex;
        for (const id of rule.ids) { const i = map.get(id.trim().toUpperCase()); if (i !== undefined) mask[i] = 1; }
        return (_d, src) => this.filter(src, isAcc ? (r) => mask[posAcct[rowPos[r]]] === 1 : (r) => mask[posSec[rowPos[r]]] === 1);
      }
      case "aggregation": {
        const factor = new Float32Array(ds.A).fill(-1);
        for (const it of rule.items) { const i = ds.accIndex.get(it.id.trim().toUpperCase()); if (i !== undefined) factor[i] = it.factor; }
        return (_d, src) => {
          const kept = this.filter(src, (r) => factor[posAcct[rowPos[r]]] >= 0);
          const n = kept.idx.length, tot = new Float64Array(ds.A);
          const base = (i: number) => (kept.w ? kept.w[i] : ds.weight[kept.idx[i]]);
          for (let i = 0; i < n; i++) tot[posAcct[rowPos[kept.idx[i]]]] += base(i);
          const w = new Float32Array(n);
          for (let i = 0; i < n; i++) { const a = posAcct[rowPos[kept.idx[i]]]; w[i] = tot[a] > 0 ? (base(i) / tot[a]) * factor[a] : 0; }
          return { idx: kept.idx, w };
        };
      }
      case "dated": {
        const lowerBound = (s: string) => { let lo = 0, hi = ds.D; while (lo < hi) { const m = (lo + hi) >> 1; if (ds.dates[m] < s) lo = m + 1; else hi = m; } return lo; };
        const segs = rule.segments.map((s) => ({ from: lowerBound(s.from), to: lowerBound(s.to + "￿") - 1, ap: this.compile(s.rule) }));
        return (day, src) => {
          for (let i = segs.length - 1; i >= 0; i--) if (day >= segs[i].from && day <= segs[i].to) return segs[i].ap(day, src);
          return EMPTY; // outside every effective-dated segment the node has no constituents
        };
      }
    }
  }

  private applier(n: TNode): Applier {
    if (!n.rule) return (_d, s) => s;
    if (!n.applier || n.ver !== this.dsVer) { n.applier = this.compile(n.rule); n.ver = this.dsVer; }
    return n.applier;
  }

  rootMembers(day: number): Members {
    const ds = this.ds!;
    const a = ds.dayOff[day], b = ds.dayOff[day + 1];
    const idx = new Uint32Array(b - a);
    for (let i = 0; i < idx.length; i++) idx[i] = a + i;
    return { idx, w: null };
  }

  private stats(m: Members) {
    const ds = this.ds!, n = m.idx.length;
    let ws = 0, rs = 0;
    for (let i = 0; i < n; i++) { const r = m.idx[i], w = m.w ? m.w[i] : ds.weight[r]; ws += w; rs += w * ds.ret1d[r]; }
    return { count: n, ws, ret: ws > 0 ? rs / ws : 0 };
  }

  private path(id: string): TNode[] {
    const out: TNode[] = [];
    let cur = this.nodes.get(id);
    while (cur) { out.unshift(cur); cur = cur.parent ? this.nodes.get(cur.parent) : undefined; }
    return out;
  }

  private chain(day: number, p: TNode[]): Members {
    let m = this.rootMembers(day);
    for (let i = 1; i < p.length; i++) m = this.applier(p[i])(day, m);
    return m;
  }

  private alive(key: string, id: number) { if (this.latest[key] !== id) throw ABORT; }

  /** Walk the whole tree for one date (DFS, only the current path's member lists are alive). */
  private async walk(day: number, key: string, reqId: number, out: { ids: string[]; count: Int32Array; weight: Float32Array; ret: Float32Array } | null): Promise<{ touched: number; nodes: number }> {
    const root = [...this.nodes.values()].find((n) => !n.parent);
    if (!root) return { touched: 0, nodes: 0 };
    let touched = 0, k = 0, last = performance.now();
    const visit = async (n: TNode, src: Members): Promise<void> => {
      const m = n.parent === null ? src : this.applier(n)(day, src);
      touched += m.idx.length;
      const i = k++;
      if (out) { const s = this.stats(m); out.ids[i] = n.id; out.count[i] = s.count; out.weight[i] = s.ws; out.ret[i] = s.ret; }
      for (const c of n.children) {
        const child = this.nodes.get(c);
        if (!child) continue;
        if (performance.now() - last > SLICE_MS) { await sleep0(); this.alive(key, reqId); last = performance.now(); }
        await visit(child, m);
      }
    };
    await visit(root, this.rootMembers(day));
    return { touched, nodes: k };
  }

  async slice(day: number, reqId: number): Promise<SliceResult | null> {
    const t0 = performance.now();
    this.latest.slice = reqId;
    const n = this.nodes.size;
    const out = { ids: new Array<string>(n), count: new Int32Array(n), weight: new Float32Array(n), ret: new Float32Array(n) };
    try {
      const { touched, nodes } = await this.walk(day, "slice", reqId, out);
      return { day, ids: out.ids.slice(0, nodes), count: out.count.slice(0, nodes), weight: out.weight.slice(0, nodes), ret: out.ret.slice(0, nodes), ms: performance.now() - t0, rowsTouched: touched };
    } catch (e) { if (e === ABORT) return null; throw e; }
  }

  async series(id: string, reqId: number): Promise<SeriesResult | null> {
    const ds = this.ds!, t0 = performance.now();
    this.latest.series = reqId;
    const p = this.path(id);
    const D = ds.D;
    const count = new Int32Array(D), weight = new Float32Array(D), nav = new Float32Array(D), overlap = new Float32Array(D);
    // membership of the latest date, by position: "what if we assumed today's constituents had always been there?"
    const latest = this.chain(D - 1, p), latestMask = new Uint8Array(ds.P);
    for (let i = 0; i < latest.idx.length; i++) latestMask[ds.rowPos[latest.idx[i]]] = 1;
    let level = 100, last = performance.now();
    try {
      for (let d = 0; d < D; d++) {
        const m = this.chain(d, p), s = this.stats(m);
        count[d] = s.count; weight[d] = s.ws;
        level *= 1 + s.ret; nav[d] = level;
        let hit = 0;
        for (let i = 0; i < m.idx.length; i++) hit += latestMask[ds.rowPos[m.idx[i]]];
        overlap[d] = m.idx.length ? hit / m.idx.length : 0;
        if (performance.now() - last > SLICE_MS) { await sleep0(); this.alive("series", reqId); last = performance.now(); }
      }
    } catch (e) { if (e === ABORT) return null; throw e; }
    return { count, weight, nav, overlapLatest: overlap, ms: performance.now() - t0 };
  }

  /**
   * Whole-tree picture for one date, breadth-first so shallow levels always win the node `budget`.
   * Every drawn parent reports how many of its rows its children jointly cover; rows no child takes are "pending".
   */
  overview(day: number, budget: number, maxDepth: number): OverviewResult {
    const ds = this.ds!, t0 = performance.now();
    const root = [...this.nodes.values()].find((n) => !n.parent);
    if (!root) return { day, nodes: [], total: 0, cut: false, ms: 0 };
    const out: OverviewNode[] = [], q: { n: TNode; m: Members; i: number }[] = [];
    const rm = this.rootMembers(day), base = ds.dayOff[day];
    const hits = new Uint8Array(ds.dayOff[day + 1] - base);
    out.push({ id: root.id, parent: -1, depth: 0, count: rm.idx.length, covered: -1, overlap: 0, kids: root.children.length, shown: 0, more: 0 });
    q.push({ n: root, m: rm, i: 0 });
    let cut = false;
    for (let qi = 0; qi < q.length; qi++) {
      const { n, m, i } = q[qi];
      const kids = n.children.map((id) => this.nodes.get(id)).filter((x): x is TNode => !!x);
      if (!kids.length) continue;
      hits.fill(0);
      const km = kids.map((k) => this.applier(k)(day, m));
      for (const mm of km) for (let j = 0; j < mm.idx.length; j++) { const k = mm.idx[j] - base; if (hits[k] < 255) hits[k]++; }
      let cov = 0, ov = 0;
      for (let j = 0; j < m.idx.length; j++) { const h = hits[m.idx[j] - base]; if (h > 0) cov++; if (h > 1) ov++; }
      out[i].covered = cov; out[i].overlap = ov;
      if (out[i].depth >= maxDepth || out.length >= budget) { cut = true; continue; }
      const room = budget - out.length, fan = Math.min(kids.length, 24, room);
      const showN = kids.length <= fan ? kids.length : Math.max(1, fan - 1);
      for (let j = 0; j < showN; j++) {
        out.push({ id: kids[j].id, parent: i, depth: out[i].depth + 1, count: km[j].idx.length, covered: -1, overlap: 0, kids: kids[j].children.length, shown: 0, more: 0 });
        q.push({ n: kids[j], m: km[j], i: out.length - 1 });
      }
      out[i].shown = showN;
      if (showN < kids.length) {
        let sum = 0; for (let j = showN; j < kids.length; j++) sum += km[j].idx.length;
        out.push({ id: "more:" + n.id, parent: i, depth: out[i].depth + 1, count: sum, covered: -1, overlap: 0, kids: 0, shown: 0, more: kids.length - showN });
        cut = true;
      }
    }
    return { day, nodes: out, total: this.nodes.size, cut, ms: performance.now() - t0 };
  }

  /** Do the children of `parentId` jointly cover every row of the parent on `day`? */
  coverageAt(parentId: string, day: number, withChildren = true): CoverageResult {
    const ds = this.ds!, t0 = performance.now();
    const node = this.nodes.get(parentId)!;
    const parent = this.chain(day, this.path(parentId));
    const base = ds.dayOff[day], n = parent.idx.length;
    const rowW = new Float32Array(ds.dayOff[day + 1] - base), hits = new Uint8Array(rowW.length);
    let pw = 0;
    for (let i = 0; i < n; i++) { const w = parent.w ? parent.w[i] : ds.weight[parent.idx[i]]; rowW[parent.idx[i] - base] = w; pw += w; }
    const children: CoverageResult["children"] = [];
    for (const cid of node.children) {
      const c = this.nodes.get(cid); if (!c) continue;
      const m = this.applier(c)(day, parent);
      let cw = 0;
      for (let i = 0; i < m.idx.length; i++) { const k = m.idx[i] - base; if (hits[k] < 255) hits[k]++; cw += rowW[k]; }
      if (withChildren) children.push({ id: cid, count: m.idx.length, weight: cw });
    }
    let cov = 0, covW = 0, ov = 0;
    for (let i = 0; i < n; i++) { const k = parent.idx[i] - base, h = hits[k]; if (h > 0) { cov++; covW += rowW[k]; if (h > 1) ov++; } }
    return { day, parentCount: n, parentWeight: pw, coveredCount: cov, coveredWeight: covW, overlapCount: ov, children, ms: performance.now() - t0 };
  }

  async coverageSeries(parentId: string, reqId: number): Promise<CoverageSeries | null> {
    const ds = this.ds!, t0 = performance.now();
    this.latest.covseries = reqId;
    const count = new Float32Array(ds.D), weight = new Float32Array(ds.D);
    let last = performance.now();
    try {
      for (let d = 0; d < ds.D; d++) {
        const r = this.coverageAt(parentId, d, false);
        count[d] = r.parentCount ? r.coveredCount / r.parentCount : 1;
        weight[d] = r.parentWeight > 0 ? r.coveredWeight / r.parentWeight : 1;
        if (performance.now() - last > SLICE_MS) { await sleep0(); this.alive("covseries", reqId); last = performance.now(); }
      }
    } catch (e) { if (e === ABORT) return null; throw e; }
    return { count, weight, ms: performance.now() - t0 };
  }

  preview(parentId: string, rule: Rule, day: number): PreviewResult {
    const t0 = performance.now();
    const parent = this.chain(day, this.path(parentId));
    const out = this.compile(rule)(day, parent);
    return { parentCount: parent.idx.length, count: out.idx.length, weight: this.stats(out).ws, ms: performance.now() - t0 };
  }

  /** Full backtest: evaluate every node on every date (the heaviest realistic operation). */
  async materialize(reqId: number, onProgress: (f: number) => void): Promise<MaterializeResult> {
    const ds = this.ds!, t0 = performance.now();
    this.latest.materialize = reqId;
    let rows = 0, nodes = 0, cancelled = false, lastP = 0;
    try {
      for (let d = 0; d < ds.D; d++) {
        const r = await this.walk(d, "materialize", reqId, null);
        rows += r.touched; nodes = r.nodes;
        const now = performance.now();
        if (now - lastP > 120) { onProgress((d + 1) / ds.D); lastP = now; await sleep0(); this.alive("materialize", reqId); }
      }
    } catch (e) { if (e === ABORT) cancelled = true; else throw e; }
    const ms = performance.now() - t0;
    return { nodes, days: ds.D, memberRows: rows, ms, rowsPerSec: rows / (ms / 1000), cancelled };
  }
}
