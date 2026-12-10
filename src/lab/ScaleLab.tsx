import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Activity, FolderTree, Play, Square } from "lucide-react";
import { EngineClient } from "../engine/client";
import { buildStressTree } from "../engine/stressTree";
import type { CoverageResult, CoverageSeries, DatasetMeta, NodeDef, OverviewResult, Rule, SeriesResult, SliceResult } from "../engine/types";
import Chart from "./Chart";
import ContextMenu, { MenuItem } from "./ContextMenu";
import { defaultRule, describe, RULE_MENU, usesHindsight } from "./describe";
import { statsBetween, startFrameMonitor, WindowStats } from "./frames";
import Hud from "./Hud";
import RuleDialog from "./RuleDialog";
import FlowView, { CoverageMeter } from "./FlowView";
import { TreeStore } from "./store";
import TreeView from "./TreeView";

const TAGS: Record<string, string> = { account: "ACCOUNT", security: "SECURITY", returns: "RETURNS", topN: "TOP-N", bottomN: "BOTTOM-N", rank: "RANK", percentile: "PERCENTILE", dated: "EFFECTIVE-DATED", logical: "LOGICAL", explicit: "EXPLICIT", aggregation: "FACTORS" };
const ROW_SIZES = [100_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000];
const NODE_SIZES = [100, 1_000, 10_000, 50_000];
const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
type Stage = { name: string; ms: number; stats: WindowStats; note: string };
type Dialog = { mode: "add" | "edit"; parent: string; id?: string; rule: Rule } | null;

