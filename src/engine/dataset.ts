import type { DatasetMeta, FieldDef } from "./types";

/**
 * Columnar, date-major dataset. One row = one position (account x security) on one business day.
 * Everything is a typed array: 5M rows is ~120 MB and never becomes JS objects.
 * Rows for day d live in [dayOff[d], dayOff[d+1]) so a date slice is a contiguous range.
 */
export type Dataset = {
  D: number; P: number; S: number; A: number; N: number;
  dates: string[];
  dayOff: Uint32Array;
  rowPos: Uint32Array;
  weight: Float32Array;
  ret1d: Float32Array;
  ret63: Float32Array;
  ret252: Float32Array;
  vol63: Float32Array;
  posAcct: Uint32Array;
  posSec: Uint32Array;
  /** full-sample (hindsight) values, per security / per position */
  hindRet: Float32Array;
  hindVol: Float32Array;
  hindW: Float32Array;
  /** categorical codes per entity + dictionaries */
  accCodes: Record<string, Uint8Array>;
  secCodes: Record<string, Uint8Array>;
  dict: Record<string, string[]>;
  accountIds: string[];
  securityIds: string[];
  accIndex: Map<string, number>;
  secIndex: Map<string, number>;
  fields: FieldDef[];
  bytes: number;
  genMs: number;
};

export const DAYS = 782; // ~3 years of business days

export function makeDates(days = DAYS): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(2023, 0, 2));
  while (out.length < days) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MANAGERS = ["George", "Priya", "Alice", "Mateo", "Hana", "Omar", "Sofia", "Liam", "Chen", "Ingrid", "Raj", "Zara"];
const ACC_TYPE = ["Discretionary", "Advisory", "Model"];
const MANDATE = ["Growth", "Value", "Income", "Balanced", "Index"];
const DOMICILE = ["US", "UK", "India", "Singapore", "Germany", "Japan"];
const COUNTRY = ["US", "US", "US", "India", "India", "Japan", "UK", "Germany", "China", "Brazil", "Canada", "France", "Australia"];
const SECTOR = ["Technology", "Financials", "Healthcare", "Energy", "Industrials", "Consumer", "Utilities", "Materials", "Communication", "Real Estate", "Staples"];
const ASSET_CLASS = ["Equity", "Equity", "Equity", "Equity", "ETF", "Fixed Income", "REIT"];
const CCY: Record<string, string> = { US: "USD", India: "INR", Japan: "JPY", UK: "GBP", Germany: "EUR", France: "EUR", China: "CNY", Brazil: "BRL", Canada: "CAD", Australia: "AUD" };

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a; }

function codes(values: string[], dict: string[]): Uint8Array {
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = dict.indexOf(values[i]);
  return out;
}

