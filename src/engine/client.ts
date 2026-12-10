import type { OverviewResult, CoverageResult, CoverageSeries, DatasetMeta, MaterializeResult, NodeDef, PreviewResult, Rule, SeriesResult, SliceResult } from "./types";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (f: number) => void };

/** Promise wrapper around the engine worker. Superseded slice/series requests resolve to null. */
export class EngineClient {
  private w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private seq = 0;
  private pending = new Map<number, Pending>();
  /** number of in-flight requests (for the "worker busy" indicator) */
  busy = 0;
  onBusy?: (n: number) => void;

  constructor() {
    this.w.onmessage = (e) => {
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.progress !== undefined) { p.onProgress?.(m.progress); return; }
      this.pending.delete(m.id);
      this.onBusy?.(--this.busy);
      m.ok ? p.resolve(m.body) : p.reject(new Error(m.error));
    };
  }
  private call<T>(type: string, payload: unknown, onProgress?: (f: number) => void): Promise<T> {
    const id = ++this.seq;
    this.onBusy?.(++this.busy);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.w.postMessage({ id, type, payload });
    });
  }
  generate(rows: number, onProgress?: (f: number) => void) { return this.call<DatasetMeta>("generate", { rows }, onProgress); }
  upsert(defs: NodeDef[]) { return this.call<number>("upsert", defs); }
  remove(ids: string[]) { return this.call<number>("remove", ids); }
  reset() { return this.call<boolean>("reset", null); }
  slice(day: number) { return this.call<SliceResult | null>("slice", { day }); }
  series(id: string) { return this.call<SeriesResult | null>("series", { id }); }
  overview(day: number, budget: number, maxDepth = 99) { return this.call<OverviewResult>("overview", { day, budget, maxDepth }); }
  coverage(id: string, day: number) { return this.call<CoverageResult>("coverage", { id, day }); }
  coverageSeries(id: string) { return this.call<CoverageSeries | null>("covseries", { id }); }
  preview(parent: string, rule: Rule, day: number) { return this.call<PreviewResult>("preview", { parent, rule, day }); }
  materialize(onProgress: (f: number) => void) { return this.call<MaterializeResult>("materialize", null, onProgress); }
  cancel(key: "slice" | "series" | "materialize") { return this.call<boolean>("cancel", { key }); }
  terminate() { this.w.terminate(); }
}
