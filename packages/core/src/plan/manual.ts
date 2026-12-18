import { z } from "zod";
import { MAX_MIX_SECONDS, totalDuration } from "./compile.ts";
import { BrollSchema, fitBroll, CAPTION_PRESETS, CaptionPositionSchema, EditPlanSchema, FrameSchema, type Caption, type EditPlan } from "./schema.ts";

const index = z.number().int().min(0).max(200);
const Arrange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("insert"), key: z.string().min(1).max(160), to: index }),
  z.object({ kind: z.literal("move"), from: index, to: index }),
  z.object({ kind: z.literal("remove"), from: index }),
  z.object({ kind: z.literal("split"), at: z.number().positive() }),
]);
export type Arrangement = z.infer<typeof Arrange>;
export type Footage = Pick<EditPlan, "cuts" | "captions" | "zoomEvents">;
export type Library = Map<string, Footage>;

/**
 * What a person changes by hand in the editor. Indices are the plan's cuts and captions as they are before the
 * edit; `trim` is in output seconds (what the viewer sees) and only ever shortens the clip.
 */
export const ManualEditSchema = z.object({
  broll: z.array(BrollSchema).max(40).optional(),
  arrange: Arrange.optional(),
  captionPosition: CaptionPositionSchema.nullable().optional(),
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
export function trimPlan(plan: EditPlan, a: number, b: number, minimum = MIN_CLIP_SECONDS): EditPlan {
  b = Math.min(b, plan.outputDuration);
  if (!(a >= 0 && b - a >= minimum)) throw new Error(`Keep at least ${minimum} s of the clip.`);
  const cuts: EditPlan["cuts"] = [];
  let acc = 0;
  for (const c of plan.cuts) {
    const speed = c.speed ?? 1;
    const len = (c.end - c.start) / speed;
    const from = Math.max(a, acc);
    const to = Math.min(b, acc + len);
    if (to - from > 0.0005) {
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
    broll: fitBroll(plan.broll, span, a),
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
export function applyManualEdit(plan: EditPlan, raw: ManualEdit, library: Library = new Map()): EditPlan {
  const edit = ManualEditSchema.parse(raw);
  let next: EditPlan = { ...plan, editing: { ...plan.editing, ...(edit.captionPreset ? { captionPreset: edit.captionPreset } : {}) } };
  if (edit.captionPosition !== undefined) next.editing.captionPosition = edit.captionPosition ?? undefined;
  if (edit.arrange) next = arrange(next, edit.arrange, library);
  if (edit.broll) {
    const ordered = [...edit.broll].sort((a, b) => a.at - b.at);
    if (ordered.some((b, i) => b.duration < 0.033 || b.at + b.duration > next.outputDuration + 0.001 ||
      i > 0 && b.at < ordered[i - 1]!.at + ordered[i - 1]!.duration - 0.001))
      throw new Error("Place B-roll inside the clip without overlapping another cutaway.");
    next.broll = ordered;
  }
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

/** Cut only at splice points, so caption pages crossing untouched shot boundaries stay intact. */
function arrange(plan: EditPlan, action: Arrangement, library: Library): EditPlan {
  const n = plan.cuts.length;
  const boundaries = [0];
  for (const c of plan.cuts) boundaries.push((boundaries.at(-1) ?? 0) + totalDuration([c]));
  const time = (i: number) => {
    const t = boundaries[i];
    if (t === undefined) throw new Error("That shot is no longer on the timeline.");
    return t;
  };
  if (action.kind === "split") {
    const i = boundaries.findIndex((t) => t > action.at) - 1;
    const c = plan.cuts[i];
    if (!c || Math.min(action.at - time(i), time(i + 1) - action.at) * (c.speed ?? 1) < 0.2)
      throw new Error("Move the playhead at least 0.2 seconds inside a shot.");
    const offset = (action.at - time(i)) * (c.speed ?? 1);
    const start = r3(c.start + offset);
    const second = { ...c, start, ...(c.audioFrom !== undefined ? { audioFrom: r3(c.audioFrom + offset) } : {}) };
    return { ...plan, cuts: [...plan.cuts.slice(0, i), { ...c, end: start }, second, ...plan.cuts.slice(i + 1)] };
  }
  const parts: Footage[] = [];
  function keep(a: number, b: number) {
    if (b > a) parts.push(trimPlan(plan, time(a), time(b), 0));
  }
  if (action.kind === "insert") {
    const item = library.get(action.key);
    if (!item) throw new Error("That source is unavailable. Refresh the library.");
    keep(0, action.to);
    parts.push(item);
    keep(action.to, n);
  } else {
    const { from } = action;
    time(from + 1);
    if (action.kind === "remove") {
      keep(0, from);
      keep(from + 1, n);
    } else {
      const { to } = action; // insertion boundary in the original timeline
      if (to === from || to === from + 1) return plan;
      keep(0, Math.min(from, to));
      keep(from + 1, to);
      keep(from, from + 1);
      keep(to, from);
      keep(Math.max(to, from + 1), n);
    }
  }
  const cuts = parts.flatMap((p) => p.cuts);
  const outputDuration = r3(totalDuration(cuts));
  if (outputDuration < MIN_CLIP_SECONDS) throw new Error("Keep at least one second on the timeline.");
  if (cuts.length > 200 || outputDuration > MAX_MIX_SECONDS) throw new Error("A clip can have up to 200 shots and 10 minutes.");
  const captions: EditPlan["captions"] = [];
  const zoomEvents: EditPlan["zoomEvents"] = [];
  let offset = 0;
  for (const part of parts) {
    const shift = <T extends { start: number; end: number }>(r: T) => ({ ...r, start: r3(offset + r.start), end: r3(offset + r.end) });
    captions.push(...part.captions.map((p) => ({ ...shift(p), words: p.words.map(shift) })));
    zoomEvents.push(...part.zoomEvents.map((z) => ({ ...z, at: r3(offset + z.at) })));
    offset += totalDuration(part.cuts);
  }
  // The destination's background track stays continuous. Its speech envelope follows the new dialogue.
  const bed = plan.bed && { ...plan.bed, duckUnder: captions.slice(0, 400).map(({ start, end }) => ({ start, end })) };
  const sourceStart = Math.min(bed?.start ?? Infinity, ...cuts.map((c) => Math.min(c.start, c.audioFrom ?? Infinity)));
  const sourceEnd = Math.max(bed?.end ?? 0, ...cuts.map((c) => Math.max(c.end, (c.audioFrom ?? c.start) + c.end - c.start)));
  return { ...plan, cuts, captions, zoomEvents, bed, outputDuration, sourceStart, sourceEnd, broll: fitBroll(plan.broll, outputDuration) };
}
