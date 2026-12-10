import type { NodeDef, Rule } from "../engine/types";

export type LNode = { id: string; parent: string | null; rule: Rule | null; children: string[] };
export type VisibleRow = { id: string; depth: number };

/** Mutable tree store (React state per node would be too slow at 50k nodes). */
export class TreeStore {
  nodes = new Map<string, LNode>();
  expanded = new Set<string>(["root"]);
  version = 0;
  private seq = 0;
  private cache: { v: number; rows: VisibleRow[] } | null = null;
  private subs = new Set<() => void>();

  constructor() { this.reset(); }
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private bump() { this.version++; this.subs.forEach((f) => f()); }

  reset() {
    this.nodes.clear(); this.expanded = new Set(["root"]); this.seq = 0;
    this.nodes.set("root", { id: "root", parent: null, rule: null, children: [] });
    this.bump();
  }
  load(defs: NodeDef[]) {
    this.nodes.clear();
    for (const d of defs) this.nodes.set(d.id, { id: d.id, parent: d.parent, rule: d.rule, children: [] });
    for (const d of defs) if (d.parent) this.nodes.get(d.parent)?.children.push(d.id);
    this.expanded = new Set(["root"]); this.seq = defs.length;
    this.bump();
  }
  def(id: string): NodeDef { const n = this.nodes.get(id)!; return { id, parent: n.parent, rule: n.rule }; }
  add(parent: string, rule: Rule): string {
    const id = "u" + ++this.seq + "_" + Math.random().toString(36).slice(2, 6);
    this.nodes.set(id, { id, parent, rule, children: [] });
    this.nodes.get(parent)!.children.push(id);
    this.expanded.add(parent);
    this.bump();
    return id;
  }
  update(id: string, rule: Rule) { this.nodes.get(id)!.rule = rule; this.bump(); }
  subtree(id: string): string[] {
    const out: string[] = [], stack = [id];
    while (stack.length) { const n = this.nodes.get(stack.pop()!); if (!n) continue; out.push(n.id); stack.push(...n.children); }
    return out;
  }
  removeSubtree(id: string): string[] {
    const ids = this.subtree(id), n = this.nodes.get(id)!;
    if (n.parent) { const p = this.nodes.get(n.parent)!; p.children = p.children.filter((c) => c !== id); }
    ids.forEach((i) => { this.nodes.delete(i); this.expanded.delete(i); });
    this.bump();
    return ids;
  }
  toggle(id: string) { this.expanded.has(id) ? this.expanded.delete(id) : this.expanded.add(id); this.bump(); }
  expandAll(max = Infinity) {
    for (const n of this.nodes.values()) if (n.children.length && this.depthOf(n.id) < max) this.expanded.add(n.id);
    this.bump();
  }
  collapseAll() { this.expanded = new Set(["root"]); this.bump(); }
  depthOf(id: string) { let d = 0, n = this.nodes.get(id); while (n?.parent) { d++; n = this.nodes.get(n.parent); } return d; }
  visible(): VisibleRow[] {
    if (this.cache?.v === this.version) return this.cache.rows;
    const rows: VisibleRow[] = [], stack: VisibleRow[] = [{ id: "root", depth: 0 }];
    while (stack.length) {
      const r = stack.pop()!;
      rows.push(r);
      const n = this.nodes.get(r.id)!;
      if (this.expanded.has(r.id)) for (let i = n.children.length - 1; i >= 0; i--) stack.push({ id: n.children[i], depth: r.depth + 1 });
    }
    this.cache = { v: this.version, rows };
    return rows;
  }
  defs(): NodeDef[] { return [...this.nodes.values()].map((n) => ({ id: n.id, parent: n.parent, rule: n.rule })); }
}
