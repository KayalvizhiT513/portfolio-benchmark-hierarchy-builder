import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { EngineClient } from "../engine/client";
import { Cond, DatasetMeta, METRICS, PreviewResult, Rule } from "../engine/types";
import { defaultRule, describe, METRIC_LABEL, RULE_MENU } from "./describe";

type FormProps = { rule: Rule; onChange: (r: Rule) => void; meta: DatasetMeta; nested?: boolean };
const num = (v: string, d = 0) => (Number.isFinite(Number(v)) && v !== "" ? Number(v) : d);

function Pick<T extends string>({ label, value, opts, onChange }: { label: string; value: T; opts: [T, string][]; onChange: (v: T) => void }) {
  return <label className="lab-f"><span>{label}</span><select value={value} onChange={(e) => onChange(e.target.value as T)}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}
function Num({ label, value, onChange, min, max, step, suffix }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string }) {
  return <label className="lab-f"><span>{label}{suffix ? ` (${suffix})` : ""}</span><input type="number" value={value} min={min} max={max} step={step} onChange={(e) => onChange(num(e.target.value, value))} /></label>;
}
const InfoPick = ({ value, onChange }: { value: "pit" | "hindsight"; onChange: (v: "pit" | "hindsight") => void }) => (
  <div className="lab-f wide">
    <Pick label="Information used" value={value} onChange={onChange} opts={[["pit", "Point-in-time — only what was known on each date"], ["hindsight", "Hindsight — full-sample values (look-ahead)"]]} />
    <p className={"lab-hint" + (value === "hindsight" ? " warn" : "")}>{value === "pit" ? "Trailing metrics are computed from data up to each evaluation date. Early dates without enough history have no rankable securities." : "Uses returns/volatility over the whole 3-year sample on every date. Valid for a historical experiment, but not a reproducible live strategy."}</p>
  </div>
);
const MetricPick = ({ value, onChange }: { value: any; onChange: (v: any) => void }) => <Pick label="Metric" value={value} onChange={onChange} opts={METRICS.map((m) => [m, METRIC_LABEL[m]] as [string, string])} />;
const LevelPick = ({ value, onChange }: { value: any; onChange: (v: any) => void }) => <Pick label="Rank at level" value={value} onChange={onChange} opts={[["security", "Security"], ["account", "Account"], ["position", "Position"]]} />;

function Chips({ all, sel, onChange }: { all: string[]; sel: string[]; onChange: (v: string[]) => void }) {
  return <div className="lab-chips" role="group">{all.map((v) => {
    const on = sel.includes(v);
    return <button type="button" key={v} className={on ? "on" : ""} aria-pressed={on} onClick={() => onChange(on ? sel.filter((x) => x !== v) : [...sel, v])}>{v}</button>;
  })}</div>;
}

