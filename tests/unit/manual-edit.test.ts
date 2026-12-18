import { describe, expect, it } from "vitest";
import { applyManualEdit, buildAss, EditPlanSchema, shownCaptions, type EditPlan } from "@oneclip/core";

const w = (text: string, start: number, end: number) => ({ text, start, end, emphasis: false });
const plan: EditPlan = EditPlanSchema.parse({
  version: 1,
  clipId: "c",
  planner: "template",
  sourceStart: 100,
  sourceEnd: 120,
  output: { width: 1080, height: 1920, fps: 30 },
  editing: { removeSilences: false, layout: "crop-center", cropMode: "center", captionPreset: "bold-pop", transitionPreset: "none", zoomIntensity: 0.1 },
  template: "podcast-short",
  title: "t",
  // 4 s at 1×, then 6 s of source at 2× = 3 s: 7 s out.
  cuts: [
    { start: 100, end: 104, frame: { mode: "crop", x: 0.5 } },
    { start: 110, end: 116, speed: 2, audioFrom: 110 },
  ],
  bed: { start: 200, end: 230, volume: 0.3, duck: 0.2, duckUnder: [{ start: 0, end: 3 }, { start: 5, end: 7 }] },
  captions: [
    { start: 0, end: 1.5, words: [w("the", 0, 0.5), w("one", 0.5, 1), w("habit", 1, 1.5)] },
    { start: 2, end: 3, words: [w("that", 2, 2.5), w("changed", 2.5, 3)] },
    { start: 5, end: 6.5, words: [w("everything", 5, 6.5)] },
  ],
  zoomEvents: [{ at: 0.5, duration: 1.2, scale: 1.1 }, { at: 5.5, duration: 1.2, scale: 1.1 }],
  audio: { normalize: true, targetLufs: -14 },
  outputDuration: 7,
  reasoning: "",
});
const text = (p: EditPlan) => p.captions.map((c) => c.words.map((x) => x.text).join(" "));