export default function ScaleLab() {
  const store = useMemo(() => new TreeStore(), []);
  const version = useSyncExternalStore(store.subscribe, () => store.version);
  const clientRef = useRef<EngineClient | null>(null);
  const [client, setClient] = useState<EngineClient | null>(null);
  const [busy, setBusy] = useState(0);
  const [meta, setMeta] = useState<DatasetMeta | null>(null);
  const [rowsTarget, setRowsTarget] = useState(1_000_000);
  const [nodesTarget, setNodesTarget] = useState(1_000);
  const [gen, setGen] = useState<number | null>(null);
  const [day, setDay] = useState(0);
  const dayRef = useRef(0);
  const [slice, setSlice] = useState<{ r: SliceResult; idx: Map<string, number> } | null>(null);
  const [selected, setSelected] = useState("root");
  const selRef = useRef("root");
  const [series, setSeries] = useState<SeriesResult | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; pending?: boolean } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [last, setLast] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [bt, setBt] = useState<number | null>(null);
  const [btResult, setBtResult] = useState("");
  const [report, setReport] = useState<Stage[] | null>(null);
  const [stressing, setStressing] = useState("");
  const treeRef = useRef<HTMLDivElement>(null);
  const [treeRev, setTreeRev] = useState(0);
  const [cov, setCov] = useState<{ r: CoverageResult; play: number } | null>(null);
  const [covSeries, setCovSeries] = useState<CoverageSeries | null>(null);
  const playRef = useRef(0), wantPlay = useRef(true);
  const [ovw, setOvw] = useState<OverviewResult | null>(null);
  const [budget, setBudget] = useState(40);
  const metaRef = useRef<DatasetMeta | null>(null);
  metaRef.current = meta;
  const note = (k: string, v: number) => setLast((l) => ({ ...l, [k]: v }));

  // ---- worker lifecycle -------------------------------------------------------
  useEffect(() => {
    startFrameMonitor();
    const c = new EngineClient();
    c.onBusy = setBusy;
    clientRef.current = c; setClient(c);
    return () => { c.terminate(); clientRef.current = null; };
  }, []);

  const refreshSlice = useCallback(async (d = dayRef.current) => {
    const c = clientRef.current; if (!c) return;
    try {
      const r = await c.slice(d);
      if (!r) return; // superseded by a newer request
      const idx = new Map<string, number>(); r.ids.forEach((id, i) => idx.set(id, i));
      setSlice({ r, idx }); note("slice", r.ms); setError("");
    } catch (e) { setError((e as Error).message); }
  }, []);
  const loadSeries = useCallback(async (id: string) => {
    const c = clientRef.current; if (!c) return;
    setSeries(null);
    try { const r = await c.series(id); if (r && selRef.current === id) { setSeries(r); note("history", r.ms); } } catch (e) { setError((e as Error).message); }
  }, []);
  const select = useCallback((id: string) => { wantPlay.current = true; selRef.current = id; setSelected(id); loadSeries(id); }, [loadSeries]);

  /** push the entire tree to the worker (chunked so no single message is huge) */
  const syncAll = useCallback(async (defs: NodeDef[]) => {
    const c = clientRef.current!;
    await c.reset();
    for (let i = 0; i < defs.length; i += 5000) await c.upsert(defs.slice(i, i + 5000));
  }, []);

  const generate = useCallback(async (rows: number) => {
    const c = clientRef.current; if (!c) return null;
    setGen(0); setSlice(null); setSeries(null);
    try {
      const t0 = performance.now();
      const m = await c.generate(rows, setGen);
      note("generate", performance.now() - t0);
      store.reset(); await syncAll(store.defs());
      setMeta(m); const d = m.days - 1; dayRef.current = d; setDay(d);
      selRef.current = "root"; setSelected("root");
      wantPlay.current = true; setTreeRev((v) => v + 1);
      await refreshSlice(d); loadSeries("root");
      return m;
    } catch (e) { setError((e as Error).message); return null; }
    finally { setGen(null); }
  }, [store, syncAll, refreshSlice, loadSeries]);

  useEffect(() => { if (client) generate(1_000_000); }, [client]); // eslint-disable-line react-hooks/exhaustive-deps

  // coverage of the selected sack: does the union of its children make up the whole parent?
  useEffect(() => {
    const c = clientRef.current; if (!c || !meta) return;
    let live = true;
    const h = requestAnimationFrame(async () => {
      try {
        const r = await c.coverage(selected, day);
        if (!live) return;
        const play = wantPlay.current ? ++playRef.current : playRef.current; wantPlay.current = false;
        setCov({ r, play });
      } catch (e) { setError((e as Error).message); }
    });
    return () => { live = false; cancelAnimationFrame(h); };
  }, [selected, day, treeRev, meta]);
  useEffect(() => {
    const c = clientRef.current; if (!c || !meta) return;
    let live = true;
    const h = requestAnimationFrame(() => c.overview(day, budget).then((r) => { if (live) setOvw(r); }).catch((e) => setError(e.message)));
    return () => { live = false; cancelAnimationFrame(h); };
  }, [day, treeRev, meta, budget]);
  useEffect(() => {
    const c = clientRef.current; if (!c || !meta) return;
    let live = true; setCovSeries(null);
    c.coverageSeries(selected).then((r) => { if (live && r) setCovSeries(r); }).catch(() => {});
    return () => { live = false; };
  }, [selected, treeRev, meta]);

  // ---- tree mutations ---------------------------------------------------------
  const addNode = async (parent: string, rule: Rule) => {
    const id = store.add(parent, rule);
    try { await clientRef.current!.upsert([store.def(id)]); } catch (e) { setError((e as Error).message); }
    wantPlay.current = true; setTreeRev((v) => v + 1);
    select(parent); refreshSlice(); // stay on the parent so the pour into the new child is visible
  };
  const editNode = async (id: string, rule: Rule) => {
    store.update(id, rule);
    try { await clientRef.current!.upsert([store.def(id)]); } catch (e) { setError((e as Error).message); }
    wantPlay.current = true; setTreeRev((v) => v + 1);
    refreshSlice(); loadSeries(id);
  };
  const deleteNode = async (id: string) => {
    const parent = store.nodes.get(id)!.parent!;
    const ids = store.removeSubtree(id);
    await clientRef.current!.remove(ids);
    wantPlay.current = true; setTreeRev((v) => v + 1);
    select(parent); refreshSlice();
  };
  const loadStressTree = async (n: number, m = metaRef.current!) => {
    const defs = buildStressTree(m, n);
    store.load(defs);
    const t0 = performance.now();
    await syncAll(defs);
    note("tree sync", performance.now() - t0);
    selRef.current = "root"; setSelected("root"); wantPlay.current = true; setTreeRev((v) => v + 1);
    await refreshSlice(); loadSeries("root");
    return defs;
  };

  // ---- as-of date scrubbing (requests coalesce per frame; worker drops superseded ones) -----
  const scrubRaf = useRef(0);
  const onDay = (d: number) => {
    dayRef.current = d; setDay(d);
    if (!scrubRaf.current) scrubRaf.current = requestAnimationFrame(() => { scrubRaf.current = 0; refreshSlice(); });
  };

  // ---- backtest ---------------------------------------------------------------
  const runBacktest = async (): Promise<string> => {
    const c = clientRef.current!;
    setBt(0); setBtResult("");
    try {
      const r = await c.materialize(setBt);
      const s = `${r.nodes.toLocaleString()} nodes × ${r.days} dates → ${(r.memberRows / 1e6).toFixed(1)}M member-rows in ${(r.ms / 1000).toFixed(1)} s (${(r.rowsPerSec / 1e6).toFixed(1)}M rows/s)${r.cancelled ? " — cancelled" : ""}`;
      setBtResult(s); return s;
    } catch (e) { setError((e as Error).message); return "failed"; }
    finally { setBt(null); }
  };

  // ---- automated stress test ----------------------------------------------------
  const stressTest = async (rowsN = rowsTarget, nodesN = nodesTarget) => {
    const stages: Stage[] = [];
    const run = async (name: string, fn: () => Promise<string | void>) => {
      setStressing(name);
      await nextFrame();
      const t0 = performance.now(), n = (await fn()) || "", t1 = performance.now();
      stages.push({ name, ms: t1 - t0, stats: statsBetween(t0, t1), note: n });
    };
    setReport(null);
    try {
      await run(`Generate ${rowsN.toLocaleString()} rows`, async () => { const m = await generate(rowsN); return m ? `${m.positions.toLocaleString()} positions, ${(m.bytes / 1048576).toFixed(0)} MB` : "failed"; });
      const m = metaRef.current!;
      let defs: NodeDef[] = [];
      await run(`Build ${nodesN.toLocaleString()}-node hierarchy`, async () => { defs = await loadStressTree(nodesN, m); return `${defs.length.toLocaleString()} nodes synced`; });
      await run("Expand all + render", async () => { store.expandAll(); await nextFrame(); await nextFrame(); return `${store.visible().length.toLocaleString()} visible rows`; });
      await run("Scrub as-of date (120 frames)", async () => {
        for (let i = 0; i < 120; i++) { onDay(Math.floor(((i * 7) % 100) / 100 * (m.days - 1))); await nextFrame(); }
        await refreshSlice(); return "worker drops superseded requests";
      });
      await run("Scroll tree while full backtest runs", async () => {
        const p = runBacktest(), el = treeRef.current!;
        const t0 = performance.now();
        while (performance.now() - t0 < 4000) {
          const f = ((performance.now() - t0) / 4000);
          el.scrollTop = (f < 0.5 ? f * 2 : 2 - f * 2) * (el.scrollHeight - el.clientHeight);
          await nextFrame();
        }
        return await p;
      });
      await run("Select 10 deep nodes (history each)", async () => {
        const leaves = defs.filter((d) => !store.nodes.get(d.id)!.children.length);
        let ms = 0;
        for (let i = 0; i < 10 && leaves.length; i++) {
          const id = leaves[Math.floor((i / 10) * leaves.length)].id;
          selRef.current = id; setSelected(id);
          const t = performance.now(); const r = await clientRef.current!.series(id); ms += performance.now() - t;
          if (r) setSeries(r);
          await nextFrame();
        }
        return `avg ${(ms / 10).toFixed(0)} ms per history`;
      });
      // Control: proves the monitor can see a stall. This stage is EXPECTED to be flagged janky.
      await run("Control: block main thread 250 ms (expect janky)", async () => {
        await nextFrame(); await nextFrame();
        const t = performance.now(); while (performance.now() - t < 250) { /* spin */ }
        await nextFrame(); await nextFrame();
        return "instrument check, not a result";
      });
    } catch (e) { setError((e as Error).message); }
    setStressing(""); setReport(stages);
    console.log("STRESS_REPORT\n" + stages.map((s) => `${s.name.padEnd(44)} ${(s.ms / 1000).toFixed(2)}s  p95 ${s.stats.p95.toFixed(1)}ms  worst ${s.stats.worst.toFixed(0)}ms  long-tasks ${s.stats.longTasks}  ${s.note}`).join("\n") + "\nSTRESS_DONE");
  };
  // `#/lab?autostress=ROWS,NODES` runs the stress test unattended (handy for CI / screen recordings)
  const autoRan = useRef(false);
  useEffect(() => {
    const m = /autostress=(\d+),(\d+)/.exec(location.hash);
    if (m && meta && !autoRan.current) { autoRan.current = true; setRowsTarget(+m[1]); setNodesTarget(+m[2]); stressTest(+m[1], +m[2]); }
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const verdict = (s: WindowStats) => (s.p95 <= 20 && s.worst <= 100 ? "smooth" : s.p95 <= 33 && s.worst <= 250 ? "minor jank" : "janky");
  const reportText = report ? report.map((s) => `${s.name.padEnd(44)} ${(s.ms / 1000).toFixed(2)}s  p95 ${s.stats.p95.toFixed(1)}ms  worst ${s.stats.worst.toFixed(0)}ms  long-tasks ${s.stats.longTasks}  ${verdict(s.stats)}  ${s.note}`).join("\n") : "";

  // ---- menus ------------------------------------------------------------------
  const menuItems = (id: string): MenuItem[] => {
    const m = metaRef.current!;
    const items: MenuItem[] = RULE_MENU.map((r) => ({ key: r.t, label: r.label, sub: r.example, onClick: () => setDialog({ mode: "add", parent: id, rule: defaultRule(r.t, m) }) }));
    if (id !== "root") {
      const n = store.subtree(id).length;
      items.push({ key: "edit", label: "Edit this node's rule…", sep: true, onClick: () => setDialog({ mode: "edit", parent: store.nodes.get(id)!.parent!, id, rule: store.nodes.get(id)!.rule! }) });
      items.push({ key: "del", label: `Delete branch (${n.toLocaleString()} node${n === 1 ? "" : "s"})`, danger: true, onClick: () => deleteNode(id) });
    }
    return items;
  };

  const rows = store.visible();
  const stat = (id: string) => { if (!slice) return undefined; const i = slice.idx.get(id); return i === undefined ? undefined : { count: slice.r.count[i], weight: slice.r.weight[i] }; };
  const node = store.nodes.get(selected) ?? store.nodes.get("root")!;
  const crumbs: string[] = []; for (let n: typeof node | undefined = node; n; n = n.parent ? store.nodes.get(n.parent) : undefined) crumbs.unshift(n.id === "root" ? "Data pile" : describe(n.rule));
  const ns = stat(node.id);
  const rootLabel = meta ? `Data pile · ${meta.rows.toLocaleString()} rows · ${meta.days} days · ${meta.positions.toLocaleString()} positions` : "Data pile · generating…";
  void version;

  return (
    <div className="lab">
      <header className="lab-top">
        <div>
          <a className="lab-back" href="#/">← Classic builder</a>
          <h1><FolderTree size={20} /> Scale Lab <span className="beta">STRESS TEST</span></h1>
          <p>Right-click the data pile (or any node) to branch out with a construction rule. All data lives in a Web Worker; the UI only receives per-node summaries.</p>
        </div>
        <div className="lab-controls">
          <label className="lab-f"><span>Data points</span>
            <select value={rowsTarget} onChange={(e) => setRowsTarget(Number(e.target.value))} disabled={gen !== null || !!stressing}>{ROW_SIZES.map((n) => <option key={n} value={n}>{n >= 1e6 ? n / 1e6 + "M" : n / 1e3 + "K"} rows</option>)}</select></label>
          <button className="secondary" disabled={gen !== null || !!stressing} onClick={() => generate(rowsTarget)}>{gen !== null ? `Generating ${(gen * 100).toFixed(0)}%` : "Generate"}</button>
          <label className="lab-f"><span>Stress tree</span>
            <select value={nodesTarget} onChange={(e) => setNodesTarget(Number(e.target.value))} disabled={!!stressing}>{NODE_SIZES.map((n) => <option key={n} value={n}>{n.toLocaleString()} nodes</option>)}</select></label>
          <button className="secondary" disabled={!meta || gen !== null || !!stressing} onClick={() => loadStressTree(nodesTarget)}>Build tree</button>
          <button className="secondary" disabled={!meta || !!stressing || (bt !== null)} onClick={runBacktest}>Backtest all dates</button>
          {bt !== null && <button className="secondary" onClick={() => clientRef.current!.cancel("materialize")}><Square size={13} /> Cancel {(bt * 100).toFixed(0)}%</button>}
          <button className="primary" disabled={gen !== null || !!stressing} onClick={() => stressTest()}><Play size={14} /> {stressing ? "Running…" : "Run stress test"}</button>
        </div>
      </header>

      {error && <div className="lab-error" role="alert">{error} <button onClick={() => setError("")}>dismiss</button></div>}
      {stressing && <div className="lab-banner" role="status"><Activity size={14} /> Stress test: {stressing}</div>}
      {btResult && <div className="lab-banner ok" role="status">Backtest: {btResult}</div>}

      <div className="lab-asof">
        <label htmlFor="asof"><b>As-of date</b></label>
        <input id="asof" type="range" min={0} max={meta ? meta.days - 1 : 0} value={day} disabled={!meta} onChange={(e) => onDay(Number(e.target.value))} />
        <output>{meta ? meta.dates[day] : "—"}</output>
        <span className="lab-hint">Every node shows its constituents <i>on this date</i>, evaluated with the rule effective on that date.</span>
      </div>

      {meta && <FlowView data={ovw} selected={selected} playId={cov?.play ?? 0} label={(id) => describe(store.nodes.get(id)?.rule ?? null)}
        budget={budget} onBudget={setBudget} onSelect={select} onMenu={(id, x, y, pending) => setMenu({ id, x, y, pending })}
        info={(id) => { const r = store.nodes.get(id)?.rule ?? null; return { tag: r ? TAGS[r.t] : "ALL ROWS", hind: usesHindsight(r) }; }} />}
      {meta && <CoverageMeter cov={cov?.r ?? null} series={covSeries} dates={meta.dates} nodeLabel={selected === "root" ? "Data pile" : describe(node.rule)} />}

      <main className="lab-main">
        <section className="lab-panel" aria-label="Hierarchy">
          <div className="lab-panel-head">
            <b>Hierarchy</b>
            <span>{store.nodes.size.toLocaleString()} nodes · {rows.length.toLocaleString()} visible</span>
            <span className="grow" />
            <button className="lab-link" onClick={() => store.expandAll()}>Expand all</button>
            <button className="lab-link" onClick={() => store.collapseAll()}>Collapse</button>
          </div>
          {meta ? <TreeView rows={rows} store={store} stat={stat} selected={selected} onSelect={select} onMenu={(id, x, y) => setMenu({ id, x, y })} scrollRef={treeRef} rootLabel={rootLabel} />
            : <div className="lab-empty">Generating dataset in the worker…</div>}
        </section>

        <section className="lab-panel detail" aria-label="Selected node">
          <div className="lab-panel-head"><b>Selected node</b></div>
          <div className="lab-detail">
            <nav className="lab-crumbs" aria-label="Path from the data pile">{crumbs.map((c, i) => <span key={i}>{c}</span>)}</nav>
            {meta && <>
              <div className="lab-kpis">
                <div><small>Constituents on {meta.dates[day]}</small><b>{ns ? ns.count.toLocaleString() : "…"}</b></div>
                <div><small>Total weight</small><b>{ns ? (ns.weight * 100).toFixed(1) + "%" : "…"}</b></div>
                <div><small>Whole-tree slice</small><b>{last.slice !== undefined ? last.slice.toFixed(1) + " ms" : "…"}</b></div>
                <div><small>Node history</small><b>{series ? series.ms.toFixed(0) + " ms" : "…"}</b></div>
              </div>
              <Chart series={series} dates={meta.dates} rule={node.rule} day={day} />
              {usesHindsight(node.rule) && <p className="lab-note warn"><b>Look-ahead.</b> This node (or a dated period inside it) ranks on full-sample values, so its history uses information that was not available on those dates.</p>}
              {node.rule?.t === "dated" && <p className="lab-note">Shaded bands are the effective-dated periods. Outside them this node holds nothing.</p>}
              <p className="lab-note">The red line is the share of each day's constituents that are <i>also</i> in the latest snapshot. If history had been rebuilt from today's constituents it would be 100% everywhere.</p>
              <div className="lab-actions">
                <button className="primary" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu({ id: node.id, x: b.left, y: b.bottom + 4 }); }}>Branch out…</button>
                {node.id !== "root" && <button className="secondary" onClick={() => setDialog({ mode: "edit", parent: node.parent!, id: node.id, rule: node.rule! })}>Edit rule</button>}
              </div>
            </>}
          </div>
        </section>
      </main>

      {report && (
        <section className="lab-report" aria-label="Stress test report">
          <div className="lab-panel-head"><b>Stress test report</b><span>{rowsTarget.toLocaleString()} rows · {nodesTarget.toLocaleString()} nodes · smooth = p95 ≤ 20 ms and worst ≤ 100 ms</span><span className="grow" />
            <button className="lab-link" onClick={() => navigator.clipboard?.writeText(reportText)}>Copy</button><button className="lab-link" onClick={() => setReport(null)}>Close</button></div>
          <table><thead><tr><th>Stage</th><th>Duration</th><th>Frames</th><th>p95 frame</th><th>Worst frame</th><th>Long tasks</th><th>UI verdict</th><th>Detail</th></tr></thead>
            <tbody>{report.map((s) => <tr key={s.name}><td>{s.name}</td><td>{(s.ms / 1000).toFixed(2)} s</td><td>{s.stats.frames}</td><td>{s.stats.p95.toFixed(1)} ms</td><td>{s.stats.worst.toFixed(0)} ms</td><td>{s.stats.longTasks}</td><td><span className={"v " + verdict(s.stats).replace(" ", "-")}>{verdict(s.stats)}</span></td><td>{s.note}</td></tr>)}</tbody></table>
        </section>
      )}

      <Hud info={{ rows: meta?.rows ?? 0, nodes: store.nodes.size, workerBusy: busy, bytes: meta?.bytes ?? 0, lastMs: last }} />

      {menu && meta && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
        title={menu.pending ? "Cover the pending rows with…" : menu.id === "root" ? "Segregate the data pile by…" : "Branch out from this node by…"} items={menuItems(menu.id)} />}
      {dialog && meta && client && <RuleDialog key={dialog.id ?? "new" + dialog.parent} meta={meta} client={client} parentId={dialog.parent} day={day}
        title={dialog.mode === "add" ? (dialog.parent === "root" ? "New first-level node" : "New child node") : "Edit construction rule"}
        initial={dialog.rule} saveLabel={dialog.mode === "add" ? "Create node" : "Save rule"}
        onCancel={() => setDialog(null)} onSave={(r) => { const d = dialog; setDialog(null); d.mode === "add" ? addNode(d.parent, r) : editNode(d.id!, r); }} />}
    </div>
  );
}
