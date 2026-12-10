import type { DatasetMeta, NodeDef, Rule } from "./types";

/**
 * Builds a deterministic synthetic hierarchy of ~`target` nodes by branching level by level,
 * mixing every construction rule type. Used by the Scale Lab stress test and the node bench.
 */
export function buildStressTree(meta: DatasetMeta, target: number, rootId = "root"): NodeDef[] {
  const vals = (f: string) => meta.fields.find((x) => x.name === f)?.values ?? [];
  const managers = vals("manager"), sectors = vals("sector"), countries = vals("country").slice(0, 6);
  const d0 = meta.dates[0], dN = meta.dates[meta.days - 1];
  const dAt = (f: number) => meta.dates[Math.floor((meta.days - 1) * f)];
  const info = (i: number) => (i % 2 ? "hindsight" : "pit") as "pit" | "hindsight";

  // one recipe list per depth; each entry makes a child rule from the child's ordinal
  const levels: Rule[][] = [
    managers.map((v) => ({ t: "account", field: "manager", values: [v] }) as Rule),
    sectors.map((v) => ({ t: "security", field: "sector", values: [v] }) as Rule),
    countries.map((v) => ({ t: "security", field: "country", values: [v] }) as Rule),
    [
      { t: "topN", n: 20, metric: "ret63", level: "security", info: "pit" },
      { t: "bottomN", n: 10, metric: "ret252", level: "security", info: "pit" },
      { t: "returns", metric: "ret63", op: "gt", threshold: 10, info: "pit" },
      { t: "percentile", metric: "ret63", level: "account", info: "pit", from: 0, to: 25 },
      { t: "rank", metric: "vol63", level: "security", info: "pit", from: 1, to: 50 },
      { t: "logical", join: "AND", conds: [{ field: "assetClass", op: "eq", value: "Equity" }, { field: "vol63", op: "lt", value: "40" }] },
      { t: "dated", segments: [{ from: d0, to: dAt(0.5), rule: { t: "topN", n: 15, metric: "ret63", level: "security", info: "pit" } }, { from: dAt(0.5), to: dN, rule: { t: "bottomN", n: 15, metric: "vol63", level: "security", info: "pit" } }] },
    ],
    Array.from({ length: 10 }, (_, i) => ({ t: "topN", n: 3 + i * 2, metric: "ret252", level: "position", info: info(i) }) as Rule),
  ];

  const out: NodeDef[] = [{ id: rootId, parent: null, rule: null }];
  let frontier = [rootId], seq = 0;
  for (const recipes of levels) {
    const next: string[] = [];
    for (const parent of frontier) {
      for (const rule of recipes) {
        if (out.length >= target) return out;
        const id = "n" + ++seq;
        out.push({ id, parent, rule });
        next.push(id);
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return out;
}
