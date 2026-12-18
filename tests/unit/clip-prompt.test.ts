import { describe, expect, it, vi } from "vitest";
import {
  agentPayload, CLIP_PROMPT_LIMIT, findMoments, jevRequest, ProjectSettingsSchema, selectTop, WEIGHTS,
  type ClipCandidate, type HookEvaluation, type ModelClient,
} from "@oneclip/core";
import { promptTimes } from "../../packages/core/src/discovery/prompt.ts";
import { modelEvaluator } from "../../packages/core/src/pipeline/model-tasks.ts";

const clip: ClipCandidate = {
  id: "c", videoId: "v", start: 0, end: 15, duration: 15, openingText: "", transcript: "First round",
  precedingContext: "", followingContext: "",
};

describe("clip prompt", () => {
  it("keeps automatic scoring for empty prompts and validates stored input", () => {
    expect(ProjectSettingsSchema.parse({ clipPrompt: "  " }).clipPrompt).toBeUndefined();
    expect(ProjectSettingsSchema.parse({ clipPrompt: "  win  " }).clipPrompt).toBe("win");
    expect(ProjectSettingsSchema.safeParse({ clipPrompt: "z".repeat(CLIP_PROMPT_LIMIT + 1) }).success).toBe(false);
    expect(jevRequest(clip, "demo").questions).not.toHaveProperty("promptMatch");
    expect(agentPayload({ candidate: clip, words: [], style: {}, clipPrompt: "win" })).toHaveProperty("clipPrompt", "win");
  });

  it("finds timestamps, spoken terms and scene evidence beyond the usual samples", () => {
    const times = promptTimes("Final round guitar at 1:23", [{ word: "Round!", start: 42, end: 43 }],
      [{ start: 139, end: 142, at: 140, frame: "x", description: "Guitar solo" }], 180);
    expect(times).toEqual([83, 42.5, 140]);
    const quiet = { loudness: Array(180).fill(-40), motion: Array(180).fill(0) };
    const picks = findMoments("v", quiet, [], "quick", "speech", 3, 180, undefined, times);
    for (const t of times) expect(picks.some((c) => c.start <= t && c.end > t)).toBe(true);
    expect(findMoments("v", quiet, [], "standard", "speech", 3, 12.4, undefined, [0])[0]).toMatchObject({ start: 0, end: 12.4 });
  });

  it("prioritizes relevant clips and leaves slots empty for poor matches", () => {
    const item = (start: number, score: number, match: number) => ({
      candidate: { ...clip, start, end: start + 15, transcript: String(start) },
      evaluation: { final: score, promptMatch: match, contextIntegrity: 1 } as HookEvaluation,
    });
    const ranked = selectTop([item(0, 1, 0.1), item(20, 0.9, 0.5), item(40, 0.55, 1)], 3);
    expect(ranked.map((r) => r.candidate.start)).toEqual([40, 20]);
  });

  it("requests prompt scores from local models and caches different prompts separately", async () => {
    const scores = Object.fromEntries(Object.keys(WEIGHTS).map((k) => [k, 3]));
    const complete = vi.fn().mockResolvedValue(JSON.stringify({ scores: { ...scores, promptMatch: 3 }, contextIntegrity: 1, hookType: "curiosity" }));
    const client = { complete, name: "demo", choice: "ollama:demo" } as unknown as ModelClient;
    const cache = { get: vi.fn(), set: vi.fn() };
    for (const text of ["last round", "first round"]) {
      const [result] = await modelEvaluator(client, cache, text).evaluate([clip]);
      expect(result?.promptMatch).toBe(0.75);
      expect(JSON.parse(complete.mock.lastCall![1]).state).toMatchObject({ clip_prompt: text, source_start_seconds: 0 });
    }
    expect(cache.get.mock.calls[0]![0]).not.toBe(cache.get.mock.calls[1]![0]);
  });
});
