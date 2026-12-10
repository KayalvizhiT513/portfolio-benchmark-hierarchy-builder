// Shared types for the scale engine (worker + main thread + node bench).

export const METRICS = ["ret63", "ret252", "vol63", "weight"] as const;
export type Metric = (typeof METRICS)[number];
export type Level = "position" | "security" | "account";
/** pit = only information available on the evaluation date; hindsight = full-sample value (look-ahead). */
export type Info = "pit" | "hindsight";

export type Cond = { field: string; op: "eq" | "neq" | "in" | "gt" | "lt"; value: string };

export type Rule =
  | { t: "account"; field: string; values: string[] }
  | { t: "security"; field: string; values: string[] }
  | { t: "returns"; metric: Metric; op: "gt" | "lt"; threshold: number; info: Info }
  | { t: "topN"; n: number; metric: Metric; level: Level; info: Info }
  | { t: "bottomN"; n: number; metric: Metric; level: Level; info: Info }
  | { t: "rank"; metric: Metric; level: Level; info: Info; from: number; to: number }
  | { t: "percentile"; metric: Metric; level: Level; info: Info; from: number; to: number }
  | { t: "dated"; segments: { from: string; to: string; rule: Rule }[] }
  | { t: "logical"; join: "AND" | "OR"; conds: Cond[] }
  | { t: "explicit"; level: "account" | "security"; ids: string[] }
  | { t: "aggregation"; items: { id: string; factor: number }[] };

export type RuleType = Rule["t"];

export type NodeDef = { id: string; parent: string | null; rule: Rule | null };

export type FieldDef = {
  name: string;
  label: string;
  entity: "account" | "security" | "metric";
  kind: "cat" | "num";
  values?: string[];
};

export type DatasetMeta = {
  rows: number;
  days: number;
  positions: number;
  securities: number;
  accounts: number;
  dates: string[];
  fields: FieldDef[];
  accountIds: string[];
  securityIds: string[];
  bytes: number;
  genMs: number;
};

export type SliceResult = {
  day: number;
  ids: string[];
  count: Int32Array;
  weight: Float32Array;
  ret: Float32Array;
  ms: number;
  rowsTouched: number;
};

export type SeriesResult = {
  count: Int32Array;
  weight: Float32Array;
  nav: Float32Array;
  /** share of the day's constituents that are also constituents on the latest date */
  overlapLatest: Float32Array;
  ms: number;
};

export type PreviewResult = { parentCount: number; count: number; weight: number; ms: number };

export type MaterializeResult = {
  nodes: number;
  days: number;
  memberRows: number;
  ms: number;
  rowsPerSec: number;
  cancelled: boolean;
};

export type CoverageResult = {
  day: number;
  parentCount: number;
  parentWeight: number;
  /** distinct parent rows that land in at least one child */
  coveredCount: number;
  coveredWeight: number;
  /** parent rows that land in more than one child (they are counted twice if you add the children up) */
  overlapCount: number;
  children: { id: string; count: number; weight: number }[];
  ms: number;
};

export type CoverageSeries = { count: Float32Array; weight: Float32Array; ms: number };

/** One drawn node of the whole-tree flow diagram. covered = -1 when unknown / not applicable (leaf, "+N more"). */
export type OverviewNode = {
  id: string; parent: number; depth: number; count: number; covered: number; overlap: number;
  /** children that exist in the tree / children drawn / hidden siblings aggregated into a "+N more" node */
  kids: number; shown: number; more: number;
};
export type OverviewResult = { day: number; nodes: OverviewNode[]; total: number; cut: boolean; ms: number };
