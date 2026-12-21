/** Generate an editable project without downloading media, transcribing, or contacting a scorer. */
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  compilePlan, config, ensureDirs, openDb, probe, ProjectSettingsSchema, runProcess, schema, TemplatePlanner,
  type ClipCandidate, type Config, type Db, type HookEvaluation,
} from "@oneclip/core";

const lines = [
  "How deep does this spiral go?",
  "Zoom in on the edge.",
  "Watch the tiny curls appear.",
  "Each one holds another spiral.",
  "The closer you look,",
  "the more you find.",
];
const seconds = 3;
const duration = lines.length * seconds;

export async function createDemo(cfg: Config, database?: Db) {
  ensureDirs(cfg);
  const id = randomUUID();
  const dir = join(cfg.projectsDir, id);
  const sourcePath = join(dir, "mandelbrot.mp4");
  await mkdir(dir);
  try {
    await mkdir(join(dir, "frames"));
    const result = await runProcess(cfg.ffmpeg, [
      "-v", "error", "-f", "lavfi", "-i",
      `mandelbrot=size=640x480:rate=24:start_scale=0.22:end_scale=0.001:end_pts=${duration * 24}:maxiter=256,format=yuv420p,hue=H=t/3`,
      "-f", "lavfi", "-i", "aevalsrc=0.06*sin(2*PI*220*t)+0.04*sin(2*PI*330*t):s=48000",
      "-t", String(duration), "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac",
      "-af", `tremolo=f=2:d=0.8,afade=in:d=1,afade=out:st=${duration - 1}:d=1`, sourcePath,
      "-frames:v", String(lines.length), "-vf", "fps=1/" + seconds + ",scale=320:-2", join(dir, "frames", "%04d.jpg"),
    ], { timeoutMs: 120_000 });
    if (result.code !== 0) throw new Error("Demo needs FFmpeg with mandelbrot and libx264. " + result.stderr.slice(-500));
    const sourceInfo = await probe(cfg.ffprobe, sourcePath);
    const scenes = lines.map((description, i) => ({
      start: i * seconds, end: (i + 1) * seconds, description, frame: "frames/" + String(i + 1).padStart(4, "0") + ".jpg",
    }));
    const words = scenes.flatMap(({ start, description }) => description.split(" ").map((word, i, parts) => ({
      word, start: start + i * seconds / parts.length, end: start + (i + 1) * seconds / parts.length,
    })));
    await writeFile(join(dir, "transcript.json"), JSON.stringify({ language: "en", words }));
    await writeFile(join(dir, "scenes.json"), JSON.stringify({ scenes }));

    const candidate: ClipCandidate = {
      id: "demo", videoId: id, start: 0, end: duration, duration, openingText: lines[0]!,
      transcript: lines.join(" "), precedingContext: "", followingContext: "",
    };
    const evaluation: HookEvaluation = {
      candidateId: candidate.id, model: "demo", inputTokens: 0, hookType: "curiosity", hookTypeConfidence: 1,
      scores: { hookStrength: 0.9, standaloneClarity: 0.8, narrativePayoff: 0.8, novelty: 0.7, emotionalEngagement: 0.6, editingSuitability: 0.9 },
      contextIntegrity: 1, weighted: 0.8, final: 0.8, penalties: [],
    };
    const planner = new TemplatePlanner();
    const draft = await planner.plan({ candidate, words, evaluation, style: {} });
    draft.segments = scenes.map(({ start, end }) => ({ start, end }));
    const plan = compilePlan(candidate, words, draft, planner.name);
    const settings = ProjectSettingsSchema.parse({ planner: "template", renderer: "ffmpeg", vision: "off", ratios: ["9:16", "1:1", "16:9"] });
    const db = database ?? openDb(cfg.dbPath);
    await db.transaction(async (tx) => {
      await tx.insert(schema.projects).values({ id, title: "Into the Mandelbrot set · Demo", sourcePath, sourceInfo, status: "ready", settings });
      await tx.insert(schema.clips).values({ id: id + ":demo", projectId: id, rank: 1, candidate, evaluation, plan, planner: planner.name });
    });
    return id;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("Generating a short fractal video and sample captions…");
  const id = await createDemo(config());
  console.log("Run pnpm dev, then open http://127.0.0.1:3000/projects/" + id);
}
