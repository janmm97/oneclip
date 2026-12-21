// Integration: the whole analyze → plan → render path on a generated test
// video, with real FFmpeg/FFprobe, real SQLite and the real JevHookEvaluator.
// MOCKS (labelled): the transcriber returns a fixed synthetic transcript, and
// the One client returns hand-written Jev answers instead of calling TypeSafe.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as sources from "../../packages/core/src/media/source.ts";
import {
  claimNext,
  type ClipCandidate,
  clipFolder,
  config,
  createProject,
  enqueue,
  ensureDirs,
  JevHookEvaluator,
  FfmpegRenderer,
  type JevRequest,
  type JevResponse,
  openDb,
  type PipelineDeps,
  type PlanInput,
  queueRenders,
  runJob,
  schema,
  TemplatePlanner,
  uploadProject,
  type Transcript,
  type TranscriptionProvider,
  WEIGHTS,
} from "@oneclip/core";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

const SENTENCES = [
  "Welcome back everyone to the show today.",
  "Ninety percent of our bugs came from four lines of config.",
  "Nobody reviewed them because they were not code.",
  "Now we review config like code every single time.",
  "Our incident count dropped by two thirds in a year.",
  "Anyway let me check the time we have left.",
  "Okay so that was the first part of the talk.",
  "The second part is about hiring good engineers.",
];

function syntheticTranscript(): Transcript {
  const words: Transcript["words"] = [];
  let t = 0.5;
  for (const s of SENTENCES) {
    for (const w of s.split(" ")) {
      words.push({ word: w, start: t, end: t + 0.35 });
      t += 0.45;
    }
    t += 0.4;
  }
  return { engine: "mock", model: "fixture", language: "en", duration: t, words };
}

/** MOCK transcriber: no model, same words every time. */
const mockTranscriber: TranscriptionProvider = {
  name: "mock-transcriber",
  available: async () => ({ ok: true, detail: "test fixture" }),
  transcribe: async () => syntheticTranscript(),
};

/** MOCK One client: clips containing "config" score high, the rest low. */
function mockOne() {
  const calls: JevRequest[] = [];
  return {
    calls,
    async executeJevDecision(req: JevRequest): Promise<JevResponse> {
      calls.push(req);
      const strong = JSON.stringify(req.state).includes("config");
      const answers: JevResponse["answers"] = {};
      for (const [k, q] of Object.entries(req.questions)) {
        if (q.type === "score") answers[k] = { type: "score", score: (strong ? 0.9 : 0.3) * (q.criteria.length - 1) };
        else if (q.type === "noul") answers[k] = { type: "noul", noul: strong ? 0.9 : 0.7 };
        else answers[k] = { type: "choice", choice: strong ? "surprising" : "none", confidence: 0.7 };
      }
      return { model: "jev-mock", answers, usage: { input_tokens: 1000, output_tokens: 10 } };
    },
  };
}

