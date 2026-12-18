import { describe, expect, it } from "vitest";
import {
  camAt,
  type ClipCandidate,
  closeUp,
  compilePlan,
  type EditPlan,
  EditPlanSchema,
  type EditStyle,
  frameOf,
  type HookEvaluation,
  planClip,
  type PlanDraft,
  planToDraft,
  ProjectSettingsSchema,
  punchIn,
  styleDraft,
  styleFor,
  TemplatePlanner,
  type Transcript,
  type Word,
} from "@oneclip/core";

// One word every half second from 10 s; every eighth ends a sentence.
const words = Array.from({ length: 120 }, (_, i) => ({ word: i === 33 ? "$500" : `word${i % 8 === 7 ? "." : ""}`, start: 10 + i / 2, end: 10.4 + i / 2 })) as Word[];
const clip = { id: "c", videoId: "v", start: 10, end: 40, duration: 30, openingText: "word", transcript: "", precedingContext: "", followingContext: "" } satisfies ClipCandidate;
const base: PlanDraft = { template: "podcast-short", layout: "crop-center", cropMode: "center", captionPreset: "bold-pop", transitionPreset: "none", zoomIntensity: 0, removeSilences: false, keep: [], zoomAt: [], emphasis: [], title: "t", reasoning: "" };
const compiled = (draft: Partial<PlanDraft> = {}) => compilePlan(clip, words, { ...base, ...draft }, "t", "final", words, { sourceDuration: 100 });
const length = (c: EditPlan["cuts"][number]) => (c.end - c.start) / (c.speed ?? 1);
const total = (p: EditPlan) => p.cuts.reduce((sum, c) => sum + length(c), 0);

describe("edit styles", () => {
  it("picks the edit from the kind of video, unless the user chose one", () => {
    expect((["stream", "gameplay", "vlog", "sports", "footage", "podcast", "music_video", undefined] as const).map((c) => styleFor("auto", c))).toEqual(["streamer", "streamer", "irl", "irl", "general", "classic", "classic", "classic"]);
    expect(styleFor("classic", "stream")).toBe("classic");
  });

  it("sets each style's captions and pacing, and keeps every word of a translation", () => {
    const d = { ...base, removeSilences: true, zoomAt: [1], zoomIntensity: 0.5 };
    expect(styleDraft(d, "classic", words, clip)).toEqual(d);
    expect(styleDraft(d, "streamer", words, clip)).toMatchObject({ captionPreset: "streamer", removeSilences: true, zoomAt: [], zoomIntensity: 0 });
    expect(styleDraft(d, "irl", words, clip)).toMatchObject({ captionPreset: "none", removeSilences: false });
    expect(styleDraft(d, "general", words, clip)).toMatchObject({ captionPreset: "keywords", emphasis: ["$500"] });
    expect(styleDraft(d, "general", words, clip, true).captionPreset).toBe("streamer");
  });

  it.each(["streamer", "irl", "general"] as EditStyle[])("%s alternates wide and close without touching sound, words or length", (style) => {
    const before = compiled();
    const after = EditPlanSchema.parse(punchIn(before, style, words));
    expect(after.cuts.length).toBeGreaterThan(1);
    expect(after.cuts.map((c) => !!c.close)).toEqual(after.cuts.map((_, i) => i % 2 === 1));
    // Same source, in order, no gap or overlap.
    expect([after.cuts[0]?.start, after.cuts.at(-1)?.end]).toEqual([before.cuts[0]?.start, before.cuts.at(-1)?.end]);
    after.cuts.slice(1).forEach((c, i) => expect(c.start).toBe(after.cuts[i]?.end));
    expect(total(after)).toBeCloseTo(total(before), 6);
    expect(after.captions).toEqual(before.captions);
    // Every change is on an output frame.
    let at = 0;
    for (const c of after.cuts.slice(0, -1)) {
      at += length(c) * after.output.fps;
      expect(Math.abs(at - Math.round(at))).toBeLessThan(1e-6);
    }
  });

  it("leaves classic edits and very short clips alone", () => {
    const plan = compiled();
    expect(punchIn(plan, "classic", words)).toBe(plan);
    const short = compiled({ segments: [{ start: 10, end: 13 }] });
    expect(punchIn(short, "general", words)).toBe(short);
  });

  it("ends an IRL clip on a close-up that has room to land", () => {
    for (const end of [14.5, 18, 25, 33, 40]) {
      const last = punchIn(compiled({ segments: [{ start: 10, end }] }), "irl", words).cuts.at(-1) as EditPlan["cuts"][number];
      expect(last.close, `clip to ${end}`).toBe(true);
      expect(length(last)).toBeGreaterThan(1);
    }
  });

  it("changes framing on a cut that's already there, and keeps swapped sound and slow motion in step", () => {
    const joined = punchIn(compiled({ segments: [{ start: 10, end: 13.2 }, { start: 20, end: 30 }] }), "streamer", words);
    expect(joined.cuts.slice(0, 2)).toMatchObject([{ start: 10, end: 13.2 }, { start: 20, close: true }]);
    const slow = punchIn(compiled({ segments: [{ start: 10, end: 16, speed: 0.5, audioFrom: 50 }] }), "streamer", words);
    expect(slow.cuts.length).toBeGreaterThan(2);
    for (const c of slow.cuts) expect((c.audioFrom as number) - 50).toBeCloseTo(c.start - 10, 6);
    expect(total(slow)).toBeCloseTo(12, 6);
  });

  it("never makes more than 60 shots, and a styled plan can still be edited by chat", () => {
    const long = { ...clip, end: 190, duration: 180 };
    const said = Array.from({ length: 360 }, (_, i) => ({ word: "word", start: 10 + i / 2, end: 10.4 + i / 2 })) as Word[];
    const plan = punchIn(compilePlan(long, said, { ...base, segments: [{ start: 10, end: 190 }] }, "t", "final", said, { sourceDuration: 200 }), "general", said);
    expect(plan.cuts.length).toBeGreaterThan(40);
    expect(plan.cuts.length).toBeLessThanOrEqual(60);
    const again = compilePlan(long, said, planToDraft(plan), "t", "final", said, { sourceDuration: 200 });
    expect(again.cuts.map((c) => !!c.close)).toEqual(plan.cuts.map((c) => !!c.close));
  });
});

