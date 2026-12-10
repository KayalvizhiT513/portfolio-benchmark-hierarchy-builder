import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

export type MenuItem = { key: string; label: string; sub?: string; danger?: boolean; sep?: boolean; onClick: () => void };

export default function ContextMenu({ x, y, title, items, onClose }: { x: number; y: number; title: string; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, innerHeight - r.height - 8)) });
    ref.current!.querySelector<HTMLButtonElement>("button")?.focus();
  }, [x, y]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const btns = [...ref.current!.querySelectorAll<HTMLButtonElement>("button")];
      const i = btns.indexOf(document.activeElement as HTMLButtonElement);
      btns[(i + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length].focus();
    };
    addEventListener("mousedown", down); addEventListener("keydown", key); addEventListener("blur", onClose);
    return () => { removeEventListener("mousedown", down); removeEventListener("keydown", key); removeEventListener("blur", onClose); };
  }, [onClose]);
  return (
    <div ref={ref} className="lab-menu" role="menu" aria-label={title} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      <div className="lab-menu-title">{title}</div>
      {items.map((it) => (
        <React.Fragment key={it.key}>
          {it.sep && <div className="lab-menu-sep" role="separator" />}
          <button role="menuitem" className={it.danger ? "danger" : ""} onClick={() => { onClose(); it.onClick(); }}>
            <b>{it.label}</b>{it.sub && <small>{it.sub}</small>}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}