describe.skipIf(!hasFfmpeg)("pipeline (integration, mocked transcriber and Jev)", () => {
  const dir = mkdtempSync(join(tmpdir(), "oneclip-it-"));
  const cfg = config({ ...process.env, ONECLIP_DATA_DIR: join(dir, "data"), ONECLIP_CLIPS_DIR: join(dir, "clips") });
  const video = join(dir, "talk.mp4");
  const one = mockOne();
  let deps: PipelineDeps;

  beforeAll(() => {
    ensureDirs(cfg);
    const r = spawnSync(
      "ffmpeg",
      ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=45", "-f", "lavfi", "-i", "sine=frequency=440:duration=45", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", video],
      { encoding: "utf8" },
    );
    if (r.status !== 0) throw new Error(r.stderr);
    deps = {
      db: openDb(cfg.dbPath),
      cfg,
      transcriber: async () => mockTranscriber,
      // Real evaluator, MOCK One client.
      evaluator: (cache) => new JevHookEvaluator(one, { model: "jev-mock", concurrency: 2, cache }),
      planner: async () => new TemplatePlanner(),
      renderers: { ffmpeg: new FfmpegRenderer(cfg.ffmpeg) },
    };
  });
  afterAll(() => {
    (deps?.db as unknown as { $client?: { close?: () => void } })?.$client?.close?.();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Windows can keep the SQLite file locked until the worker exits; the OS temp dir is cleaned later.
    }
  });

  it("rejects unauthorised or unsupported input", async () => {
    await expect(createProject(deps, { sourcePath: video, authorized: false })).rejects.toThrow(/authorised/);
    await expect(createProject(deps, { sourcePath: join(dir, "x.txt"), authorized: true })).rejects.toThrow(/Supported/);
    await expect(createProject(deps, { sourcePath: "//attacker/share/x.mp4", authorized: true })).rejects.toThrow(/network share/);
    await expect(createProject(deps, { sourcePath: "\\\\attacker\\share\\x.mp4", authorized: true })).rejects.toThrow(/network share|full path/);
  });

  let projectId = "";
  it("rejects incomplete, unauthorized and disguised uploads without leaving project files", async () => {
    const upload = (authorized: string, size: string) => uploadProject(deps, new Request("http://localhost/api/projects/upload", {
      method: "POST", body: "test", headers: { "content-length": size, "x-oneclip-name": "fake.mp4", "x-oneclip-authorized": authorized },
    }));
    const before = readdirSync(cfg.projectsDir);
    await expect(upload("false", "4")).rejects.toThrow(/permission/);
    await expect(upload("true", "3")).rejects.toThrow(/exceeds/);
    await expect(upload("true", "5")).rejects.toThrow(/interrupted/);
    await expect(upload("true", "4")).rejects.toThrow(/Cannot read/);
    expect(readdirSync(cfg.projectsDir)).toEqual(before);
  });

  it("streams a short upload and automatically queues one final reel per selected shape", async () => {
    const db = openDb(":memory:");
    const file = readFileSync(video);
    const { projectId: id } = await uploadProject({ db, cfg }, new Request("http://localhost/api/projects/upload", {
      method: "POST", body: new Uint8Array(file), headers: {
        "content-length": String(file.length), "x-oneclip-name": encodeURIComponent("../../Talk.mov"),
        "x-oneclip-authorized": "true", "x-oneclip-settings": encodeURIComponent(JSON.stringify({
          preset: "extended", autoExport: true, editStyle: "reel", ratios: ["9:16", "1:1"], renderer: "ffmpeg",
        })),
      },
    }));
    expect(await db.select().from(schema.projects).get()).toMatchObject({ title: "Talk.mov", sourcePath: join(cfg.projectsDir, id, "upload.mov") });
    await runJob({ ...deps, db }, (await claimNext(db))!);
    const jobs = await db.select().from(schema.jobs).all();
    expect(jobs[0]?.error).toBeNull();
    expect(jobs.filter((j) => j.kind === "render").map((j) => [j.ratio, j.quality, j.status]))
      .toEqual([["9:16", "final", "queued"], ["1:1", "final", "queued"]]);
  }, 120_000);

  it("analyzes: probe, audio, transcript, candidates, Jev ranking, plans", async () => {
    ({ projectId } = await createProject(deps, { sourcePath: video, authorized: true, settings: { preset: "quick", topN: 2, renderer: "ffmpeg" } }));
    const job = await claimNext(deps.db);
    expect(job?.kind).toBe("analyze");
    await runJob(deps, job as NonNullable<typeof job>);

    const j = await deps.db.select().from(schema.jobs).all();
    expect(j[0]?.error ?? null).toBeNull();
    const clips = await deps.db.select().from(schema.clips).all();
    expect(clips.length).toBeGreaterThan(0);
    expect(clips.length).toBeLessThanOrEqual(2);
    const best = clips.find((c) => c.rank === 1) as (typeof clips)[number];
    expect(JSON.stringify(best.candidate)).toContain("config");
    expect(best.planner).toMatch(/template/);
    expect(one.calls.length).toBeGreaterThan(0);
    expect(Object.keys(one.calls[0]?.questions ?? {})).toEqual(expect.arrayContaining(Object.keys(WEIGHTS)));
  }, 120_000);

  it("re-analysis reuses cached transcript and Jev answers", async () => {
    const before = one.calls.length;
    const { db } = deps;
    await db.update(schema.projects).set({ status: "queued" });
    await enqueue(db, { projectId, kind: "analyze" });
    const job = await claimNext(db);
    await runJob(deps, job as NonNullable<typeof job>);
    expect(one.calls.length).toBe(before);
  }, 120_000);

  it("renders a verified 540x960 preview without re-analysis", async () => {
    const before = one.calls.length;
    const [clip] = await deps.db.select().from(schema.clips).all();
    await queueRenders(deps.db, projectId, "preview", clip?.id);
    const job = await claimNext(deps.db);
    expect(job?.kind).toBe("render");
    await runJob(deps, job as NonNullable<typeof job>);
    const [r] = await deps.db.select().from(schema.renders).all();
    expect(r?.status).toBe("done");
    expect(existsSync(r?.path ?? "")).toBe(true);
    expect(r?.verify).toMatchObject({ width: 540, height: 960 });
    expect(one.calls.length).toBe(before);
    expect(r?.path.startsWith(join(dir, "data"))).toBe(true);
  }, 180_000);

  it("saves the 1080p render in the clips folder automatically", async () => {
    const clip = (await deps.db.select().from(schema.clips).all()).find((c) => c.rank === 1);
    await queueRenders(deps.db, projectId, "final", clip?.id);
    const job = await claimNext(deps.db);
    await runJob(deps, job as NonNullable<typeof job>);
    const r = (await deps.db.select().from(schema.renders).all()).find((x) => x.quality === "final");
    expect(r?.status).toBe("done");
    const project = await deps.db.select().from(schema.projects).where(eq(schema.projects.id, projectId)).get();
    const folder = clipFolder(cfg, project as NonNullable<typeof project>);
    expect(dirname(r?.path ?? "")).toBe(folder);
    expect(basename(r?.path ?? "")).toMatch(/^01(-[\p{L}\p{N}-]+)?\.mp4$/u);
    expect(readdirSync(folder)).toContain(basename(r?.path ?? ""));
    expect(readFileSync(join(cfg.projectsDir, projectId, "renders", r!.id + ".srt"), "utf8")).toContain(" --> ");
    // No agent in tests: the strict check still runs the FFmpeg and face checks and saves its report.
    expect(r?.qa).toMatchObject({ verdict: "checks-only", reviewer: "checks", passes: 1 });
    expect((r?.qa as { frames: number }).frames).toBeGreaterThan(0);
  }, 300_000);

  it("fixes what the reviewer flags and renders again before the clip reaches Exports", async () => {
    // MOCK reviewer: flags a caption over a face on the first look, finds nothing on the second.
    // (A test pattern has no faces, so its shots are already "fit"; the fit fix is covered in tests/unit/qa.test.ts.)
    const seen: number[] = [];
    deps.reviewer = async () => ({
      name: "mock reviewer",
      review: async (frames) => {
        seen.push(frames.length);
        return seen.length === 1
          ? { issues: [{ at: frames[1]?.at ?? 0, kind: "caption_over_face" as const, severity: "major" as const, detail: "Caption covers the speaker's mouth.", fix: "move_captions" as const, by: "mock reviewer" }], score: 4 }
          : { issues: [], score: 9 };
      },
    });
    try {
      const clip = (await deps.db.select().from(schema.clips).all()).find((c) => c.rank === 1);
      const before = (await deps.db.select().from(schema.renders).all()).length;
      await queueRenders(deps.db, projectId, "final", clip?.id);
      const job = await claimNext(deps.db);
      await runJob(deps, job as NonNullable<typeof job>);
      const all = await deps.db.select().from(schema.renders).all();
      const r = all[all.length - 1];
      expect(all.length).toBe(before + 1);
      expect(r?.status).toBe("done");
      expect(seen.length).toBe(2);
      // Only the technical checks on a test pattern may remain; the agent's problem is gone and the fix is listed.
      expect(r?.qa).toMatchObject({ reviewer: "mock reviewer", passes: 2, fixed: [expect.stringMatching(/^Captions at .* moved to the (top|bottom) \(caption over face\)$/)] });
      expect((r?.qa as { issues: { by: string }[] }).issues.filter((i) => i.by === "mock reviewer")).toEqual([]);
      expect(existsSync(r?.path ?? "")).toBe(true);
    } finally {
      deps.reviewer = undefined;
    }
  }, 600_000);

  it("applies a chat edit, logs each step and queues a new preview", async () => {
    const clip = (await deps.db.select().from(schema.clips).all()).find((c) => c.rank === 1) as typeof schema.clips.$inferSelect;
    const id = await enqueue(deps.db, { projectId, kind: "edit", clipId: clip.id, instruction: "karaoke captions; mute shot 1" });
    const job = await claimNext(deps.db);
    expect(job?.kind).toBe("edit");
    await runJob(deps, job as NonNullable<typeof job>);
    const done = await deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)).get();
    expect(done?.error ?? null).toBeNull();
    expect(done?.status).toBe("done");
    expect(done?.log).toEqual(expect.arrayContaining(["Captions: karaoke", "Shot 1: muted", "Rendering a new preview"]));
    const after = await deps.db.select().from(schema.clips).where(eq(schema.clips.id, clip.id)).get();
    expect(after?.plan).toMatchObject({ editing: { captionPreset: "karaoke" }, cuts: [{ muted: true }] });
    const next = await claimNext(deps.db);
    expect(next).toMatchObject({ kind: "render", clipId: clip.id });
    await runJob(deps, next as NonNullable<typeof next>);
    // A request no rule understands fails with examples, and leaves the plan alone.
    const bad = await enqueue(deps.db, { projectId, kind: "edit", clipId: clip.id, instruction: "make it go viral" });
    await runJob(deps, (await claimNext(deps.db)) as NonNullable<Awaited<ReturnType<typeof claimNext>>>);
    const failed = await deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, bad)).get();
    expect(failed?.error).toMatch(/No editing agent was found.*understands requests like:/s);
    expect((await deps.db.select().from(schema.clips).where(eq(schema.clips.id, clip.id)).get())?.plan).toEqual(after?.plan);
    // The user's agent is asked first; when it fails, the chat says so and the built-in rules still run.
    const broken = { name: "Codex", available: async () => ({ ok: true, detail: "" }), plan: async () => { throw new Error("model refused"); } };
    const withAgent = { ...deps, editPlanners: async () => [broken] };
    const viaAgent = await enqueue(deps.db, { projectId, kind: "edit", clipId: clip.id, instruction: "make it go viral" });
    await runJob(withAgent, (await claimNext(deps.db)) as NonNullable<Awaited<ReturnType<typeof claimNext>>>);
    const tried = await deps.db.select().from(schema.jobs).where(eq(schema.jobs.id, viaAgent)).get();
    expect(tried?.log).toEqual(expect.arrayContaining(["Asking Codex to edit", "Codex couldn't do it: model refused", "Trying the built-in editor"]));
    expect(tried?.error).toMatch(/^Codex couldn't make this change/);
  }, 300_000);

  it("uses the prompt to select a requested moment and passes it to the editor", async () => {
    const prompt = "Find the part about hiring engineers";
    const plans: PlanInput[] = [];
    const planner = new TemplatePlanner();
    const prompted: PipelineDeps = {
      ...deps,
      evaluator: (cache, settings) => new JevHookEvaluator({
        async executeJevDecision(req) {
          expect(req.state).toMatchObject({ clip_prompt: prompt });
          expect(req.questions.promptMatch?.type).toBe("score");
          const result = await one.executeJevDecision(req);
          const { clip_transcript } = req.state as { clip_transcript: string };
          result.answers.promptMatch = { type: "score", score: clip_transcript.includes("hiring") ? 4 : 0 };
          return result;
        },
      }, { model: "fixture", cache, concurrency: 1, clipPrompt: settings?.clipPrompt }),
      planner: async () => ({
        name: "test editor", available: () => planner.available(),
        async plan(input) { plans.push(input); return planner.plan(input); },
      }),
    };
    const { projectId: id } = await createProject(prompted, {
      sourcePath: video, authorized: true, settings: { clipPrompt: prompt, preset: "quick", maxCandidates: 3, topN: 2 },
    });
    await runJob(prompted, (await claimNext(deps.db))!);
    const [best] = await deps.db.select().from(schema.clips).where(eq(schema.clips.projectId, id)).all();
    expect(best?.evaluation).toMatchObject({ promptMatch: 1 });
    expect(plans[0]?.clipPrompt).toBe(prompt);
    expect(plans[0]?.candidate.transcript).toContain("hiring");
  }, 120_000);

  it("queues a link for download instead of rejecting it", async () => {
    const link = "https://youtu.be/icXUkIfZxyg?si=dd89rDAfK76Y8Znu";
    const { projectId: id } = await createProject(deps, { sourcePath: link, authorized: true });
    const [p] = await deps.db.select().from(schema.projects).where(eq(schema.projects.id, id)).all();
    expect(p?.sourceUrl).toBe(link);
    expect(p?.sourcePath).toBe("");
    // Leave the real download to the end-to-end run; drop the queued job.
    await deps.db.delete(schema.jobs).where(eq(schema.jobs.projectId, id));
  });

  it.each(["https://youtu.be/icXUkIfZxyg", "https://clips.twitch.tv/ExampleClip"])("takes %s through analysis to the HD export queue with a fixture download", async (link) => {
    const db = openDb(":memory:");
    const downloader = vi.spyOn(sources, "downloadSource").mockResolvedValue({
      path: video, title: "Test talk", url: link, uploader: "demo", site: "fixture", id: "test",
    });
    try {
      const d = { ...deps, db };
      await createProject(d, { sourcePath: link, authorized: true, settings: { editStyle: "reel", preset: "quick", topN: 1, autoExport: true } });
      await runJob(d, (await claimNext(db))!);
      expect(downloader.mock.calls[0]?.[1]).toBe(link);
      expect((await db.select().from(schema.projects).get())?.error).toBeNull();
      expect((await db.select().from(schema.clips).get())?.plan).toMatchObject({ editing: { captionPreset: "reel" } });
      expect(await claimNext(db)).toMatchObject({ kind: "render", quality: "final", ratio: "9:16" });
    } finally {
      downloader.mockRestore();
    }
  }, 120_000);

  it("turns a podcast MP3 into a cover-art video and analyzes it", async () => {
    const mp3 = join(dir, "episode.mp3");
    const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=45", "-c:a", "libmp3lame", mp3], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    const { projectId: id } = await createProject(deps, { sourcePath: mp3, authorized: true, settings: { preset: "quick", topN: 1, renderer: "ffmpeg" } });
    const job = await claimNext(deps.db);
    await runJob(deps, job as NonNullable<typeof job>);
    const [p] = await deps.db.select().from(schema.projects).where(eq(schema.projects.id, id)).all();
    expect(p?.error ?? null).toBeNull();
    expect(p?.status).toBe("ready");
    expect(p?.sourcePath).toMatch(/source-video\.mp4$/);
    expect(p?.sourceInfo).toMatchObject({ width: 1080, height: 1080, hasAudio: true });
  }, 180_000);

  it("finds visual moments in a silent video, without transcribing", async () => {
    const mute = join(dir, "broll.mp4");
    const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=40", "-c:v", "libx264", "-preset", "ultrafast", mute], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    let transcribed = false;
    const d: PipelineDeps = { ...deps, transcriber: async () => ({ ...mockTranscriber, transcribe: async () => ((transcribed = true), syntheticTranscript()) }) };
    const { projectId: id } = await createProject(d, { sourcePath: mute, authorized: true, settings: { preset: "quick", topN: 1, renderer: "ffmpeg" } });
    await runJob(d, (await claimNext(d.db)) as NonNullable<Awaited<ReturnType<typeof claimNext>>>);
    const [p] = await d.db.select().from(schema.projects).where(eq(schema.projects.id, id)).all();
    expect(p?.error ?? null).toBeNull();
    expect(p?.status).toBe("ready");
    expect(p?.sourceInfo).toMatchObject({ hasAudio: true });
    expect(transcribed).toBe(false);
    const [c] = await d.db.select().from(schema.clips).where(eq(schema.clips.projectId, id)).all();
    expect(c?.candidate).toMatchObject({ kind: "moment", media: { kind: "visual" } });
    expect(c?.plan).toMatchObject({ editing: { removeSilences: false } });
    expect(one.calls.at(-1)?.state).toMatchObject({ source_kind: "visual", picked_by: "sound and picture" });
    // A moment with no words renders like any clip (no captions, nothing trimmed).
    await queueRenders(d.db, id, "preview", c?.id);
    await runJob(d, (await claimNext(d.db)) as NonNullable<Awaited<ReturnType<typeof claimNext>>>);
    const [out] = await d.db.select().from(schema.renders).where(eq(schema.renders.clipId, c?.id as string)).all();
    expect(out?.error ?? null).toBeNull();
    expect(out?.status).toBe("done");
    expect(out?.verify).toMatchObject({ width: 540, height: 960 });
  }, 240_000);

  it("finds sound moments in music with no lyrics", async () => {
    const song = join(dir, "song.mp4");
    // Quiet for 15 s, then loud: the jump is the hook.
    const r = spawnSync(
      "ffmpeg",
      ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=640x360:r=30:d=45", "-f", "lavfi", "-i", "sine=frequency=220:duration=45,volume='if(lt(t,15),0.05,1)':eval=frame", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", song],
      { encoding: "utf8" },
    );
    if (r.status !== 0) throw new Error(r.stderr);
    const instrumental: TranscriptionProvider = { ...mockTranscriber, transcribe: async () => ({ ...syntheticTranscript(), words: [] }) };
    const d: PipelineDeps = { ...deps, transcriber: async () => instrumental };
    const { projectId: id } = await createProject(d, { sourcePath: song, authorized: true, settings: { preset: "quick", topN: 3, renderer: "ffmpeg" } });
    await runJob(d, (await claimNext(d.db)) as NonNullable<Awaited<ReturnType<typeof claimNext>>>);
    const [p] = await d.db.select().from(schema.projects).where(eq(schema.projects.id, id)).all();
    expect(p?.error ?? null).toBeNull();
    const clips = (await d.db.select().from(schema.clips).where(eq(schema.clips.projectId, id)).all()).map((c) => c.candidate as ClipCandidate);
    expect(clips.length).toBeGreaterThan(0);
    expect(clips.every((c) => c.kind === "moment" && c.media?.kind === "music")).toBe(true);
    expect(clips.some((c) => Math.abs(c.start - 15) <= 1)).toBe(true);
  }, 180_000);
});
