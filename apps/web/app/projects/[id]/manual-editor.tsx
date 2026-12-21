"use client";

import { CAPTION_PRESETS, type EditPlan, type Frame, frameOf, type ManualEdit, captionY, shownCaptions } from "@oneclip/core/browser";
import { Move, RotateCcw, Scissors } from "lucide-react";
import { useState } from "react";
import { Button, Field, Input, Segmented, Select } from "@/components/ui";
import { cn, fmtTime } from "@/lib/utils";

const PRESET_NAMES: Record<(typeof CAPTION_PRESETS)[number], string> = { "bold-pop": "Bold pop", clean: "Clean", karaoke: "Karaoke", streamer: "Streamer", keywords: "Key words only", none: "No captions", reel: "Reel" };
const r2 = (n: number) => Math.round(n * 100) / 100;

function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.5rem] items-center gap-2 text-xs text-muted">
      {label}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-tally" />
      <span className="num text-right">{value.toFixed(2)}</span>
    </label>
  );
}

interface Props {
  plan: EditPlan;
  at: number;
  shot: number;
  onEdit: (edit: ManualEdit, group?: string) => void;
  seek: (t: number) => void;
}

export function FrameEditor({ plan, shot, at, onEdit }: Props) {
  const cut = plan.cuts[shot];
  const frame = frameOf(cut, plan);
  const setFrame = (f: Frame) => onEdit({ frames: [{ cut: shot, frame: f }] }, "frame-" + shot);
  return (
    <div className="grid content-start gap-5 p-4 text-sm">
      <div className="grid gap-3">
        <h3 className="font-medium">Shot {shot + 1} <span className="num ml-2 text-xs text-muted">{fmtTime(cut.start)} – {fmtTime(cut.end)}</span></h3>
        <Segmented
          label="How the shot fills the frame"
          value={frame.mode}
          onChange={(mode) => setFrame(mode === "fit" ? { mode } : mode === "split" ? { mode, x: frame.x ?? 0.25, x2: frame.x2 ?? 0.75 } : { mode, x: frame.x ?? 0.5, zoom: frame.zoom })}
          options={[
            ["crop", "Fill"],
            ["fit", "Fit"],
            ["split", "Split"],
          ]}
        />
        {frame.mode === "crop" ? (
          <>
            <Slider label="Left ↔ right" value={frame.x ?? 0.5} min={0} max={1} step={0.01} onChange={(x) => setFrame({ ...frame, x })} />
            <Slider label="Up ↕ down" value={frame.y ?? 0.5} min={0} max={1} step={0.01} onChange={(y) => setFrame({ ...frame, y })} />
            <Slider label="Zoom" value={frame.zoom ?? 1} min={1} max={8} step={0.05} onChange={(zoom) => setFrame({ ...frame, zoom })} />
          </>
        ) : frame.mode === "split" ? (
          <>
            <Slider label="Top person" value={frame.x ?? 0.25} min={0} max={1} step={0.01} onChange={(x) => setFrame({ ...frame, x })} />
            <Slider label="Bottom person" value={frame.x2 ?? 0.75} min={0} max={1} step={0.01} onChange={(x2) => setFrame({ ...frame, x2 })} />
            <Slider label="Zoom" value={frame.zoom ?? 1} min={1} max={8} step={0.05} onChange={(zoom) => setFrame({ ...frame, zoom })} />
          </>
        ) : (
          <p className="text-xs text-muted">The whole picture, over a blurred copy.</p>
        )}
      </div>

      <Trim key={plan.outputDuration} duration={plan.outputDuration} at={at} onEdit={onEdit} />
    </div>
  );
}

function Trim({ duration, at, onEdit }: Pick<Props, "at" | "onEdit"> & { duration: number }) {
  const [trim, setTrim] = useState({ start: 0, end: duration });
  return (
    <div className="grid gap-3 border-t border-line pt-4">
      <h3 className="font-medium">Trim timeline</h3>
      <div className="grid grid-cols-2 gap-2">
        {(["start", "end"] as const).map((k) => (
          <div key={k}>
            <Field label={k === "start" ? "Start (s)" : "End (s)"}>
              <Input className="min-w-0 px-2" type="number" min={0} max={duration} step={0.01} value={r2(trim[k])}
                onChange={(e) => setTrim({ ...trim, [k]: Number(e.target.value) })} />
            </Field>
            <Button className="px-1 text-xs" size="sm" variant="ghost" onClick={() => setTrim({ ...trim, [k]: at })}>Use {fmtTime(at)}</Button>
          </div>
        ))}
      </div>
      <Button size="sm" onClick={() => onEdit({ trim })} disabled={trim.start === 0 && trim.end === duration}><Scissors />Apply trim</Button>
    </div>
  );
}

export function CaptionEditor({ plan, at, onEdit, seek }: Props) {
  const pos = plan.editing.captionPosition ?? { x: 0.5, y: captionY(plan, at) };
  const first = shownCaptions(plan)[0];
  return (
    <div className="grid content-start gap-3 p-4 text-sm">
      <Field label="Caption style">
        <Select aria-label="Caption style" value={plan.editing.captionPreset}
          onChange={(e) => onEdit({ captionPreset: e.target.value as ManualEdit["captionPreset"] })}
          options={CAPTION_PRESETS.map((p) => [p, PRESET_NAMES[p]] as const)} />
      </Field>
      <div className="flex items-center gap-2 text-xs text-muted">
        <Move className="size-4 shrink-0" />Drag captions in the preview to move them all.
      </div>
      <Slider label="Horizontal" value={pos.x} min={0.3} max={0.7} step={0.01} onChange={(x) => onEdit({ captionPosition: { ...pos, x } }, "position")} />
      <Slider label="Vertical" value={pos.y} min={0.12} max={0.88} step={0.01} onChange={(y) => onEdit({ captionPosition: { ...pos, y } }, "position")} />
      <div className="flex flex-wrap gap-1">
        {first && <Button className="px-2 text-xs" size="sm" onClick={() => seek(first.start)}>Show first caption</Button>}
        <Button className="px-2 text-xs" size="sm" variant="ghost" disabled={!plan.editing.captionPosition} onClick={() => onEdit({ captionPosition: null })}>
          <RotateCcw />Auto position
        </Button>
      </div>
      {!first && <p className="text-xs text-muted">{!plan.captions.length ? "This clip has no caption track." : "Choose Clean or Bold pop to show all words."}</p>}
      <p className="border-t border-line pt-3 text-xs text-muted">Edit text or clear a line to remove it.</p>
      <ol className="grid gap-1.5">
        {plan.captions.map((c, i) => {
          const text = c.words.map((w) => w.text).join(" ");
          return (
            <li key={c.start + ":" + i + ":" + text} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-1">
              <button className={cn("num text-xs hover:underline", at >= c.start && at < c.end ? "text-fg" : "text-muted")} onClick={() => seek(c.start)}>{fmtTime(c.start)}</button>
              <Input className={cn("h-8 px-2", at >= c.start && at < c.end && "border-fg/70")} aria-label={`Caption ${i + 1}`} maxLength={160}
                defaultValue={text} onFocus={() => seek(c.start)}
                onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                onBlur={(e) => { if (e.target.value !== text) onEdit({ captions: [{ index: i, text: e.target.value }] }); }} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
