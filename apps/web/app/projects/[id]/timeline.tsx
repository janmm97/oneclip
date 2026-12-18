"use client";

import type { Arrangement, EditPlan } from "@oneclip/core/browser";
import { Captions, ChevronLeft, ChevronRight, Film, GripVertical, Scissors, Trash2, VolumeX } from "lucide-react";
import { useState, type DragEvent } from "react";
import { Button } from "@/components/ui";
import type { SourceShot } from "@/lib/library";
import { cn, fmtTime } from "@/lib/utils";
import { dragItem, dragType, shotAt, thumbnail } from "./library";

export function markers(plan: EditPlan) {
  let time = 0;
  return plan.cuts.map((c, i) => {
    const start = time;
    time += (c.end - c.start) / (c.speed ?? 1);
    return { c, i, start, end: time };
  });
}

interface Props {
  projectId: string;
  shots: SourceShot[];
  plan: EditPlan;
  at: number;
  shot: number;
  disabled: boolean;
  seek: (t: number) => void;
  onArrange: (action: Arrangement) => void;
  onBroll: (index: number) => void;
  onCaption: (t: number) => void;
}

export function Timeline({ projectId, shots, plan, at, shot, disabled, seek, onArrange, onCaption, onBroll }: Props) {
  const [target, setTarget] = useState<number>();
  const blocks = markers(plan);
  const total = plan.outputDuration;
  const pct = (t: number) => Math.min(100, Math.max(0, (t / total) * 100)) + "%";
  const step = [1, 2, 5, 10, 15, 30, 60].find((n) => total / n <= 12) ?? 60;
  const ticks = Array.from({ length: Math.ceil(total / step) }, (_, i) => i * step);
  function boundary(e: DragEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const t = ((e.clientX - box.left) / box.width) * total;
    return blocks.find((b) => t < (b.start + b.end) / 2)?.i ?? blocks.length;
  }
  const tools = [
    ["Move shot left", ChevronLeft, { kind: "move", from: shot, to: shot - 1 }, shot === 0],
    ["Move shot right", ChevronRight, { kind: "move", from: shot, to: shot + 2 }, shot === blocks.length - 1],
    ["Split at playhead", Scissors, { kind: "split", at }, at <= 0],
    ["Remove shot", Trash2, { kind: "remove", from: shot }, blocks.length < 2],
  ] as const;
  return (
    <section aria-label="Timeline" className="glass min-w-0 rounded-lg px-3 pb-3">
      <div className="flex items-center gap-1 py-1.5 text-xs">
        <h2 className="mr-2 text-sm font-semibold">Timeline</h2>
        <span className="mr-2 text-muted">Shot {shot + 1} / {blocks.length}</span>
        {tools.map(([label, Icon, action, off]) => (
          <Button key={label} size="icon" variant="ghost" className="size-7" title={label} aria-label={label} disabled={disabled || off} onClick={() => onArrange(action)}>
            <Icon />
          </Button>
        ))}
        <span className="ml-auto hidden text-muted sm:block">Drag shots to reorder · Drop between shots to insert</span>
      </div>
      <div className="overflow-x-auto">
        <div className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-y-1 pr-2 text-xs" style={{ minWidth: Math.max(400, blocks.length * 65) }}>
          <span />
          <div className="relative h-5">
            <div className="absolute inset-x-0 bottom-0 h-1 bg-[repeating-linear-gradient(to_right,var(--color-line)_0_1px,transparent_1px_2%)]" />
            {ticks.map((t) => <span key={t} style={{ left: pct(t) }} className="num absolute text-[10px] text-muted">{fmtTime(t)}</span>)}
            <input aria-label="Seek timeline" type="range" step={0.01} min={0} max={total} value={at} onChange={(e) => seek(Number(e.target.value))}
              className="absolute inset-0 size-full cursor-crosshair! opacity-0" />
          </div>
          <Film className="size-4 text-muted" />
          <div className="relative flex h-12"
            onDragOver={(e) => {
              if (disabled || !e.dataTransfer.types.includes(dragType)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = e.dataTransfer.effectAllowed === "move" ? "move" : "copy";
              setTarget(boundary(e));
            }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget(undefined); }}
            onDrop={(e) => {
              e.preventDefault();
              setTarget(undefined);
              const key = e.dataTransfer.getData(dragType);
              if (disabled || !key) return;
              const to = boundary(e);
              onArrange(key.startsWith("move-") ? { kind: "move", from: Number(key.slice(5)), to } : { kind: "insert", key, to });
            }}>
            {blocks.map(({ c, i, start, end }) => {
              const src = thumbnail(projectId, shotAt(shots, (c.start + c.end) / 2));
              return (
                <button key={i} draggable={!disabled} onDragStart={(e) => dragItem(e, "move-" + i)} onDragEnd={() => setTarget(undefined)}
                  aria-current={shot === i} onClick={() => seek(start)} title={`Shot ${i + 1} · ${fmtTime(c.start)} – ${fmtTime(c.end)} · ${(end - start).toFixed(2)}s`}
                  style={{ width: pct(end - start), backgroundImage: src ? `linear-gradient(90deg,#000a, #0002),url(${src})` : undefined, backgroundSize: "auto 100%" }}
                  className={cn("flex min-w-0 cursor-grab! items-center gap-1 overflow-hidden rounded-sm border-2 bg-neutral-700 text-white active:cursor-grabbing!",
                    i === shot ? "border-white" : "border-black opacity-75 hover:opacity-100")}>
                  <GripVertical className="size-3 shrink-0" /><b>{i + 1}</b>
                  {c.speed && c.speed !== 1 && <span>{c.speed}×</span>}
                  {c.muted && <VolumeX className="size-3" />}
                </button>
              );
            })}
            {target !== undefined && <span className="pointer-events-none absolute -inset-y-1 z-10 w-1 -translate-x-1/2 bg-white shadow-[0_0_8px_white]" style={{ left: pct(blocks[target]?.start ?? total) }} />}
            <span className={cn("pointer-events-none absolute -top-1 z-10 w-px bg-fg mix-blend-difference", plan.broll?.length ? "-bottom-15" : "-bottom-8")} style={{ left: pct(at) }}>
              <span className="absolute -top-1 size-2 -translate-x-1/2 rotate-45 bg-fg" />
            </span>
          </div>
          {!!plan.broll?.length && <><span className="text-[10px] text-muted" title="B-roll">B</span>
            <div className="relative h-6 rounded-sm bg-raised">
              {plan.broll.map((b, i) => <button key={i} title={`B-roll ${i + 1} · ${b.duration.toFixed(1)}s`}
                className="absolute inset-y-0 truncate rounded-sm border border-panel bg-fg px-1 text-left text-[11px] font-medium text-bg"
                style={{ left: pct(b.at), width: pct(b.duration) }} onClick={() => onBroll(i)}>B-roll {i + 1}</button>)}
            </div></>}
          <Captions className="size-4 text-muted" />
          <div className="relative h-7 overflow-hidden rounded-sm bg-raised">
            {plan.captions.map((p, i) => {
              const text = p.words.map((w) => w.text).join(" ");
              return <button key={i} onClick={() => onCaption(p.start)} title={text}
                className="absolute inset-y-0 truncate rounded-sm border-l border-panel bg-line px-1 text-left text-[11px] hover:bg-fg hover:text-bg"
                style={{ left: pct(p.start), width: pct(p.end - p.start) }}>{text}</button>;
            })}
            {!plan.captions.length && <span className="px-2 leading-7 text-muted">No captions</span>}
          </div>
          {!!plan.zoomEvents.length && <><span className="text-[10px] text-muted">FX</span><div className="relative h-1">
            {plan.zoomEvents.map((z, i) => <span key={i} className="absolute inset-y-0 rounded-full bg-fg/40" style={{ left: pct(z.at), width: pct(z.duration) }} title="Zoom" />)}
          </div></>}
        </div>
      </div>
    </section>
  );
}
