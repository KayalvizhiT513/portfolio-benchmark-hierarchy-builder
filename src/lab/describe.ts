import type { DatasetMeta, Rule, RuleType } from "../engine/types";

export const RULE_MENU: { t: RuleType; label: string; example: string }[] = [
  { t: "account", label: "Account-level selection", example: "Include accounts managed by George" },
  { t: "security", label: "Security-level selection", example: "Include only Indian equities" },
  { t: "returns", label: "Returns-based selection", example: "Trailing returns exceed 10%" },
  { t: "topN", label: "Top-N selection", example: "The 20 largest / best holdings" },
  { t: "bottomN", label: "Bottom-N selection", example: "The 10 lowest-returning securities" },
  { t: "rank", label: "Ranking", example: "Rank securities by volatility" },
  { t: "percentile", label: "Percentile", example: "Top 25% of accounts by performance" },
  { t: "dated", label: "Effective-dated rules", example: "A rule only during a historical period" },
  { t: "logical", label: "Logical conditions", example: "Manager = George AND sector = Technology" },
  { t: "explicit", label: "Explicit constituents", example: "Manually pick accounts A, B and C" },
  { t: "aggregation", label: "Aggregation factors", example: "Account A at 60% + account B at 40%" },
];

export const METRIC_LABEL: Record<string, string> = { ret63: "3M return", ret252: "12M return", vol63: "3M volatility", weight: "weight" };
export const LEVEL_LABEL: Record<string, string> = { position: "positions", security: "securities", account: "accounts" };
const infoTag = (i: string) => (i === "hindsight" ? " [hindsight]" : "");

export function describe(r: Rule | null): string {
  if (!r) return "Data pile";
  switch (r.t) {
    case "account": return `${r.field} = ${r.values.join(" | ")}`;
    case "security": return `${r.field} = ${r.values.join(" | ")}`;
    case "returns": return `${METRIC_LABEL[r.metric]} ${r.op === "gt" ? ">" : "<"} ${r.threshold}%${infoTag(r.info)}`;
    case "topN": return `Top ${r.n} ${LEVEL_LABEL[r.level]} by ${METRIC_LABEL[r.metric]}${infoTag(r.info)}`;
    case "bottomN": return `Bottom ${r.n} ${LEVEL_LABEL[r.level]} by ${METRIC_LABEL[r.metric]}${infoTag(r.info)}`;
    case "rank": return `Ranks ${r.from}–${r.to} of ${LEVEL_LABEL[r.level]} by ${METRIC_LABEL[r.metric]}${infoTag(r.info)}`;
    case "percentile": return `${r.from}–${r.to}th percentile of ${LEVEL_LABEL[r.level]} by ${METRIC_LABEL[r.metric]}${infoTag(r.info)}`;
    case "dated": return `Effective-dated (${r.segments.length} period${r.segments.length === 1 ? "" : "s"})`;
    case "logical": return r.conds.map((c) => `${c.field} ${{ eq: "=", neq: "≠", in: "in", gt: ">", lt: "<" }[c.op]} ${c.value}`).join(` ${r.join} `) || "All (no conditions)";
    case "explicit": return `Explicit ${r.level}s: ${r.ids.slice(0, 3).join(", ")}${r.ids.length > 3 ? ` +${r.ids.length - 3}` : ""}`;
    case "aggregation": return r.items.map((i) => `${i.id} @ ${Math.round(i.factor * 100)}%`).join(" + ");
  }
}

export function usesHindsight(r: Rule | null): boolean {
  if (!r) return false;
  if (r.t === "dated") return r.segments.some((s) => usesHindsight(s.rule));
  return "info" in r && r.info === "hindsight";
}

export function defaultRule(t: RuleType, meta: DatasetMeta): Rule {
  const first = (f: string, pref: string) => { const v = meta.fields.find((x) => x.name === f)?.values ?? []; return v.includes(pref) ? pref : v[0] ?? ""; };
  const mid = Math.floor(meta.days / 2);
  switch (t) {
    case "account": return { t, field: "manager", values: [first("manager", "George")] };
    case "security": return { t, field: "country", values: [first("country", "India")] };
    case "returns": return { t, metric: "ret63", op: "gt", threshold: 10, info: "pit" };
    case "topN": return { t, n: 20, metric: "ret63", level: "security", info: "pit" };
    case "bottomN": return { t, n: 10, metric: "ret63", level: "security", info: "pit" };
    case "rank": return { t, metric: "vol63", level: "security", info: "pit", from: 1, to: 50 };
    case "percentile": return { t, metric: "ret63", level: "account", info: "pit", from: 0, to: 25 };
    case "dated": return { t, segments: [
      { from: meta.dates[0], to: meta.dates[mid], rule: defaultRule("account", meta) },
      { from: meta.dates[mid + 1], to: meta.dates[meta.days - 1], rule: defaultRule("topN", meta) },
    ] };
    case "logical": return { t, join: "AND", conds: [{ field: "manager", op: "eq", value: first("manager", "George") }, { field: "sector", op: "eq", value: first("sector", "Technology") }] };
    case "explicit": return { t, level: "account", ids: meta.accountIds.slice(0, 3) };
    case "aggregation": return { t, items: [{ id: meta.accountIds[0], factor: 0.6 }, { id: meta.accountIds[1], factor: 0.4 }] };
  }
}
