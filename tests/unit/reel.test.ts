import { describe, expect, it } from "vitest";
import {
  agentPayload, buildAss, buildCaptions, buildFilterGraph, inputWindows, masterSrt, parseProbe,
  planClip, ProjectSettingsSchema, reelTitle, TemplatePlanner, type ClipCandidate, type HookEvaluation, type Transcript,
} from "@oneclip/core";

const candidate: ClipCandidate = {
  id: "c", videoId: "v", start: 2, end: 10, duration: 8, openingText: "Welcome back.",
  transcript: "", precedingContext: "", followingContext: "", onScreen: "0:03 a close-up",
};
const transcript: Transcript = {
  language: "en", engine: "test", model: "fixture", duration: 12,
  words: ["Welcome", "back.", "What", "went", "wrong?", "We", "skipped", "one", "test."].map((word, i) => {
    const start = [2, 2.5, 3.5, 4, 4.5, 7, 8, 8.5, 9.5][i]!;
    return { word, start, end: start + 0.45 };
  }),
};
const evaluation = { hookType: "curiosity", scores: {}, final: 0.8 } as HookEvaluation;
const settings = ProjectSettingsSchema.parse({ editStyle: "reel" });

describe("reel editing", () => {
  it("packs pauses and scene evidence for the initial planning pass", () => {
    const payload = agentPayload({ candidate, words: transcript.words, style: { edit: "reel" } });
    expect(payload).toMatchObject({ scenes: candidate.onScreen, phrases: [[2, 2.95, "Welcome back."], [3.5, 4.95, "What went wrong?"], [7, 7.45, "We"], [8, 8.95, "skipped one"], [9.5, 9.95, "test."]] });
    expect(payload).not.toHaveProperty("words");
  });

  it("tightens the speech, pads words and avoids a duplicate hook", async () => {
    const { plan } = await planClip(new TemplatePlanner(), candidate, transcript, evaluation, settings);
    expect(plan.cuts[0]!.start).toBeCloseTo(3.42);
    expect(plan.cuts[0]!.end).toBeCloseTo(5.11);
    expect(plan.cuts[1]!.start).toBeCloseTo(6.92);
    expect(plan.cuts.at(-1)!.end).toBeCloseTo(10.11);
    expect(plan.captions.flatMap((p) => p.words.map((w) => w.text))).toEqual(["What", "went", "wrong?", "We", "skipped", "one", "test."]);
    expect(reelTitle({ ...plan, title: "What went wrong?" })).toBeUndefined();
    expect(buildAss({ ...plan, title: "One expensive mistake" })).toContain("One expensive mistake");
    expect(masterSrt(plan)).toContain("00:00:00,080 --> 00:00:01,030\nWhat went");
    expect(masterSrt(plan)).not.toContain("Welcome");
  });

  it("keeps reordered speech on word edges and never flashes captions across a pause", async () => {
    const base = await new TemplatePlanner().plan({ candidate, words: transcript.words, style: {} });
    const planner = { name: "fixture", available: async () => ({ ok: true, detail: "" }), plan: async () => ({
      ...base, segments: [{ start: 7.1, end: 9.7 }, { start: 3.6, end: 4.6 }],
    }) };
    const { plan } = await planClip(planner, candidate, transcript, evaluation, settings);
    expect(plan.cuts[0]!.start).toBeCloseTo(6.92);
    expect(plan.captions[0]!.words[0]!.text).toBe("We");
    const rapid = [0, 0.1, 0.2, 0.6, 1].map((start, i) => ({ word: String(i), start, end: start + 0.1 }));
    const pages = buildCaptions(rapid, [{ start: 0, end: 2 }], [], 4, true);
    expect(pages.map((p) => p.words.length)).toEqual([3, 1, 1]);
    expect(pages[0]!.end).toBeCloseTo(0.35);
    expect(pages[1]!.end).toBeLessThanOrEqual(pages[2]!.start);
  });

  it("preserves live action and respects captions off even on planner failure", async () => {
    const broken = { name: "agent", available: async () => ({ ok: false, detail: "" }), plan: async () => { throw new Error("unavailable"); } };
    const { plan } = await planClip(broken, { ...candidate, kind: "moment" }, transcript, evaluation, { ...settings, captions: "off" }, []);
    expect(plan.outputDuration).toBeCloseTo(8);
    expect(buildAss(plan)).not.toContain("Dialogue:");
    expect(masterSrt(plan)).toBe("");
  });

  it("fades only discontinuous sound, handles portrait HDR and composites captions last", async () => {
    const { plan } = await planClip(new TemplatePlanner(), candidate, transcript, evaluation, settings);
    plan.cuts = [{ start: 0, end: 2 }, { start: 2, end: 4, close: true }, { start: 8, end: 10, speed: 2 }];
    plan.broll = [{ at: 1, offset: 0, duration: 1, asset: "source" }];
    const graph = buildFilterGraph(plan, inputWindows(plan), "captions.ass", { hdr: true });
    expect(graph.match(/afade=/g)).toHaveLength(4);
    expect(graph).toContain("afade=t=out:st=0.970:d=0.030");
    expect(graph.indexOf("tonemap=hable")).toBeGreaterThan(0);
    expect(graph.indexOf("subtitles=")).toBeGreaterThan(graph.indexOf("overlay="));
    const audio = buildFilterGraph(plan, inputWindows(plan), undefined, { audioOnly: true });
    expect(audio).toContain("concat=n=3:v=0:a=1[ac]");
    expect(audio).not.toContain("[vout]");
    expect(parseProbe({ streams: [{ codec_type: "video", color_transfer: "arib-std-b67", width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }] }))
      .toMatchObject({ width: 1080, height: 1920, hdrTransfer: "arib-std-b67" });
  });
});