export function RuleForm({ rule, onChange, meta, nested }: FormProps) {
  const catFields = (e: "account" | "security") => meta.fields.filter((f) => f.entity === e);
  const patch = (p: Partial<Rule>) => onChange({ ...rule, ...p } as Rule);
  switch (rule.t) {
    case "account":
    case "security": {
      const fs = catFields(rule.t);
      const f = fs.find((x) => x.name === rule.field) ?? fs[0];
      return <>
        <Pick label={rule.t === "account" ? "Account attribute" : "Security attribute"} value={f.name} opts={fs.map((x) => [x.name, x.label])} onChange={(v) => patch({ field: v, values: [meta.fields.find((x) => x.name === v)!.values![0]] })} />
        <div className="lab-f wide"><span>Include where {f.label.toLowerCase()} is</span><Chips all={f.values!} sel={rule.values} onChange={(v) => patch({ values: v })} /></div>
      </>;
    }
    case "returns": return <>
      <MetricPick value={rule.metric} onChange={(v) => patch({ metric: v })} />
      <Pick label="Condition" value={rule.op} opts={[["gt", "greater than"], ["lt", "less than"]]} onChange={(v) => patch({ op: v })} />
      <Num label="Threshold" suffix="%" value={rule.threshold} onChange={(v) => patch({ threshold: v })} />
      <InfoPick value={rule.info} onChange={(v) => patch({ info: v })} />
    </>;
    case "topN":
    case "bottomN": return <>
      <Num label="N" value={rule.n} min={1} onChange={(v) => patch({ n: Math.max(1, Math.round(v)) })} />
      <MetricPick value={rule.metric} onChange={(v) => patch({ metric: v })} />
      <LevelPick value={rule.level} onChange={(v) => patch({ level: v })} />
      <InfoPick value={rule.info} onChange={(v) => patch({ info: v })} />
    </>;
    case "rank": return <>
      <MetricPick value={rule.metric} onChange={(v) => patch({ metric: v })} />
      <LevelPick value={rule.level} onChange={(v) => patch({ level: v })} />
      <Num label="From rank (1 = highest)" value={rule.from} min={1} onChange={(v) => patch({ from: Math.max(1, Math.round(v)) })} />
      <Num label="To rank" value={rule.to} min={1} onChange={(v) => patch({ to: Math.max(1, Math.round(v)) })} />
      <InfoPick value={rule.info} onChange={(v) => patch({ info: v })} />
    </>;
    case "percentile": return <>
      <MetricPick value={rule.metric} onChange={(v) => patch({ metric: v })} />
      <LevelPick value={rule.level} onChange={(v) => patch({ level: v })} />
      <Num label="From percentile (0 = best)" value={rule.from} min={0} max={100} onChange={(v) => patch({ from: Math.min(100, Math.max(0, v)) })} />
      <Num label="To percentile" value={rule.to} min={0} max={100} onChange={(v) => patch({ to: Math.min(100, Math.max(0, v)) })} />
      <InfoPick value={rule.info} onChange={(v) => patch({ info: v })} />
    </>;
    case "logical": {
      const setC = (i: number, c: Cond) => patch({ conds: rule.conds.map((x, j) => (j === i ? c : x)) });
      return <>
        <Pick label="Join conditions with" value={rule.join} opts={[["AND", "AND (all must match)"], ["OR", "OR (any may match)"]]} onChange={(v) => patch({ join: v })} />
        <div className="lab-f wide">
          {rule.conds.map((c, i) => {
            const f = meta.fields.find((x) => x.name === c.field)!;
            return <div className="lab-cond" key={i}>
              <select aria-label="Field" value={c.field} onChange={(e) => { const nf = meta.fields.find((x) => x.name === e.target.value)!; setC(i, nf.kind === "cat" ? { field: nf.name, op: "eq", value: nf.values![0] } : { field: nf.name, op: "gt", value: "0" }); }}>{meta.fields.map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}</select>
              <select aria-label="Operator" value={c.op} onChange={(e) => setC(i, { ...c, op: e.target.value as Cond["op"] })}>{(f.kind === "cat" ? [["eq", "="], ["neq", "≠"], ["in", "in"]] : [["gt", ">"], ["lt", "<"]]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              {f.kind === "cat" && c.op !== "in" ? <select aria-label="Value" value={c.value} onChange={(e) => setC(i, { ...c, value: e.target.value })}>{f.values!.map((v) => <option key={v}>{v}</option>)}</select>
                : <input aria-label="Value" value={c.value} placeholder={f.kind === "cat" ? "A, B, C" : "% e.g. 10"} onChange={(e) => setC(i, { ...c, value: e.target.value })} />}
              <button type="button" className="lab-x" aria-label="Remove condition" onClick={() => patch({ conds: rule.conds.filter((_, j) => j !== i) })}><X size={14} /></button>
            </div>;
          })}
          <button type="button" className="lab-link" onClick={() => patch({ conds: [...rule.conds, { field: "sector", op: "eq", value: meta.fields.find((x) => x.name === "sector")!.values![0] }] })}>+ Add condition</button>
          <p className="lab-hint">Numeric metric conditions are point-in-time and entered in percent.</p>
        </div>
      </>;
    }
    case "explicit": return <>
      <Pick label="Constituents are" value={rule.level} opts={[["account", "Accounts"], ["security", "Securities"]]} onChange={(v) => patch({ level: v, ids: (v === "account" ? meta.accountIds : meta.securityIds).slice(0, 3) })} />
      <label className="lab-f wide"><span>IDs (comma separated)</span><textarea rows={2} value={rule.ids.join(", ")} onChange={(e) => patch({ ids: e.target.value.split(/[\s,]+/).filter(Boolean) })} /></label>
      <p className="lab-hint wide">Examples: {(rule.level === "account" ? meta.accountIds : meta.securityIds).slice(0, 4).join(", ")}…</p>
    </>;
    case "aggregation": {
      const total = rule.items.reduce((a, b) => a + b.factor, 0);
      return <div className="lab-f wide">
        <span>Accounts and their factors</span>
        {rule.items.map((it, i) => <div className="lab-cond" key={i}>
          <input aria-label="Account id" list="lab-acc" value={it.id} onChange={(e) => patch({ items: rule.items.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)) })} />
          <input aria-label="Factor in percent" type="number" value={Math.round(it.factor * 1000) / 10} min={0} max={100} onChange={(e) => patch({ items: rule.items.map((x, j) => (j === i ? { ...x, factor: num(e.target.value) / 100 } : x)) })} /><em>%</em>
          <button type="button" className="lab-x" aria-label="Remove account" onClick={() => patch({ items: rule.items.filter((_, j) => j !== i) })}><X size={14} /></button>
        </div>)}
        <datalist id="lab-acc">{meta.accountIds.map((a) => <option key={a} value={a} />)}</datalist>
        <button type="button" className="lab-link" onClick={() => patch({ items: [...rule.items, { id: meta.accountIds[rule.items.length] ?? "", factor: 0 }] })}>+ Add account</button>
        <p className={"lab-hint" + (Math.abs(total - 1) > 1e-6 ? " warn" : "")}>Factors total {(total * 100).toFixed(1)}%{Math.abs(total - 1) > 1e-6 ? " — usually 100%" : ""}. Each account keeps its internal weights, rescaled to its factor.</p>
      </div>;
    }
    case "dated": {
      const setS = (i: number, p: Partial<(typeof rule.segments)[number]>) => patch({ segments: rule.segments.map((s, j) => (j === i ? { ...s, ...p } : s)) });
      const inner = RULE_MENU.filter((m) => m.t !== "dated");
      return <div className="lab-f wide">
        {rule.segments.map((s, i) => <fieldset className="lab-seg" key={i}>
          <legend>Period {i + 1}</legend>
          <label className="lab-f"><span>From</span><input type="date" value={s.from} min={meta.dates[0]} max={meta.dates[meta.days - 1]} onChange={(e) => setS(i, { from: e.target.value })} /></label>
          <label className="lab-f"><span>To</span><input type="date" value={s.to} min={meta.dates[0]} max={meta.dates[meta.days - 1]} onChange={(e) => setS(i, { to: e.target.value })} /></label>
          <Pick label="Rule in this period" value={s.rule.t} opts={inner.map((m) => [m.t, m.label] as [string, string])} onChange={(t) => setS(i, { rule: defaultRule(t as Rule["t"], meta) })} />
          <RuleForm rule={s.rule} onChange={(r) => setS(i, { rule: r })} meta={meta} nested />
          {rule.segments.length > 1 && <button type="button" className="lab-link danger" onClick={() => patch({ segments: rule.segments.filter((_, j) => j !== i) })}>Remove period</button>}
        </fieldset>)}
        <button type="button" className="lab-link" onClick={() => patch({ segments: [...rule.segments, { from: meta.dates[0], to: meta.dates[meta.days - 1], rule: defaultRule("account", meta) }] })}>+ Add period</button>
        <p className="lab-hint">Each date is evaluated with the rule whose period contains it (later periods win on overlap). Outside every period the node is empty — today's rule is never applied backwards.</p>
      </div>;
    }
  }
  return null;
}

