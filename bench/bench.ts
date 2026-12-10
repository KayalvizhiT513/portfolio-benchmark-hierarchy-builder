// Headless benchmark: runs the exact engine the web worker runs, in Node.
//   npm run bench -- 5000000 1000
import { generateDataset, metaOf } from "../src/engine/dataset";
import { Engine } from "../src/engine/engine";
import { buildStressTree } from "../src/engine/stressTree";

const rows = Number(process.argv[2] ?? 1_000_000), nodes = Number(process.argv[3] ?? 1000);
const mb = (b: number) => (b / 1048576).toFixed(0) + " MB";
const t = (label: string, ms: number, extra = "") => console.log(label.padEnd(34), (ms.toFixed(0) + " ms").padStart(10), extra);

const ds = generateDataset(rows);
const meta = metaOf(ds);
console.log(`dataset: ${ds.N.toLocaleString()} rows, ${ds.D} days, ${ds.P} positions, ${ds.S} securities, ${ds.A} accounts, ${mb(ds.bytes)}`);
t("generate", ds.genMs);

const eng = new Engine();
eng.setDataset(ds);
const tree = buildStressTree(meta, nodes);
eng.upsert(tree);
console.log(`tree: ${tree.length} nodes`);

const mid = Math.floor(ds.D * 0.7);
let r = await eng.slice(mid, 1);
t("slice (1 date, whole tree)", r!.ms, `${r!.rowsTouched.toLocaleString()} member rows`);
r = await eng.slice(mid + 1, 2);
t("slice again (warm)", r!.ms);

// deepest node = last created
const deepest = tree[tree.length - 1].id;
const s = await eng.series(deepest, 3);
t("series (deepest node, all dates)", s!.ms);

const pv = eng.preview("root", { t: "percentile", metric: "ret63", level: "account", info: "pit", from: 0, to: 25 }, mid);
t("preview (percentile on pile)", pv.ms, `${pv.count.toLocaleString()} of ${pv.parentCount.toLocaleString()}`);

const m = await eng.materialize(4, () => {});
t("materialize (all nodes x all dates)", m.ms, `${(m.memberRows / 1e6).toFixed(0)}M member rows, ${(m.rowsPerSec / 1e6).toFixed(1)}M rows/s`);
console.log("heap used:", mb(process.memoryUsage().heapUsed), " rss:", mb(process.memoryUsage().rss));