export function generateDataset(targetRows: number, seed = 42, onProgress?: (f: number) => void): Dataset {
  const t0 = performance.now();
  const rand = rng(seed);
  const gauss = () => {
    const u = Math.max(rand(), 1e-12), v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const dates = makeDates(DAYS);
  const D = dates.length;

  // ---- universe sizes -------------------------------------------------------
  const wanted = Math.max(60, Math.ceil(targetRows / (D * 0.93)));
  const A = Math.max(12, Math.round(wanted / 25));
  const K = Math.ceil(wanted / A);
  const P = A * K;
  const S = Math.max(K * 2, Math.round(P / 3));

  // ---- account + security metadata -------------------------------------------
  const accountIds: string[] = [], securityIds: string[] = [];
  const accIndex = new Map<string, number>(), secIndex = new Map<string, number>();
  for (let a = 0; a < A; a++) { const id = "ACC" + String(a + 1).padStart(4, "0"); accountIds.push(id); accIndex.set(id, a); }
  for (let s = 0; s < S; s++) { const id = "SEC" + String(s + 1).padStart(5, "0"); securityIds.push(id); secIndex.set(id, s); }
  const accVals: Record<string, string[]> = { manager: [], accountType: [], mandate: [], domicile: [] };
  for (let a = 0; a < A; a++) {
    accVals.manager.push(MANAGERS[Math.floor(rand() * MANAGERS.length)]);
    accVals.accountType.push(ACC_TYPE[Math.floor(rand() * ACC_TYPE.length)]);
    accVals.mandate.push(MANDATE[Math.floor(rand() * MANDATE.length)]);
    accVals.domicile.push(DOMICILE[Math.floor(rand() * DOMICILE.length)]);
  }
  const secVals: Record<string, string[]> = { country: [], sector: [], assetClass: [], currency: [] };
  const secSector = new Uint8Array(S);
  for (let s = 0; s < S; s++) {
    const c = COUNTRY[Math.floor(rand() * COUNTRY.length)];
    const sec = Math.floor(rand() * SECTOR.length);
    secSector[s] = sec;
    secVals.country.push(c);
    secVals.sector.push(SECTOR[sec]);
    secVals.assetClass.push(ASSET_CLASS[Math.floor(rand() * ASSET_CLASS.length)]);
    secVals.currency.push(CCY[c]);
  }
  const dict: Record<string, string[]> = {};
  const accCodes: Record<string, Uint8Array> = {}, secCodes: Record<string, Uint8Array> = {};
  const fields: FieldDef[] = [];
  const labelOf: Record<string, string> = { manager: "Manager", accountType: "Account type", mandate: "Mandate", domicile: "Domicile", country: "Country", sector: "Sector", assetClass: "Asset class", currency: "Currency" };
  for (const k of Object.keys(accVals)) { dict[k] = [...new Set(accVals[k])].sort(); accCodes[k] = codes(accVals[k], dict[k]); fields.push({ name: k, label: labelOf[k], entity: "account", kind: "cat", values: dict[k] }); }
  for (const k of Object.keys(secVals)) { dict[k] = [...new Set(secVals[k])].sort(); secCodes[k] = codes(secVals[k], dict[k]); fields.push({ name: k, label: labelOf[k], entity: "security", kind: "cat", values: dict[k] }); }
  fields.push(
    { name: "ret63", label: "Trailing 3M return", entity: "metric", kind: "num" },
    { name: "ret252", label: "Trailing 12M return", entity: "metric", kind: "num" },
    { name: "vol63", label: "3M volatility", entity: "metric", kind: "num" },
    { name: "weight", label: "Weight", entity: "metric", kind: "num" },
  );

  // ---- positions: each account holds K distinct securities --------------------
  const posAcct = new Uint32Array(P), posSec = new Uint32Array(P);
  const posStart = new Uint16Array(P), posEnd = new Uint16Array(P);
  for (let a = 0; a < A; a++) {
    let stride = 1 + Math.floor(rand() * (S - 1));
    while (gcd(stride, S) !== 1) stride = (stride % (S - 1)) + 1;
    const base = Math.floor(rand() * S);
    for (let j = 0; j < K; j++) {
      const p = a * K + j;
      posAcct[p] = a;
      posSec[p] = (base + j * stride) % S;
      posStart[p] = rand() < 0.85 ? 0 : Math.floor(rand() * (D / 2));
      posEnd[p] = rand() < 0.9 ? D : Math.floor(D / 2 + rand() * (D / 2));
    }
  }
  // rows per day
  const dayOff = new Uint32Array(D + 1);
  {
    const diff = new Int32Array(D + 1);
    for (let p = 0; p < P; p++) { diff[posStart[p]]++; diff[posEnd[p]]--; }
    let run = 0;
    for (let d = 0; d < D; d++) { run += diff[d]; dayOff[d + 1] = dayOff[d] + run; }
  }
  const N = dayOff[D];
  const rowPos = new Uint32Array(N);
  const weight = new Float32Array(N), ret1d = new Float32Array(N);
  const ret63 = new Float32Array(N), ret252 = new Float32Array(N), vol63 = new Float32Array(N);

  // ---- security price process + rolling metrics --------------------------------
  const mu = new Float32Array(S), sigma = new Float32Array(S), beta = new Float32Array(S);
  for (let s = 0; s < S; s++) { mu[s] = 0.0002 + 0.0003 * gauss(); sigma[s] = 0.008 + 0.02 * rand(); beta[s] = 0.5 + rand(); }
  const R = 253, W = 64;
  const cum = new Float64Array(S), sumR = new Float64Array(S), sumR2 = new Float64Array(S);
  const totR = new Float64Array(S), totR2 = new Float64Array(S);
  const ringCum = new Float64Array(S * R), ringR = new Float32Array(S * W);
  const sR = new Float32Array(S);
  // s* = metrics published for the day being written (known BEFORE that day's return, i.e. through d-1);
  // n* = metrics including day d, published on the next iteration. This keeps point-in-time rules leak-free.
  const s63 = new Float32Array(S).fill(NaN), s252 = new Float32Array(S).fill(NaN), sV = new Float32Array(S).fill(NaN);
  const n63 = new Float32Array(S), n252 = new Float32Array(S), nV = new Float32Array(S);
  const mv = new Float64Array(P), mv0 = new Float64Array(P);
  for (let p = 0; p < P; p++) mv0[p] = 1 + rand() * 9;
  const secFactor = new Float32Array(SECTOR.length);
  const ann = Math.sqrt(252);

  for (let d = 0; d < D; d++) {
    const mkt = 0.0003 + 0.008 * gauss();
    for (let k = 0; k < secFactor.length; k++) secFactor[k] = 0.004 * gauss();
    for (let s = 0; s < S; s++) {
      let r = mu[s] + beta[s] * mkt + secFactor[secSector[s]] + sigma[s] * gauss();
      if (r > 0.4) r = 0.4; else if (r < -0.4) r = -0.4;
      sR[s] = r;
      cum[s] += Math.log1p(r);
      ringCum[s * R + (d % R)] = cum[s];
      ringR[s * W + (d % W)] = r;
      sumR[s] += r; sumR2[s] += r * r; totR[s] += r; totR2[s] += r * r;
      if (d >= 63) { const old = ringR[s * W + ((d - 63) % W)]; sumR[s] -= old; sumR2[s] -= old * old; }
      n63[s] = d >= 63 ? Math.expm1(cum[s] - ringCum[s * R + ((d - 63) % R)]) : NaN;
      n252[s] = d >= 252 ? Math.expm1(cum[s] - ringCum[s * R + ((d - 252) % R)]) : NaN;
      if (d >= 62) { const m = sumR[s] / 63; nV[s] = Math.sqrt(Math.max(0, sumR2[s] / 63 - m * m)) * ann; } else nV[s] = NaN;
    }
    // market values -> weights for active positions
    let tot = 0;
    for (let p = 0; p < P; p++) {
      if (d < posStart[p] || d >= posEnd[p]) continue;
      mv[p] = d === posStart[p] ? mv0[p] : mv[p] * (1 + sR[posSec[p]]);
      tot += mv[p];
    }
    let row = dayOff[d];
    for (let p = 0; p < P; p++) {
      if (d < posStart[p] || d >= posEnd[p]) continue;
      const s = posSec[p];
      rowPos[row] = p;
      weight[row] = mv[p] / tot;
      ret1d[row] = sR[s]; ret63[row] = s63[s]; ret252[row] = s252[s]; vol63[row] = sV[s];
      row++;
    }
    s63.set(n63); s252.set(n252); sV.set(nV);
    if (onProgress && d % 40 === 0) onProgress(d / D);
  }

  // ---- hindsight (look-ahead) values ------------------------------------------
  const hindRet = new Float32Array(S), hindVol = new Float32Array(S), hindW = new Float32Array(P);
  for (let s = 0; s < S; s++) {
    hindRet[s] = Math.expm1(cum[s]);
    const m = totR[s] / D;
    hindVol[s] = Math.sqrt(Math.max(0, totR2[s] / D - m * m)) * ann;
  }
  const cnt = new Uint32Array(P);
  for (let r = 0; r < N; r++) { const p = rowPos[r]; hindW[p] += weight[r]; cnt[p]++; }
  for (let p = 0; p < P; p++) if (cnt[p]) hindW[p] /= cnt[p];

  const bytes = N * (4 * 6) + dayOff.byteLength + P * 16 + S * 8;
  onProgress?.(1);
  return {
    D, P, S, A, N, dates, dayOff, rowPos, weight, ret1d, ret63, ret252, vol63, posAcct, posSec,
    hindRet, hindVol, hindW, accCodes, secCodes, dict, accountIds, securityIds, accIndex, secIndex,
    fields, bytes, genMs: performance.now() - t0,
  };
}

export function metaOf(ds: Dataset): DatasetMeta {
  return {
    rows: ds.N, days: ds.D, positions: ds.P, securities: ds.S, accounts: ds.A, dates: ds.dates,
    fields: ds.fields, accountIds: ds.accountIds.slice(0, 200), securityIds: ds.securityIds.slice(0, 200),
    bytes: ds.bytes, genMs: ds.genMs,
  };
}