describe("manual edit", () => {
  it("keeps audio and captions beneath B-roll and advances its offset on a trim", () => {
    const b = { asset: "source", at: 1, duration: 3, offset: 22 };
    const next = applyManualEdit(plan, { broll: [b] });
    expect(next.cuts).toEqual(plan.cuts);
    expect(next.captions).toEqual(plan.captions);
    expect(next.outputDuration).toBe(plan.outputDuration);
    expect(applyManualEdit(next, { trim: { start: 2, end: 3.5 } }).broll).toEqual([{ ...b, at: 0, duration: 1.5, offset: 23 }]);
    expect(() => applyManualEdit(plan, { broll: [b, b] })).toThrow(/overlap/);
    expect(() => applyManualEdit(plan, { broll: [{ ...b, asset: "../other" }] })).toThrow();
    expect(applyManualEdit(next, { broll: [] }).broll).toEqual([]);
  });

  it("places captions in both render paths and can reset placement", () => {
    const moved = applyManualEdit(plan, { captionPosition: { x: 0.4, y: 0.25 } });
    expect(shownCaptions(moved).every((p) => p.y === 0.25)).toBe(true);
    expect(buildAss(moved)).toContain("\\pos(432,480)");
    expect(applyManualEdit(moved, { captionPosition: null }).editing.captionPosition).toBeUndefined();
    expect(() => applyManualEdit(plan, { captionPosition: { x: 1.5, y: -1 } })).toThrow();
  });

  it("inserts another clip at a shot boundary, preserving both sets of captions and zooms", () => {
    const library = new Map([["clip-other", plan]]);
    const result = applyManualEdit(plan, { arrange: { kind: "insert", key: "clip-other", to: 1 } }, library);
    expect(result.cuts.map((c) => c.start)).toEqual([100, 100, 110, 110]);
    expect(result.outputDuration).toBe(14);
    expect(result.captions.map((c) => c.start)).toEqual([0, 2, 4, 6, 9, 12]);
    expect(result.zoomEvents.map((z) => z.at)).toEqual([0.5, 4.5, 9.5, 12.5]);
    expect(() => applyManualEdit(plan, { arrange: { kind: "insert", key: "unknown", to: 0 } }, library)).toThrow(/unavailable/);
  });

  it("moves, splits and deletes shots with borrowed audio at double speed", () => {
    const first = applyManualEdit(plan, { arrange: { kind: "move", from: 1, to: 0 } });
    expect(first.cuts.map((c) => c.start)).toEqual([110, 100]);
    expect(first.captions.map((p) => p.start)).toEqual([1, 3, 5]);
    const split = applyManualEdit(first, { arrange: { kind: "split", at: 1 } });
    expect(split.cuts[1]).toMatchObject({ start: 112, audioFrom: 112, speed: 2 });
    const removed = applyManualEdit(split, { arrange: { kind: "remove", from: 0 } });
    expect(removed.outputDuration).toBe(6);
    expect(removed.captions[0]?.start).toBe(0);
    expect(() => applyManualEdit(plan, { arrange: { kind: "split", at: 4 } })).toThrow();
  });

  it("trims the start and end and moves everything with it", () => {
    const p = applyManualEdit(plan, { trim: { start: 2, end: 6 } });
    expect(p.outputDuration).toBe(4);
    // Shot 1 keeps source 102–104; shot 2 (2×) keeps output 4–6 = source 110–114, and its borrowed audio follows.
    expect(p.cuts).toEqual([
      { start: 102, end: 104, frame: { mode: "crop", x: 0.5 } },
      { start: 110, end: 114, speed: 2, audioFrom: 110 },
    ]);
    expect(text(p)).toEqual(["that changed", "everything"]);
    expect(p.captions[0]).toMatchObject({ start: 0, end: 1 });
    expect(p.captions[1]).toMatchObject({ start: 3, end: 4 });
    // The zoom before the trim goes; the one inside it moves and is cut short at the new end.
    expect(p.zoomEvents).toEqual([{ at: 3.5, duration: 0.5, scale: 1.1 }]);
    expect(p.bed).toMatchObject({ start: 202, end: 230, duckUnder: [{ start: 0, end: 1 }, { start: 3, end: 4 }] });
    expect(p.sourceStart).toBe(102);
    expect(p.sourceEnd).toBe(230);
  });

  it("cuts into a sped-up shot at the right source time", () => {
    const p = applyManualEdit(plan, { trim: { start: 5, end: 7 } });
    expect(p.cuts).toEqual([{ start: 112, end: 116, speed: 2, audioFrom: 112 }]);
    expect(p.zoomEvents).toEqual([{ at: 0.5, duration: 1.2, scale: 1.1 }]);
  });

  it("refuses a trim that leaves less than a second", () => {
    expect(() => applyManualEdit(plan, { trim: { start: 3, end: 3.5 } })).toThrow(/at least 1 s/);
    expect(() => applyManualEdit(plan, { trim: { start: 6.5, end: 9 } })).toThrow(/at least 1 s/);
  });

  it("reframes one shot: fit, a moved and zoomed crop, a split", () => {
    expect(applyManualEdit(plan, { frames: [{ cut: 1, frame: { mode: "fit" } }] }).cuts[1]?.frame).toEqual({ mode: "fit" });
    const p = applyManualEdit(plan, { frames: [{ cut: 0, frame: { mode: "crop", x: 0.2, y: 0.3, zoom: 1.6 } }] });
    expect(p.cuts[0]?.frame).toEqual({ mode: "crop", x: 0.2, y: 0.3, zoom: 1.6 });
    expect(p.cuts[1]?.frame).toBeUndefined();
    expect(applyManualEdit(plan, { frames: [{ cut: 0, frame: { mode: "split", x: 0.25, x2: 0.75 } }] }).cuts[0]?.frame?.mode).toBe("split");
    expect(() => applyManualEdit(plan, { frames: [{ cut: 5, frame: { mode: "fit" } }] })).toThrow(/no shot 6/);
    expect(() => applyManualEdit(plan, { frames: [{ cut: 0, frame: { mode: "crop", zoom: 9 } }] })).toThrow();
  });

  it("rewrites caption text, keeping word timing when the count matches", () => {
    const p = applyManualEdit(plan, { captions: [{ index: 0, text: "The ONE habit" }, { index: 1, text: "that changed my whole life" }, { index: 2, text: "  " }] });
    expect(text(p)).toEqual(["The ONE habit", "that changed my whole life"]);
    expect(p.captions[0]?.words.map((x) => x.start)).toEqual([0, 0.5, 1]);
    // A different word count spreads the words over the page's own time.
    expect(p.captions[1]?.words.map((x) => [x.start, x.end])).toEqual([[2, 2.2], [2.2, 2.4], [2.4, 2.6], [2.6, 2.8], [2.8, 3]]);
    expect(() => applyManualEdit(plan, { captions: [{ index: 9, text: "x" }] })).toThrow(/no caption 10/);
  });

  it("applies caption edits before the trim, so indices are the ones the user saw", () => {
    const p = applyManualEdit(plan, { captions: [{ index: 2, text: "EVERYTHING" }], trim: { start: 4, end: 7 }, captionPreset: "karaoke" });
    expect(text(p)).toEqual(["EVERYTHING"]);
    expect(p.editing.captionPreset).toBe("karaoke");
  });
});
