/// <reference lib="webworker" />
import { generateDataset, metaOf } from "./dataset";
import { Engine } from "./engine";

const engine = new Engine();
const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (e: MessageEvent) => {
  const { id, type, payload } = e.data as { id: number; type: string; payload: any };
  const reply = (body: unknown, transfer: Transferable[] = []) => ctx.postMessage({ id, ok: true, body }, transfer);
  try {
    switch (type) {
      case "generate": {
        engine.clearTree();
        let last = 0;
        const ds = generateDataset(payload.rows, payload.seed ?? 42, (f) => {
          const now = performance.now();
          if (now - last > 100) { last = now; ctx.postMessage({ id, progress: f }); }
        });
        engine.setDataset(ds);
        reply(metaOf(ds));
        break;
      }
      case "reset": engine.clearTree(); reply(true); break;
      case "upsert": engine.upsert(payload); reply(engine.nodes.size); break;
      case "remove": engine.remove(payload); reply(engine.nodes.size); break;
      case "slice": {
        const r = await engine.slice(payload.day, id);
        r ? reply(r, [r.count.buffer, r.weight.buffer, r.ret.buffer]) : reply(null);
        break;
      }
      case "series": {
        const r = await engine.series(payload.id, id);
        r ? reply(r, [r.count.buffer, r.weight.buffer, r.nav.buffer, r.overlapLatest.buffer]) : reply(null);
        break;
      }
      case "overview": reply(engine.overview(payload.day, payload.budget, payload.maxDepth)); break;
      case "coverage": reply(engine.coverageAt(payload.id, payload.day)); break;
      case "covseries": {
        const r = await engine.coverageSeries(payload.id, id);
        r ? reply(r, [r.count.buffer, r.weight.buffer]) : reply(null);
        break;
      }
      case "preview": reply(engine.preview(payload.parent, payload.rule, payload.day)); break;
      case "materialize":
        reply(await engine.materialize(id, (f) => ctx.postMessage({ id, progress: f })));
        break;
      case "cancel": engine.latest[payload.key] = -1; reply(true); break;
      default: throw new Error("unknown message " + type);
    }
  } catch (err) {
    ctx.postMessage({ id, ok: false, error: (err as Error).message });
  }
};