type Props = { title: string; meta: DatasetMeta; client: EngineClient; parentId: string; day: number; initial: Rule; onSave: (r: Rule) => void; onCancel: () => void; lockType?: boolean; saveLabel?: string };

export default function RuleDialog({ title, meta, client, parentId, day, initial, onSave, onCancel, lockType, saveLabel }: Props) {
  const [rule, setRule] = useState<Rule>(initial);
  const [pv, setPv] = useState<PreviewResult | null>(null);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>("select,input,button")?.focus(); }, []);
  useEffect(() => {
    setErr("");
    const t = setTimeout(() => client.preview(parentId, rule, day).then((r) => { setPv(r); setErr(""); }).catch((e) => setErr(e.message)), 200);
    return () => clearTimeout(t);
  }, [rule, parentId, day, client]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [onCancel]);
  const invalid = rule.t === "dated" && rule.segments.some((s) => !s.from || !s.to || s.from > s.to);
  return (
    <div className="lab-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="lab-modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header><h2>{title}</h2><button className="lab-x" aria-label="Close" onClick={onCancel}><X size={16} /></button></header>
        <div className="lab-form">
          {!lockType && <Pick label="Construction rule" value={rule.t} opts={RULE_MENU.map((m) => [m.t, m.label] as [Rule["t"], string])} onChange={(t) => setRule(defaultRule(t, meta))} />}
          <RuleForm rule={rule} onChange={setRule} meta={meta} />
        </div>
        <div className="lab-preview" aria-live="polite">
          <b>{describe(rule)}</b>
          {err ? <span className="bad">⚠ {err}</span> : pv ? <span>On {meta.dates[day]}: <b>{pv.count.toLocaleString()}</b> of {pv.parentCount.toLocaleString()} parent rows ({pv.parentCount ? ((pv.count / pv.parentCount) * 100).toFixed(1) : "0"}%) · weight {(pv.weight * 100).toFixed(1)}% · {pv.ms.toFixed(1)} ms</span> : <span>Evaluating…</span>}
        </div>
        <footer>
          <button className="secondary" onClick={onCancel}>Cancel</button>
          <button className="primary" disabled={invalid || !!err} onClick={() => onSave(rule)}>{saveLabel ?? "Create node"}</button>
        </footer>
      </div>
    </div>
  );
}
