"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff, Plus, Search, Trash2, X } from "lucide-react";
import {
  INDICATORS,
  defaultParams,
  indicatorMeta,
  newIndicatorId,
  type IndicatorInst,
} from "@/lib/indicators";
import { inputCls } from "@/components/ui";

interface Props {
  open: boolean;
  value: IndicatorInst[];
  onChange: (v: IndicatorInst[]) => void;
  onClose: () => void;
}

export default function IndicatorDialog({ open, value, onChange, onClose }: Props) {
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const query = q.trim().toLowerCase();
  const available = INDICATORS.filter(
    (m) =>
      !query ||
      m.name.toLowerCase().includes(query) ||
      m.key.toLowerCase().includes(query)
  );

  const add = (key: IndicatorInst["key"]) => {
    onChange([...value, { id: newIndicatorId(), key, params: defaultParams(key) }]);
  };

  const patch = (id: string, next: Partial<IndicatorInst>) => {
    onChange(value.map((i) => (i.id === id ? { ...i, ...next } : i)));
  };

  const setParam = (id: string, key: string, v: number) => {
    const inst = value.find((i) => i.id === id);
    if (!inst) return;
    patch(id, { params: { ...inst.params, [key]: v } });
  };

  const remove = (id: string) => onChange(value.filter((i) => i.id !== id));

  return (
    <div
      data-palette-overlay
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-md flex-col rounded-xl border border-border bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-sm font-semibold text-text">Indicators</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-muted hover:bg-panel-2 hover:text-text"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-border px-4 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search indicators…"
              className={`${inputCls} py-1.5 pl-7 text-xs`}
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          {value.length > 0 && (
            <>
              <div className="px-1 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
                On chart ({value.length})
              </div>
              {value.map((inst) => {
                const meta = indicatorMeta(inst.key);
                return (
                  <div
                    key={inst.id}
                    className="mb-1.5 rounded-lg border border-border bg-panel-2 px-2.5 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex-1 truncate text-xs font-medium text-text">
                        {meta.name}
                      </span>
                      <label
                        className="h-4 w-4 shrink-0 cursor-pointer overflow-hidden rounded border border-border"
                        title="Line color"
                        style={{ background: inst.color ?? meta.outputs[0].color }}
                      >
                        <input
                          type="color"
                          className="h-0 w-0 opacity-0"
                          value={inst.color ?? meta.outputs[0].color}
                          onChange={(e) => patch(inst.id, { color: e.target.value })}
                        />
                      </label>
                      <button
                        type="button"
                        title={inst.visible === false ? "Show" : "Hide"}
                        onClick={() =>
                          patch(inst.id, { visible: inst.visible === false ? true : false })
                        }
                        className="rounded p-1 text-muted hover:text-text"
                      >
                        {inst.visible === false ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Remove"
                        onClick={() => remove(inst.id)}
                        className="rounded p-1 text-muted hover:text-bear"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {meta.params.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {meta.params.map((p) => (
                          <label
                            key={p.key}
                            className="flex items-center gap-1 text-[10px] text-muted"
                          >
                            {p.label}
                            <input
                              type="number"
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              value={inst.params[p.key] ?? p.def}
                              onChange={(e) =>
                                setParam(inst.id, p.key, Number(e.target.value))
                              }
                              className={`${inputCls} w-16 px-1.5 py-0.5 text-[11px]`}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}

          <div className="px-1 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">
            Technicals
          </div>
          {available.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => add(m.key)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-text transition-colors hover:bg-panel-2"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 text-gold" />
              <span className="flex-1">{m.name}</span>
              <span className="text-[10px] uppercase text-muted">{m.kind}</span>
            </button>
          ))}
          {available.length === 0 && (
            <div className="px-2.5 py-4 text-center text-xs text-muted">
              No indicator matches “{q}”.
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-4 py-2.5">
          <span className="text-[10px] text-muted">
            {value.length} active · values in the chart legend
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-gold px-3 py-1.5 text-xs font-semibold text-black transition-opacity hover:opacity-90"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
