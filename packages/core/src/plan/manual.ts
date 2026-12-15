import { z } from "zod";
import { CAPTION_PRESETS, EditPlanSchema, FrameSchema, type Caption, type EditPlan } from "./schema.ts";

/**
 * What a person changes by hand in the editor. Indices are the plan's cuts and captions as they are before the
 * edit; `trim` is in output seconds (what the viewer sees) and only ever shortens the clip.
 */
export const ManualEditSchema = z.object({
  trim: z.object({ start: z.number().nonnegative(), end: z.number().positive() }).optional(),
  frames: z.array(z.object({ cut: z.number().int().min(0).max(199), frame: FrameSchema })).max(200).optional(),
  /** New text for a caption page; an empty text removes the page. */
  captions: z.array(z.object({ index: z.number().int().min(0).max(999), text: z.string().max(160) })).max(1000).optional(),
  captionPreset: z.enum(CAPTION_PRESETS).optional(),
});
export type ManualEdit = z.infer<typeof ManualEditSchema>;

/** Shortest clip a trim may leave. */
export const MIN_CLIP_SECONDS = 1;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function retext(c: Caption, text: string): Caption | undefined {
  const words = text.replace(/[\r\n]+/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return undefined;
  // Same word count: keep each word's timing and emphasis. Otherwise spread the words evenly over the page.
  if (words.length === c.words.length) return { ...c, words: c.words.map((w, i) => ({ ...w, text: words[i] as string })) };
  const step = (c.end - c.start) / words.length;
  return { ...c, words: words.map((t, i) => ({ text: t, start: r3(c.start + i * step), end: r3(c.start + (i + 1) * step), emphasis: false })) };
}

/** Keep output time [a, b] of a plan: cuts, captions, zooms and the audio bed all move together. */
export function trimPlan(plan: EditPlan, a: number, b: number): EditPlan {
  b = Math.min(b, plan.outputDuration);
  if (!(a >= 0 && b - a >= MIN_CLIP_SECONDS)) throw new Error(`Keep at least ${MIN_CLIP_SECONDS} s of the clip.`);
  const cuts: EditPlan["cuts"] = [];
  let acc = 0;
  for (const c of plan.cuts) {
    const speed = c.speed ?? 1;
    const len = (c.end - c.start) / speed;
    const from = Math.max(a, acc);
    const to = Math.min(b, acc + len);
    if (to - from > 0.05) {
      const head = (from - acc) * speed;
      cuts.push({
        ...c,
        start: r3(c.start + head),
        end: r3(c.start + (to - acc) * speed),
        ...(c.audioFrom !== undefined ? { audioFrom: r3(c.audioFrom + head) } : {}),
      });
    }
    acc += len;
  }
  const span = r3(cuts.reduce((s, c) => s + (c.end - c.start) / (c.speed ?? 1), 0));
  const shift = (t: number) => r3(Math.min(span, Math.max(0, t - a)));
  const captions = plan.captions
    .filter((p) => p.end > a && p.start < b)
    .map((p) => ({
      ...p,
      start: shift(p.start),
      end: shift(p.end),
      words: p.words.filter((w) => w.end > a && w.start < b).map((w) => ({ ...w, start: shift(w.start), end: shift(w.end) })),
    }))
    .filter((p) => p.end > p.start && p.words.length);
  const zoomEvents = plan.zoomEvents
    .filter((z) => z.at >= a && z.at < b)
    .map((z) => ({ ...z, at: shift(z.at), duration: Math.min(z.duration, r3(span - shift(z.at))) }))
    .filter((z) => z.duration > 0);
  let bed = plan.bed;
  if (bed) {
    const start = r3(bed.start + a);
    const duckUnder = bed.duckUnder.filter((r) => r.end > a && r.start < b).map((r) => ({ start: shift(r.start), end: shift(r.end) })).filter((r) => r.end > r.start);
    bed = bed.end - start >= 0.5 ? { ...bed, start, duckUnder } : undefined;
  }
  const used = [...cuts.map((c) => [c.start, c.end]), ...cuts.filter((c) => c.audioFrom !== undefined).map((c) => [c.audioFrom as number, (c.audioFrom as number) + c.end - c.start])];
  if (bed) used.push([bed.start, bed.end]);
  const { bed: _old, ...rest } = plan;
  return {
    ...rest,
    ...(bed ? { bed } : {}),
    cuts,
    captions,
    zoomEvents,
    outputDuration: span,
    sourceStart: Math.min(...used.map((u) => u[0] as number)),
    sourceEnd: Math.max(...used.map((u) => u[1] as number)),
  };
}

/**
 * Apply a hand edit to a plan and validate the result. Pure and browser-safe: the editor runs it for the live
 * preview and the server runs it again before saving, so what you see is what renders.
 */
export function applyManualEdit(plan: EditPlan, raw: ManualEdit): EditPlan {
  const edit = ManualEditSchema.parse(raw);
  let next: EditPlan = { ...plan, editing: { ...plan.editing, ...(edit.captionPreset ? { captionPreset: edit.captionPreset } : {}) } };
  if (edit.frames?.length) {
    const cuts = [...next.cuts];
    for (const { cut, frame } of edit.frames) {
      const c = cuts[cut];
      if (!c) throw new Error(`There is no shot ${cut + 1}.`);
      cuts[cut] = { ...c, frame };
    }
    next = { ...next, cuts };
  }
  if (edit.captions?.length) {
    const captions: (Caption | undefined)[] = [...next.captions];
    for (const { index, text } of edit.captions) {
      const c = next.captions[index];
      if (!c) throw new Error(`There is no caption ${index + 1}.`);
      captions[index] = retext(c, text);
    }
    next = { ...next, captions: captions.filter((c): c is Caption => !!c) };
  }
  if (edit.trim) next = trimPlan(next, edit.trim.start, edit.trim.end);
  return EditPlanSchema.parse(next);
}