describe("close-ups", () => {
  const src = { width: 1920, height: 1080 };
  const out = { width: 1080, height: 1920 };
  const wide = { mode: "crop", x: 0.2, y: 0.5 } as const;

  it("goes in on the biggest face and stays inside the picture", () => {
    const face = { x0: 0.7, x1: 0.78, y0: 0.2, y1: 0.36 };
    const f = closeUp(wide, [{ x0: 0.1, x1: 0.12, y0: 0.1, y1: 0.14 }, face], src, out);
    expect(f.zoom).toBeGreaterThan(1.2);
    const w = out.width / ((src.width * out.height * (f.zoom as number)) / src.height);
    const left = (1 - w) * (f.x as number);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThan(face.x0);
    expect(left + w).toBeGreaterThan(face.x1);
  });

  it("without a face goes in on the middle of the same framing; a fitted shot stays whole", () => {
    expect(closeUp(wide, [], src, out).zoom).toBeGreaterThan(1.2);
    expect(closeUp({ mode: "fit" }, [], src, out)).toEqual({ mode: "fit" });
  });

  it("works before reframing too, and an explicit frame wins", () => {
    const plan = compiled();
    const cut = { start: 0, end: 2, close: true };
    expect(frameOf(cut, plan).zoom).toBeGreaterThan(1.2);
    const cam = camAt({ x0: 0, x1: 0.2, y0: 0, y1: 0.2 }, { x0: 0.05, x1: 0.12, y0: 0.03, y1: 0.12 }, src, out);
    expect(frameOf({ ...cut, frame: cam }, plan)).toEqual(cam);
  });
});

describe("planClip", () => {
  const transcript = { language: "en", words } as unknown as Transcript;
  const evaluation = { hookTypes: { primary: "humor" }, final: 60 } as unknown as HookEvaluation;
  const plan = async (settings: object, content?: "stream" | "vlog" | "podcast", t = transcript) => (await planClip(new TemplatePlanner(), clip, t, evaluation, ProjectSettingsSchema.parse(settings), words, content)).plan;

  it("edits a stream like a stream and leaves a podcast classic", async () => {
    const stream = await plan({}, "stream");
    expect(stream.editing.captionPreset).toBe("streamer");
    expect(stream.cuts.some((c) => c.close)).toBe(true);
    expect((await plan({}, "podcast")).cuts.some((c) => c.close)).toBe(false);
    expect((await plan({ editStyle: "classic" }, "stream")).cuts.some((c) => c.close)).toBe(false);
  });

  it("lets the user's own caption choice win, and never hides a translation", async () => {
    expect((await plan({ captionPreset: "bold-pop" }, "vlog")).editing.captionPreset).toBe("bold-pop");
    expect((await plan({}, "vlog")).editing.captionPreset).toBe("none");
    expect((await plan({ captions: "english" }, "vlog", { ...transcript, language: "es" })).editing.captionPreset).toBe("streamer");
  });

  it("styles the fallback plan when the agent fails", async () => {
    const broken = { name: "agent", available: async () => ({ ok: true, detail: "" }), plan: () => Promise.reject(new Error("down")) };
    const r = await planClip(broken, clip, transcript, evaluation, ProjectSettingsSchema.parse({ editStyle: "irl" }));
    expect(r.planError).toBe("down");
    expect(r.plan.cuts.at(-1)?.close).toBe(true);
  });
});
