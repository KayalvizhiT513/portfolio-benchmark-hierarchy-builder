import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Database, Plus } from "lucide-react";
import type { TreeStore, VisibleRow } from "./store";
import { describe, usesHindsight } from "./describe";

export const ROW_H = 30;
type Stat = { count: number; weight: number } | undefined;
type Props = {
  rows: VisibleRow[];
  store: TreeStore;
  stat: (id: string) => Stat;
  selected: string;
  onSelect: (id: string) => void;
  onMenu: (id: string, x: number, y: number) => void;
  scrollRef: React.RefObject<HTMLDivElement>;
  rootLabel: string;
};

const TAG: Record<string, string> = { account: "ACCT", security: "SEC", returns: "RET", topN: "TOP-N", bottomN: "BOT-N", rank: "RANK", percentile: "PCTL", dated: "DATED", logical: "LOGIC", explicit: "LIST", aggregation: "FACTOR" };

/** Windowed tree: only ~visible rows are in the DOM, so 60k nodes cost the same as 60. */
export default function TreeView({ rows, store, stat, selected, onSelect, onMenu, scrollRef, rootLabel }: Props) {
  const [top, setTop] = useState(0), [h, setH] = useState(600);
  const raf = useRef(0);
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setH(el.clientHeight));
    ro.observe(el); setH(el.clientHeight);
    return () => ro.disconnect();
  }, [scrollRef]);
  const onScroll = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => { raf.current = 0; setTop(scrollRef.current!.scrollTop); });
  }, [scrollRef]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const first = Math.max(0, Math.floor(top / ROW_H) - 8), last = Math.min(rows.length, Math.ceil((top + h) / ROW_H) + 8);
  const sel = rows.findIndex((r) => r.id === selected);

  const scrollTo = (i: number) => {
    const el = scrollRef.current!;
    if (i * ROW_H < el.scrollTop) el.scrollTop = i * ROW_H;
    else if ((i + 1) * ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * ROW_H - el.clientHeight;
  };
  const onKey = (e: React.KeyboardEvent) => {
    const n = store.nodes.get(selected);
    if (e.key === "ArrowDown" && sel < rows.length - 1) { e.preventDefault(); onSelect(rows[sel + 1].id); scrollTo(sel + 1); }
    else if (e.key === "ArrowUp" && sel > 0) { e.preventDefault(); onSelect(rows[sel - 1].id); scrollTo(sel - 1); }
    else if (e.key === "ArrowRight" && n?.children.length && !store.expanded.has(selected)) { e.preventDefault(); store.toggle(selected); }
    else if (e.key === "ArrowLeft" && store.expanded.has(selected) && selected !== "root") { e.preventDefault(); store.toggle(selected); }
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const r = scrollRef.current!.getBoundingClientRect();
      onMenu(selected, r.left + 120, r.top + (sel + 1) * ROW_H - scrollRef.current!.scrollTop + 10);
    }
  };

  return (
    <div ref={scrollRef} className="lab-tree" role="tree" tabIndex={0} aria-label="Reporting hierarchy" aria-rowcount={rows.length}
      onScroll={onScroll} onKeyDown={onKey}>
      <div className="lab-tree-head"><span>Node</span><span>Constituents</span><span>Weight</span></div>
      <div style={{ height: rows.length * ROW_H, position: "relative" }}>
        {rows.slice(first, last).map((r, k) => {
          const i = first + k, n = store.nodes.get(r.id);
          if (!n) return null;
          const st = stat(r.id), open = store.expanded.has(r.id), isRoot = r.id === "root";
          return (
            <div key={r.id} role="treeitem" aria-level={r.depth + 1} aria-selected={r.id === selected} aria-expanded={n.children.length ? open : undefined}
              className={"lab-row" + (r.id === selected ? " sel" : "") + (isRoot ? " root" : "")}
              style={{ transform: `translateY(${i * ROW_H}px)`, height: ROW_H, paddingLeft: 8 + r.depth * 18 }}
              onClick={() => onSelect(r.id)}
              onContextMenu={(e) => { e.preventDefault(); onSelect(r.id); onMenu(r.id, e.clientX, e.clientY); }}>
              <button className="lab-chev" aria-label={open ? "Collapse" : "Expand"} tabIndex={-1} style={{ visibility: n.children.length ? "visible" : "hidden" }}
                onClick={(e) => { e.stopPropagation(); store.toggle(r.id); }}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
              {isRoot ? <Database size={14} className="lab-ico" /> : <span className={"lab-tag t-" + n.rule!.t}>{TAG[n.rule!.t]}</span>}
              <span className="lab-name" title={isRoot ? rootLabel : describe(n.rule)}>{isRoot ? rootLabel : describe(n.rule)}</span>
              {!isRoot && usesHindsight(n.rule) && <span className="lab-flag" title="Uses full-sample information (look-ahead)">HINDSIGHT</span>}
              {n.children.length > 0 && !open && <span className="lab-kids">{n.children.length.toLocaleString()} ▸</span>}
              <button className="lab-add" aria-label="Branch out from this node" tabIndex={-1}
                onClick={(e) => { e.stopPropagation(); onSelect(r.id); const b = e.currentTarget.getBoundingClientRect(); onMenu(r.id, b.left, b.bottom + 4); }}><Plus size={13} /></button>
              <span className="lab-num">{st ? st.count.toLocaleString() : "…"}</span>
              <span className="lab-num">{st ? (st.weight * 100).toFixed(1) + "%" : "…"}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
