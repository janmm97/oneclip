"use client";

import { CAPTION_PRESETS, type EditPlan, type Frame, frameOf, type ManualEdit } from "@oneclip/core/browser";
import { RotateCcw, Save } from "lucide-react";
import { useState } from "react";
import { Button, Field, Input, Segmented, Select } from "@/components/ui";
import { cn, fmtTime } from "@/lib/utils";

/** The editor's working copy: per-shot frames and caption texts keyed by their index in the saved plan. */
export interface Draft {
  trim?: { start: number; end: number };
  frames: Record<number, Frame>;
  captions: Record<number, string>;
  captionPreset?: ManualEdit["captionPreset"];
}
export const emptyDraft = (): Draft => ({ frames: {}, captions: {} });
export const isEmpty = (d: Draft) => !d.trim && !d.captionPreset && !Object.keys(d.frames).length && !Object.keys(d.captions).length;
export const toEdit = (d: Draft): ManualEdit => ({
  ...(d.trim ? { trim: d.trim } : {}),
  ...(d.captionPreset ? { captionPreset: d.captionPreset } : {}),
  frames: Object.entries(d.frames).map(([cut, frame]) => ({ cut: Number(cut), frame })),
  captions: Object.entries(d.captions).map(([index, text]) => ({ index: Number(index), text })),
});

const PRESET_NAMES: Record<(typeof CAPTION_PRESETS)[number], string> = { "bold-pop": "Bold pop", clean: "Clean", karaoke: "Karaoke", streamer: "Streamer (on the seam)", keywords: "Key words only", none: "No captions" };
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

/**
 * Hand editing, as in Opus Clip: trim the ends, reframe any shot (fill, fit or split, where and how close),
 * fix caption words and pick the caption style. Changes play in the monitor at once; Save stores them and
 * renders a new preview. `at` is the playhead in the previewed (already trimmed) clip.
 */
export function ManualEditor({ plan, draft, setDraft, at, onSave, saving }: { plan: EditPlan; draft: Draft; setDraft: (d: Draft) => void; at: number; onSave: () => void; saving: boolean }) {
  const [shot, setShot] = useState(0);
  const cut = plan.cuts[Math.min(shot, plan.cuts.length - 1)];
  const frame: Frame = draft.frames[shot] ?? (cut ? frameOf(cut, plan) : { mode: "crop" });
  const setFrame = (f: Frame) => setDraft({ ...draft, frames: { ...draft.frames, [shot]: f } });
  const trim = draft.trim ?? { start: 0, end: plan.outputDuration };
  // The playhead is in trimmed time; the trim is in the saved clip's time.
  const playhead = r2(Math.min(plan.outputDuration, (draft.trim?.start ?? 0) + at));
  const setTrim = (t: { start: number; end: number }) => setDraft({ ...draft, trim: t.start <= 0 && t.end >= plan.outputDuration ? undefined : t });

  return (
    <section aria-label="Edit by hand" className="glass grid gap-4 rounded-lg p-3 text-sm">
      <div className="grid gap-2">
        <h3 className="font-medium">Trim</h3>
        <div className="grid grid-cols-2 gap-2">
          {(["start", "end"] as const).map((k) => (
            <Field key={k} label={k === "start" ? "Starts at (s)" : "Ends at (s)"}>
              <div className="flex gap-1">
                <Input type="number" min={0} max={plan.outputDuration} step={0.1} value={r2(trim[k])} onChange={(e) => setTrim({ ...trim, [k]: Number(e.target.value) })} />
                <Button size="sm" variant="ghost" onClick={() => setTrim({ ...trim, [k]: playhead })} title="Use the playhead" aria-label={`Set ${k === "start" ? "the start" : "the end"} to the playhead, ${fmtTime(playhead)}`}>
                  Set to {fmtTime(playhead)}
                </Button>
              </div>
            </Field>
          ))}
        </div>
      </div>

      <div className="grid gap-2">
        <h3 className="font-medium">Framing</h3>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Shot">
          {plan.cuts.map((c, i) => (
            <Button key={i} size="sm" variant="ghost" aria-pressed={i === shot} onClick={() => setShot(i)} className={cn(i === shot && "bg-raised", draft.frames[i] && "text-tally-fg")} title={`${fmtTime(c.start)}–${fmtTime(c.end)} in the source`}>
              Shot {i + 1}
            </Button>
          ))}
        </div>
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
            <Slider label="Zoom" value={frame.zoom ?? 1} min={1} max={3} step={0.05} onChange={(zoom) => setFrame({ ...frame, zoom })} />
          </>
        ) : frame.mode === "split" ? (
          <>
            <Slider label="Top person" value={frame.x ?? 0.25} min={0} max={1} step={0.01} onChange={(x) => setFrame({ ...frame, x })} />
            <Slider label="Bottom person" value={frame.x2 ?? 0.75} min={0} max={1} step={0.01} onChange={(x2) => setFrame({ ...frame, x2 })} />
            <Slider label="Zoom" value={frame.zoom ?? 1} min={1} max={3} step={0.05} onChange={(zoom) => setFrame({ ...frame, zoom })} />
          </>
        ) : (
          <p className="text-xs text-muted">The whole picture, over a blurred copy.</p>
        )}
      </div>

      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium">Captions</h3>
          <Select
            aria-label="Caption style"
            className="h-8 w-auto"
            value={draft.captionPreset ?? plan.editing.captionPreset}
            onChange={(e) => setDraft({ ...draft, captionPreset: e.target.value as Draft["captionPreset"] })}
            options={CAPTION_PRESETS.map((p) => [p, PRESET_NAMES[p]] as const)}
          />
        </div>
        <ol className="grid max-h-64 gap-1 overflow-auto pr-1">
          {plan.captions.map((c, i) => (
            <li key={i} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-2">
              <span className="num text-xs text-muted">{fmtTime(c.start)}</span>
              <Input
                className="h-8"
                aria-label={`Caption ${i + 1}`}
                maxLength={160}
                value={draft.captions[i] ?? c.words.map((w) => w.text).join(" ")}
                onChange={(e) => setDraft({ ...draft, captions: { ...draft.captions, [i]: e.target.value } })}
              />
            </li>
          ))}
        </ol>
        <p className="text-xs text-muted">Clear a caption to remove it.</p>
      </div>

      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={onSave} loading={saving} disabled={isEmpty(draft)}>
          <Save aria-hidden />
          Save changes
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDraft(emptyDraft())} disabled={isEmpty(draft) || saving}>
          <RotateCcw aria-hidden />
          Undo all
        </Button>
      </div>
    </section>
  );
}
