import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { clipFolder, safeName, type Config } from "../config.ts";
import type { Db } from "../db/index.ts";
import { clips, jobs, jevCache, projects, projectScores, projectSources, renders, transcripts } from "../db/schema.ts";
import { DURATION_PRESETS, findCandidates, type ClipCandidate } from "../discovery/segment.ts";
import { promptTimes } from "../discovery/prompt.ts";
import type { ContentType } from "../discovery/content-types.ts";
import { buildProfile, clock, CONTENT_TYPES, contentAdjust, describeProfile, outsideMain, readSourceMeta, withContent } from "../discovery/profile.ts";
import { analyzeSignals, attachMedia, classifyMedia, findMoments, mixCandidates } from "../discovery/signals.ts";
import type { HookEvaluator, JevCache } from "../jev/evaluator.ts";
import { LiveHookReader } from "../jev/live.ts";
import { selectTop, type HookEvaluation } from "../jev/rank.ts";
import { ALLOWED_EXTENSIONS, extractAudio, probe, thumbnail, verifyRender, type MediaInfo } from "../media/ffmpeg.ts";
import { downloadSource, ensureAudio, ensureVideo, isRemoteSource } from "../media/source.ts";
import type { JevResponse } from "../one/client.ts";
import { compilePlan } from "../plan/compile.ts";
import { reelSpeech } from "../plan/reel.ts";
import { fitBroll } from "../plan/schema.ts";
import { punchIn, styleDraft, styleFor } from "../plan/edit-style.ts";
import { planForRatio } from "../plan/frame.ts";
import { TemplatePlanner, type EditingPlanner } from "../plan/planners.ts";
import { applyInstruction, describeChanges, EDIT_EXAMPLES, planToDraft, revisedCaptions } from "../plan/revise.ts";
import { EditPlanSchema, RATIOS, ratioSlug, type EditPlan, type PlanDraft, type Ratio } from "../plan/schema.ts";
import { redact } from "../proc.ts";
import { fixPlan, reviewRender, type QaReport, type RenderReviewer } from "../render/qa.ts";
import type { RenderJob, VideoRenderer } from "../render/types.ts";
import { masterSrt } from "../render/subtitles.ts";
import { fetchEnglishSubtitles } from "../transcription/subtitles.ts";
import type { Transcript, TranscriptionProvider, Word } from "../transcription/types.ts";
import type { YouTubeMeta } from "../youtube.ts";
import { twitchSource } from "../twitch.ts";
import { faceSafeCaptions } from "../vision/faces.ts";
import { smartReframe } from "../vision/reframe.ts";
import { buildScenes, withScenes, type Scene, type SceneDescriber } from "../vision/scenes.ts";
import { enqueue, logStep, progressUpdate, updateJob, type Job } from "./jobs.ts";
import { ProjectSettingsSchema, STAGE_LABELS, TWITCH_CAPTURE_MINUTES, type ProjectSettings, type Stage } from "./settings.ts";

export interface PipelineDeps {
  db: Db;
  cfg: Config;
  transcriber(settings: ProjectSettings): Promise<TranscriptionProvider>;
  evaluator(cache: JevCache, settings?: ProjectSettings): HookEvaluator;
  planner(settings: ProjectSettings): Promise<EditingPlanner>;
  /** Agents to try, in order, for a chat edit. Defaults to `planner` alone. */
  editPlanners?(settings: ProjectSettings): Promise<EditingPlanner[]>;
  /** Who describes each shot (the user's Claude Code); none: frames and contact sheets only. */
  describer?(settings: ProjectSettings): Promise<SceneDescriber | undefined>;
  renderers: Partial<Record<ProjectSettings["renderer"], VideoRenderer>>;
  /** Who looks at the frames of a finished clip in the quality check (the user's Claude Code); none: FFmpeg and face checks only. */
  reviewer?(settings: ProjectSettings): Promise<RenderReviewer | undefined>;
}

/** Review → fix → render again passes before a final clip is shown, at most. */
export const QA_PASSES = 3;

/** Jev answers cached in SQLite, keyed by a hash of the exact request. */
export function dbJevCache(db: Db, projectId?: string): JevCache {
  return {
    get: async (k) => {
      if (projectId) await db.insert(projectScores).values({ projectId, key: k }).onConflictDoNothing();
      return (await db.select().from(jevCache).where(eq(jevCache.key, k)).get())?.data as JevResponse | undefined;
    },
    set: async (k, v) => {
      await db.insert(jevCache).values({ key: k, data: v }).onConflictDoNothing();
    },
  };
}

export function projectDir(cfg: Config, id: string) {
  return join(cfg.projectsDir, id);
}

// ---------- create ----------

export interface NewProject {
  /** A file on this computer, or a link (YouTube, any video site, a podcast episode). */
  sourcePath: string;
  authorized: boolean;
  youtube?: YouTubeMeta;
  title?: string;
  settings?: Partial<ProjectSettings>;
}

export async function createProject(deps: Pick<PipelineDeps, "db" | "cfg">, input: NewProject): Promise<{ projectId: string; jobId: string }> {
  if (!input.authorized) throw new Error("Confirm you own this video or are authorised to use it.");
  const raw = input.sourcePath.trim().replace(/^"(.*)"$/, "$1");
  const twitch = twitchSource(raw);
  if (twitch?.kind === "invalid") throw new Error("Paste a Twitch channel, video or clip link.");
  const p = twitch?.url ?? raw;
  const settings = ProjectSettingsSchema.parse(input.settings ?? {});
  const id = randomUUID();
  if (isRemoteSource(p)) {
    await deps.db.insert(projects).values({
      id,
      title: (input.title || input.youtube?.title || new URL(p).hostname).slice(0, 200),
      youtubeUrl: input.youtube?.url ?? null,
      youtubeMeta: input.youtube ?? null,
      sourcePath: "",
      sourceUrl: p,
      settings,
      status: "queued",
    });
    return { projectId: id, jobId: await enqueue(deps.db, { projectId: id, kind: "analyze" }) };
  }
  if (!isAbsolute(p)) throw new Error("Paste a video or podcast link, or the full path to a file on this computer.");
  // Network shares (\\host\share, //host/share) would make the machine authenticate to that host: local files only.
  if (/^[\\/]{2}/.test(p)) throw new Error("Use a file on this computer, not a network share.");
  if (!ALLOWED_EXTENSIONS.includes(extname(p).toLowerCase() as (typeof ALLOWED_EXTENSIONS)[number]))
    throw new Error(`Supported files: ${ALLOWED_EXTENSIONS.join(", ")}`);
  if (!existsSync(p) || !statSync(p).isFile()) throw new Error("That file doesn't exist.");
  await deps.db.insert(projects).values({
    id,
    title: (input.title || input.youtube?.title || basename(p)).slice(0, 200),
    youtubeUrl: input.youtube?.url ?? null,
    youtubeMeta: input.youtube ?? null,
    sourcePath: p,
    settings,
    status: "queued",
  });
  const jobId = await enqueue(deps.db, { projectId: id, kind: "analyze" });
  return { projectId: id, jobId };
}

// ---------- analyze ----------

/** size + mtime + first 4 MB: cheap and stable enough to reuse a transcript for the same file. */
export function fileFingerprint(path: string): string {
  const st = statSync(path);
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(Math.min(4 * 1024 * 1024, st.size));
    readSync(fd, buf, 0, buf.length, 0);
    return createHash("sha256").update(`${st.size}:${st.mtimeMs}:`).update(buf).digest("hex");
  } finally {
    closeSync(fd);
  }
}

export async function runAnalyze(deps: PipelineDeps, job: Job): Promise<void> {
  const { db, cfg } = deps;
  const project = await db.select().from(projects).where(eq(projects.id, job.projectId)).get();
  if (!project) throw new Error("Project not found");
  const settings = ProjectSettingsSchema.parse(project.settings);
  const dir = projectDir(cfg, project.id);
  mkdirSync(dir, { recursive: true });
  const stage = async (s: Stage, progress: number, message?: string) => {
    await updateJob(db, job.id, { stage: s, progress, message: message ?? STAGE_LABELS[s] });
  };
  await db.update(projects).set({ status: "running", error: null, updatedAt: Date.now() }).where(eq(projects.id, project.id));

  let source = project.sourcePath;
  let cover: string | undefined;
  let title = project.title;
  const twitch = project.sourceUrl ? twitchSource(project.sourceUrl) : undefined;
  if (!source && project.sourceUrl) {
    const live = twitch?.kind === "live";
    const minutes = settings.twitchMinutes ?? TWITCH_CAPTURE_MINUTES[0];
    await stage("download", 0, live ? "Connecting to Twitch" : undefined);
    const d = await downloadSource(cfg, project.sourceUrl, dir, (f) => progressUpdate(db, job.id, {
      progress: f * 0.02,
      message: live ? "Recording Twitch · " + clock(f * minutes * 60) + " / " + minutes + ":00" : "Downloading: " + Math.round(f * 100) + "%",
    }), minutes);
    source = d.path;
    cover = d.cover;
    // Replace the placeholder (the link's host name) with the real title.
    title = project.title === new URL(project.sourceUrl).hostname ? d.title.slice(0, 200) : project.title;
    await db.update(projects).set({ sourcePath: source, title }).where(eq(projects.id, project.id));
  }
  await stage("prepare", 0.02);
  const video = await ensureVideo(cfg, source, dir, cover);
  if (video !== source) await db.update(projects).set({ sourcePath: (source = video) }).where(eq(projects.id, project.id));

  await stage("probe", 0.02);
  let info = await probe(cfg.ffprobe, source);
  // Silent videos get a silent track; there are no words to find, only moments.
  const silent = !info.hasAudio;
  if (silent) {
    await db.update(projects).set({ sourcePath: (source = await ensureAudio(cfg, source, dir, false)) }).where(eq(projects.id, project.id));
    info = await probe(cfg.ffprobe, source);
  }
  await db.update(projects).set({ sourceInfo: info }).where(eq(projects.id, project.id));

  // Sound and picture are measured while Whisper runs, so the live reader can use them.
  const signalsP = analyzeSignals(cfg.ffmpeg, source);
  signalsP.catch(() => undefined);
  const meta = readSourceMeta(dir, project.sourceUrl ? title : basename(title, extname(title)));
  const profileOf = async (words: Word[]) => {
    const signals = await signalsP;
    const heard = classifyMedia(signals, words);
    const profile = buildProfile(meta, signals, words, heard, settings.content);
    // Whisper "hears" words in instrumentals; a source known to be a song is music.
    const kind = profile.type === "music_video" || profile.type === "song" ? "music" : heard;
    return { signals, profile, kind };
  };
  // What's on screen, shot by shot, also while Whisper runs. The context comes
  // from the page only (not the words), so live and final Jev requests match.
  let scenesDone = "";
  const scenesP = signalsP
    .then(async (s) =>
      buildScenes({
        ffmpeg: cfg.ffmpeg,
        source,
        dir,
        motion: s.motion,
        duration: info.duration,
        context: `Source: "${meta.title.slice(0, 120)}"${meta.site ? ` on ${meta.site}` : ""}${meta.categories.length ? ` (${meta.categories.slice(0, 3).join(", ")})` : ""}.`,
        describer: await deps.describer?.(settings).catch(() => undefined),
        onProgress: (d, t) => (scenesDone = ` · scenes ${d}/${t}`),
      }),
    )
    .then((f) => f.scenes, () => [] as Scene[]);
  const videoId = project.youtubeMeta ? (project.youtubeMeta as YouTubeMeta).videoId : project.id;
  const max = settings.maxCandidates;
  const evaluator = deps.evaluator(dbJevCache(db, project.id), settings);

  const provider = await deps.transcriber(settings);
  const fingerprint = fileFingerprint(source);
  await db.insert(projectSources).values({ projectId: project.id, fingerprint }).onConflictDoNothing();
  const key = `${fingerprint}:${provider.name}:${settings.model}:${settings.language ?? "auto"}`;
  const wav = join(dir, "audio.wav");
  let reader: LiveHookReader | undefined;
  let transcript = (await db.select().from(transcripts).where(eq(transcripts.cacheKey, key)).get())?.data as Transcript | undefined;
  if (silent) {
    transcript = { engine: "none", model: "silent", language: settings.language ?? "", duration: info.duration, words: [] };
  } else if (transcript) {
    await stage("transcribe", 0.5, "Using cached transcript");
  } else {
    await stage("audio", 0.05);
    await extractAudio(cfg.ffmpeg, source, wav);
    await stage("transcribe", 0.08, `Transcribing with ${provider.name} (${settings.model})`);
    let last = 0;
    let lastHook = "";
    // Jev reads the words as they arrive and scores each settled part of the source.
    const hooksLog = join(dir, "hooks.live.jsonl");
    writeFileSync(hooksLog, "", "utf8");
    // Prompted projects select across the entire transcript before spending the scoring budget.
    if (!settings.clipPrompt) reader = new LiveHookReader({
      videoId,
      preset: settings.preset,
      duration: info.duration,
      evaluator,
      budget: async (w) => {
        const { profile } = await profileOf(w);
        return max - Math.round(max * CONTENT_TYPES[profile.type].share);
      },
      prepare: async (cs, w) => {
        const { signals, profile, kind } = await profileOf(w);
        if (kind !== "speech") return [];
        const scenes = await scenesP;
        return cs.filter((c) => !outsideMain(profile, c)).map((c) => withScenes(withContent(attachMedia(c, signals, kind), profile), scenes));
      },
      onHook: (c, e) => {
        appendFileSync(hooksLog, `${JSON.stringify({ start: c.start, end: c.end, score: e.final, hookType: e.hookType, opening: c.openingText })}\n`, "utf8");
        lastHook = ` · ${evaluator.name}: ${e.final.toFixed(2)} hook at ${clock(c.start)} "${c.openingText.slice(0, 50)}${c.openingText.length > 50 ? "…" : ""}"`;
      },
    });
    transcript = await provider.transcribe(wav, {
      model: settings.model,
      language: settings.language,
      onWords: (w) => reader?.push(w),
      onProgress: (f) => {
        if (f - last >= 0.02 || f === 1) {
          last = f;
          progressUpdate(db, job.id, { progress: 0.08 + f * 0.42, message: `Transcribing with ${provider.name}: ${Math.round(f * 100)}%${scenesDone}${lastHook}` });
        }
      },
    });
    await db.insert(transcripts).values({ cacheKey: key, engine: transcript.engine, model: transcript.model, data: transcript }).onConflictDoNothing();
  }
  const captions = await captionTrack(deps, settings, transcript, {
    url: twitch?.kind === "live" ? undefined : project.sourceUrl,
    dir,
    provider,
    key,
    wav: async () => {
      if (!existsSync(wav)) await extractAudio(cfg.ffmpeg, source, wav);
      return wav;
    },
    onStage: (m) => stage("transcribe", 0.5, m),
  });
  await db.update(projects).set({ transcriber: `${transcript.engine} ${transcript.model} · ${captions.source}` }).where(eq(projects.id, project.id));
  // For editing agents and `pnpm run edit`: every spoken word and caption word with its time.
  writeFileSync(join(dir, "transcript.json"), JSON.stringify({ language: transcript.language, words: transcript.words, captions: captions.words }), "utf8");

  await stage("signals", 0.5);
  const { signals, profile, kind } = await profileOf(transcript.words);
  const content = { type: profile.type, label: CONTENT_TYPES[profile.type].label, summary: describeProfile(profile), confidence: profile.confidence, reasons: profile.reasons };
  await db.update(projects).set({ sourceInfo: { ...info, content } }).where(eq(projects.id, project.id));

  await stage("scenes", 0.51, `Looking at the scenes${scenesDone}`);
  const timer = setInterval(() => void progressUpdate(db, job.id, { progress: 0.51, message: `Looking at the scenes${scenesDone}` }), 2000);
  const scenes = await scenesP.finally(() => clearInterval(timer));

  await stage("candidates", 0.52, `Finding the best parts of a ${content.label.toLowerCase()} (${content.summary})`);
  // Sentences only when there is real speech; moments always, from sound and picture.
  // In a song, only passages inside the song itself (not a skit before or after it).
  // After a live read, the same sentences Jev already scored (cache hits below).
  const spoken = transcript.words.length < 20 ? [] : reader ? await reader.finish(transcript.words) : findCandidates(videoId, transcript.words, settings.preset, { maxCandidates: max });
  const sentences = spoken.filter((c) => !outsideMain(profile, c));
  const shortClip = info.duration > 0 && info.duration < DURATION_PRESETS[settings.preset].min;
  const times = shortClip ? [0] : settings.clipPrompt ? promptTimes(settings.clipPrompt, transcript.words, scenes, info.duration) : [];
  const focused = times.length
    ? findMoments(videoId, signals, transcript.words, settings.preset, kind, Math.floor(max / 2), info.duration, undefined, times)
    : [];
  const moments = findMoments(videoId, signals, transcript.words, settings.preset, kind, max, info.duration, profile);
  const ids = new Set(focused.map((c) => c.id));
  const general = mixCandidates(sentences, moments.filter((c) => !ids.has(c.id)), kind, max - focused.length, CONTENT_TYPES[profile.type].share);
  const candidates = [...focused, ...general].map((c) => withScenes(withContent(attachMedia(c, signals, kind), profile), scenes));
  if (!candidates.length) throw new Error("No moments of the chosen length were found. Try a shorter duration preset.");

  await stage("jev", 0.55, `Ranking ${candidates.length} candidates with ${evaluator.name}${reader?.hooks.length ? ` (${reader.hooks.length} already read live)` : ""}`);
  const evaluations = await evaluator.evaluate(candidates, (done, total) => {
    progressUpdate(db, job.id, { progress: 0.55 + (done / total) * 0.3, message: `Ranking hooks with ${evaluator.name}: ${done}/${total}` });
  });
  const byId = new Map(evaluations.map((e) => [e.candidateId, e]));
  const ranked = selectTop(
    candidates
      .map((c) => ({ candidate: c, evaluation: byId.get(c.id) as HookEvaluation }))
      .filter((x) => x.evaluation)
      .map((x) => {
        const adj = contentAdjust(profile, x.candidate, x.evaluation.final);
        return { ...x, evaluation: { ...x.evaluation, final: adj.final, penalties: [...x.evaluation.penalties, ...adj.penalties] } };
      }),
    settings.topN,
  );

  await stage("plan", 0.86);
  const planner = await deps.planner(settings);
  await db.delete(clips).where(eq(clips.projectId, project.id));
  for (const [i, r] of ranked.entries()) {
    await updateJob(db, job.id, { progress: 0.86 + (i / ranked.length) * 0.13, message: `Planning clip ${i + 1}/${ranked.length} with ${planner.name}` });
    const { plan, planError } = await planClip(planner, r.candidate, transcript, r.evaluation, settings, captions.words, profile.type, info.duration);
    await db.insert(clips).values({
      id: `${project.id}:${r.candidate.id}`,
      projectId: project.id,
      rank: r.rank,
      candidate: r.candidate,
      evaluation: r.evaluation,
      plan,
      planner: plan.planner,
      planError,
    });
  }
  // Commit the handoff together. A worker restart must never enqueue half a batch twice.
  await db.transaction(async (tx) => {
    if (settings.autoExport && ranked.length) {
      const batch = ranked.flatMap(({ candidate }) => settings.ratios.map((ratio) => ({
        id: randomUUID(), projectId: project.id, clipId: project.id + ":" + candidate.id,
        kind: "render", quality: "final", ratio, status: "queued", message: "Waiting to export",
      })));
      await tx.insert(jobs).values(batch);
    }
    await tx.update(projects).set({ status: "ready", updatedAt: Date.now() }).where(eq(projects.id, project.id));
    await tx.update(jobs).set({ status: "done", progress: 1, stage: "plan", message: ranked.length + " clips ready", updatedAt: Date.now() }).where(eq(jobs.id, job.id));
  });
}

const LANGUAGES: Record<string, string> = { ko: "Korean", ja: "Japanese", zh: "Chinese", es: "Spanish", fr: "French", de: "German", pt: "Portuguese", hi: "Hindi", tl: "Tagalog", id: "Indonesian", th: "Thai", vi: "Vietnamese", ru: "Russian", ar: "Arabic", it: "Italian" };
const languageName = (code: string) => LANGUAGES[code] ?? (code ? code.toUpperCase() : "the spoken language");

/**
 * The words the captions show. English mode keeps English speech as it is;
 * other languages get the link's English subtitles (the uploader's, then the
 * site's translation) or, failing that, Whisper's own English translation.
 */
export async function captionTrack(
  deps: Pick<PipelineDeps, "db" | "cfg">,
  settings: ProjectSettings,
  transcript: Transcript,
  o: { url?: string | null; dir: string; provider: TranscriptionProvider; key: string; wav: () => Promise<string>; onStage?: (message: string) => Promise<unknown> },
): Promise<{ words: Word[]; source: string }> {
  // The ONNX fallback decodes in English unless told a language, so its "en" says nothing: ask the site instead.
  const heard = transcript.engine === "whisper-onnx" && !settings.language ? "" : transcript.language;
  const lang = (heard || siteLanguage(o.dir)).toLowerCase();
  const spoken = { words: transcript.words, source: `captions in ${languageName(lang)}` };
  if (settings.captions === "off") return { words: [], source: "no captions" };
  if (settings.captions === "original" || !transcript.words.length || lang.startsWith("en")) return spoken;
  if (o.url) {
    await o.onStage?.("Looking for English subtitles");
    const subs = await fetchEnglishSubtitles(deps.cfg, o.url, o.dir);
    if (subs) return { words: subs, source: "English captions from the site's subtitles" };
  }
  if (!lang) return spoken;
  const key = `${o.key}:translate`;
  let english = (await deps.db.select().from(transcripts).where(eq(transcripts.cacheKey, key)).get())?.data as Transcript | undefined;
  if (!english) {
    await o.onStage?.(`Translating ${languageName(lang)} captions to English`);
    try {
      english = await o.provider.transcribe(await o.wav(), { model: settings.model, language: settings.language ?? lang, task: "translate" });
    } catch (e) {
      return { ...spoken, source: `${spoken.source} (English translation failed: ${redact((e as Error).message).slice(0, 120)})` };
    }
    await deps.db.insert(transcripts).values({ cacheKey: key, engine: english.engine, model: english.model, data: english }).onConflictDoNothing();
  }
  return english.words.length ? { words: english.words, source: `English captions translated from ${languageName(lang)} by Whisper` } : spoken;
}

/** The language a link's page declares (yt-dlp's info file), or "" when it says none. */
function siteLanguage(dir: string): string {
  try {
    const lang = (JSON.parse(readFileSync(join(dir, "source.info.json"), "utf8")) as { language?: unknown }).language;
    return typeof lang === "string" && /^[a-z]{2,3}(-[\w]+)?$/i.test(lang) ? lang.split("-")[0] as string : "";
  } catch {
    return "";
  }
}

/** Agent plan when it works; the labelled template plan when it doesn't. Never fails the project. */
export async function planClip(
  planner: EditingPlanner,
  candidate: ClipCandidate,
  transcript: Transcript,
  evaluation: HookEvaluation,
  settings: ProjectSettings,
  captionWords: Word[] = transcript.words,
  content?: ContentType,
  sourceDuration = transcript.duration,
): Promise<{ plan: EditPlan; planError: string | null }> {
  const edit = styleFor(settings.editStyle, content);
  const translated = settings.captions === "english" && !!transcript.language && !transcript.language.startsWith("en");
  const style = {
    edit,
    template: settings.template === "auto" ? undefined : settings.template,
    captionPreset: settings.captionPreset === "auto" ? undefined : settings.captionPreset,
  };
  const input = { candidate, words: transcript.words, evaluation, style, clipPrompt: settings.clipPrompt };
  const finish = (made: PlanDraft, by: string) => {
    let draft = styleDraft(made, edit, transcript.words, candidate, translated);
    const speech = edit === "reel" && (candidate.kind !== "moment" ||
      (candidate.media?.kind === "speech" && (content === "podcast" || content === "talk")));
    if (speech) draft = reelSpeech(draft, candidate, transcript.words, sourceDuration);
    else if (candidate.kind === "moment") {
      draft = { ...draft, removeSilences: false, keep: [] };
      if (edit === "reel") draft = { ...draft, segments: undefined, bed: undefined };
    }
    if (style.template) draft.template = style.template;
    if (style.captionPreset) draft.captionPreset = style.captionPreset;
    if (settings.captions === "off") draft.captionPreset = "none";
    const plan = compilePlan(candidate, transcript.words, draft, by, "final", captionWords, speech ? { sourceDuration } : {});
    // Carry the editor's decision to protect a wide demo through automatic face tracking.
    if (edit === "reel" && draft.layout === "blur-background") {
      for (const cut of plan.cuts) cut.frame = { mode: "fit" };
    }
    if (edit === "reel" && draft.title === candidate.openingText.slice(0, 80)) {
      // A fallback opener can be a greeting that was cut. Never put it back as a heading.
      plan.title = plan.captions.flatMap((p) => p.words).slice(0, 7).map((w) => w.text).join(" ").slice(0, 80) || candidate.openingText.slice(0, 80);
    }
    if (edit === "reel" && !speech && content !== "stream" && content !== "gameplay") return plan;
    return punchIn(plan, edit, transcript.words);
  };
  try {
    const draft = await planner.plan(input);
    return { plan: finish(draft, planner.name), planError: null };
  } catch (e) {
    const fallback = new TemplatePlanner();
    const draft = await fallback.plan(input);
    const why = planner instanceof TemplatePlanner ? null : redact((e as Error).message).slice(0, 400);
    return { plan: finish(draft, fallback.name), planError: why };
  }
}

// ---------- render ----------

/** Streams and gameplay often carry a webcam overlay; other videos aren't searched for one, unless the user asked for the streamer edit. */
const hasFacecam = (info: unknown, { editStyle }: ProjectSettings) => {
  if (editStyle === "irl" || editStyle === "general") return false;
  return editStyle === "streamer" || ["stream", "gameplay"].includes((info as { content?: { type?: string } } | null)?.content?.type ?? "");
};

export async function runRender(deps: PipelineDeps, job: Job): Promise<void> {
  const { db, cfg } = deps;
  const project = await db.select().from(projects).where(eq(projects.id, job.projectId)).get();
  const clip = job.clipId ? await db.select().from(clips).where(eq(clips.id, job.clipId)).get() : undefined;
  if (!project || !clip?.plan) throw new Error("Clip or plan not found");
  const settings = ProjectSettingsSchema.parse(project.settings);
  const quality = job.quality === "preview" ? "preview" : "final";
  const ratio: Ratio = (RATIOS as readonly string[]).includes(job.ratio ?? "") ? (job.ratio as Ratio) : "9:16";
  const fitted = planForRatio(EditPlanSchema.parse(clip.plan), ratio, project.sourceInfo as MediaInfo | null, quality);
  const dir = join(projectDir(cfg, project.id), "renders");
  // 9:16 keeps the old names; other ratios get a suffix so they sit side by side.
  const tag = ratio === "9:16" ? "" : `-${ratioSlug(ratio)}`;
  const slug = `${String(clip.rank).padStart(2, "0")}-${quality}${tag}`;
  const workDir = join(projectDir(cfg, project.id), "work", slug);
  mkdirSync(workDir, { recursive: true });
  const vision = { ffmpeg: cfg.ffmpeg, sourcePath: project.sourcePath, source: project.sourceInfo as MediaInfo | null, workDir, modelsDir: join(cfg.dataDir, "models") };
  // Each shot framed on its own: follow the subject, split two people, or put a streamer's facecam over the game.
  await updateJob(db, job.id, { stage: "render", progress: 0, message: "Reframing shots" });
  const reframed = await smartReframe(fitted, { ...vision, facecam: hasFacecam(project.sourceInfo, settings), onStep: (message) => void updateJob(db, job.id, { message }) });
  // Captions go where no face is, per page, for this frame shape.
  await updateJob(db, job.id, { stage: "render", progress: 0, message: "Placing captions clear of faces" });
  const plan = await faceSafeCaptions(reframed.plan, vision, reframed.faces);
  // Finished clips go straight to the visible clips folder; previews stay in the project's scratch folder.
  const outDir = quality === "final" ? clipFolder(cfg, project) : dir;
  const name = safeName(plan.title, 60);
  let outPath = join(outDir, quality === "final" ? `${String(clip.rank).padStart(2, "0")}${name ? `-${name}` : ""}${tag}.mp4` : `clip-${slug}.mp4`);
  const thumbPath = join(dir, `clip-${slug}.jpg`);
  mkdirSync(dir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  // Chosen renderer first; FFmpeg-only as the fallback if it fails or isn't installed.
  const preferred = vision.source?.hdrTransfer ? "ffmpeg" : settings.renderer;
  const order = [...new Set([preferred, "ffmpeg" as const])].map((k) => deps.renderers[k]).filter((r): r is VideoRenderer => Boolean(r));
  const problems: string[] = [];
  const renderTo = async (p: EditPlan, path: string, note = "") => {
    for (const renderer of order) {
      const started = Date.now();
      await updateJob(db, job.id, { stage: "render", progress: 0, message: `Rendering ${quality}${note} with ${renderer.name}` });
      const rj: RenderJob = {
        brollDir: join(projectDir(cfg, project.id), "broll"),
        sourcePath: project.sourcePath,
        source: project.sourceInfo as MediaInfo,
        plan: p,
        outPath: path,
        workDir,
        quality,
        onProgress: (f) => progressUpdate(db, job.id, { progress: Math.min(0.97, f), message: `Rendering ${quality}${note} with ${renderer.name}: ${Math.round(f * 100)}%` }),
      };
      try {
        await renderer.render(rj);
        const v = await verifyRender(cfg.ffprobe, path, { width: p.output.width, height: p.output.height, duration: p.outputDuration });
        if (!v.ok) throw new Error(`Output check failed: ${v.problems.join("; ")}`);
        return { renderer, v, plan: p, ms: Date.now() - started };
      } catch (e) {
        problems.push(`${renderer.name}: ${redact((e as Error).message).slice(0, 300)}`);
      }
    }
    return undefined;
  };

  let done = await renderTo(plan, outPath);
  // The strict check: review the finished file, fix what has a fix, render again, until clean or out of passes.
  let qa: QaReport | undefined;
  if (done && quality === "final" && settings.qa === "strict") {
    const reviewer = await deps.reviewer?.(settings).catch(() => undefined);
    const fixed: string[] = [];
    const moved = new Set<number>(); // caption pages already moved, so a later pass never flips one back
    let current = plan;
    let path = outPath;
    for (let pass = 1; ; pass++) {
      await updateJob(db, job.id, { stage: "render", progress: 0.98, message: `Quality check ${pass}/${QA_PASSES}: reviewing the finished clip frame by frame` });
      // The check must never lose a finished render: FFmpeg missing or timing out here keeps the file and says so.
      const r = await reviewRender({ ffmpeg: cfg.ffmpeg, path, plan: current, workDir: join(workDir, `qa-${pass}`), modelsDir: vision.modelsDir, targetLufs: current.audio.targetLufs, reviewer }).catch(
        (e: Error): Awaited<ReturnType<typeof reviewRender>> => ({
          verdict: "checks-only",
          reviewer: "checks",
          frames: 0,
          issues: [{ at: 0, kind: "other", severity: "minor", detail: `The quality check couldn't run: ${redact(e.message).slice(0, 160)}`, fix: "none", by: "checks" }],
        }),
      );
      const fix = pass < QA_PASSES ? fixPlan(current, r.issues, moved, project.sourceInfo as MediaInfo | null) : { plan: current, changes: [] };
      const report = (): QaReport => ({ ...r, verdict: r.verdict === "pass" && fixed.length ? "fixed" : r.verdict, passes: pass, fixed });
      if (!fix.changes.length) {
        qa = report();
        break;
      }
      await logStep(db, job.id, `Quality check ${pass}: ${r.issues.length} problem(s). Fixing: ${fix.changes.join("; ")}`);
      const next = join(workDir, `qa-${pass + 1}.mp4`);
      const again = await renderTo(fix.plan, next, ` (fix ${pass})`);
      if (!again) {
        // Keep the last good file and say the fix didn't render.
        qa = report();
        qa.issues.push({ at: 0, kind: "other", severity: "major", detail: `The fixed version didn't render: ${problems.at(-1) ?? "unknown error"}`, fix: "none", by: "checks" });
        break;
      }
      fixed.push(...fix.changes);
      current = fix.plan;
      path = next;
      done = again;
    }
    if (path !== outPath) {
      // A failed copy must never lose the fixed render: point Exports at the file where it sits.
      try {
        copyFileSync(path, outPath);
      } catch {
        outPath = path;
      }
    }
  }
  if (done) {
    const renderId = randomUUID();
    if (quality === "final") {
      const subtitles = masterSrt(done.plan);
      if (subtitles) {
        try {
          writeFileSync(join(dir, renderId + ".srt"), subtitles, { flag: "wx" });
        } catch {
          problems.push("Could not save the subtitle file");
        }
      }
    }
    // No thumbnail is no reason to drop a good render.
    await thumbnail(cfg.ffmpeg, outPath, Math.min(1, plan.outputDuration / 2), thumbPath).catch(() => undefined);
    await db.insert(renders).values({
      id: renderId,
      projectId: project.id,
      clipId: clip.id,
      quality,
      ratio,
      renderer: done.renderer.name,
      path: outPath,
      thumbPath,
      status: "done",
      verify: done.v.info,
      qa,
      ms: done.ms,
    });
    const check = qa ? `. Quality check: ${qa.verdict === "pass" ? "passed" : qa.verdict === "fixed" ? `fixed ${qa.fixed.length} problem(s)` : qa.verdict === "issues" ? `${qa.issues.length} problem(s) left` : "FFmpeg and face checks only"}` : "";
    await updateJob(db, job.id, { status: "done", progress: 1, message: `Rendered with ${done.renderer.name}${problems.length ? ` (after: ${problems.join("; ")})` : ""}${check}` });
    return;
  }
  await db.insert(renders).values({
    id: randomUUID(),
    projectId: project.id,
    clipId: clip.id,
    quality,
    ratio,
    renderer: order.map((r) => r.name).join("→") || "none",
    path: outPath,
    status: "failed",
    error: problems.join(" | ") || "No renderer available",
  });
  throw new Error(problems.join(" | ") || "No renderer available");
}

// ---------- chat edit ----------

/**
 * A chat edit on one clip: the editing agent revises the plan (the rules
 * editor when there is no agent or it fails), each change goes to the job's
 * live feed, and a fresh preview is queued. The plan is validated again, so a
 * request can at worst give a dull clip, never a broken one.
 */
export async function runEdit(deps: PipelineDeps, job: Job): Promise<void> {
  const { db, cfg } = deps;
  const project = await db.select().from(projects).where(eq(projects.id, job.projectId)).get();
  const clip = job.clipId ? await db.select().from(clips).where(eq(clips.id, job.clipId)).get() : undefined;
  const instruction = (job.instruction ?? "").trim();
  if (!project || !clip?.plan) throw new Error("Clip or plan not found");
  if (!instruction) throw new Error("Type what to change");
  const settings = ProjectSettingsSchema.parse(project.settings);
  const info = project.sourceInfo as MediaInfo | null;
  const step = (line: string) => logStep(db, job.id, line);
  await updateJob(db, job.id, { stage: "plan", progress: 0.05 });
  const plan = EditPlanSchema.parse(clip.plan);

  // Preserve the timeline's shot numbers. Automatic camera splits belong to rendering only.

  const saved = (() => {
    try {
      return JSON.parse(readFileSync(join(projectDir(cfg, project.id), "transcript.json"), "utf8")) as { words?: Word[]; captions?: Word[] };
    } catch {
      return {};
    }
  })();
  const words = saved.words ?? [];
  const before = planToDraft(plan);
  const candidate = clip.candidate as ClipCandidate;
  let draft: typeof before | undefined;
  let by = "rules";
  // The user's own agents first (Claude Code, Codex, OpenCode, then OpenRouter); the built-in rules last.
  const planners = deps.editPlanners ? await deps.editPlanners(settings) : [await deps.planner(settings)].filter((p) => !(p instanceof TemplatePlanner));
  const failed: string[] = [];
  for (const planner of planners) {
    await step(`Asking ${planner.name} to edit`);
    await updateJob(db, job.id, { progress: 0.2 });
    try {
      draft = await planner.plan({ candidate, words, style: {}, revision: { instruction, current: before } });
      if (!draft.segments?.length && !draft.keep.length) draft.segments = before.segments;
      by = planner.name;
      break;
    } catch (e) {
      failed.push(planner.name);
      await step(`${planner.name} couldn't do it: ${redact((e as Error).message).slice(0, 200)}`);
    }
  }
  if (!draft) {
    if (planners.length) await step("Trying the built-in editor");
    draft = applyInstruction(before, instruction);
  }
  if (!draft) {
    const why = planners.length
      ? `${failed.join(", ")} couldn't make this change (see the steps above)`
      : "No editing agent was found on this computer (Claude Code, Codex or OpenCode), and OpenRouter isn't connected, so only the built-in editor ran";
    throw new Error(`${why}. The built-in editor understands requests like: ${EDIT_EXAMPLES.slice(0, 5).map((e) => `"${e}"`).join(", ")}`);
  }

  draft.captionPosition ??= before.captionPosition;
  const changes = describeChanges(before, draft);
  for (const line of changes) await step(line);
  const next = compilePlan(candidate, words, draft, plan.planner, "final", saved.captions ?? words, { sourceDuration: info?.duration });
  next.broll = fitBroll(plan.broll, next.outputDuration);
  if (JSON.stringify(draft.emphasis) === JSON.stringify(before.emphasis)) {
    next.captions = revisedCaptions(plan, next);
  }
  EditPlanSchema.parse(next);
  await step(`Clip is now ${next.outputDuration.toFixed(1)} s with ${next.cuts.length} shots`);
  await db.update(clips).set({ plan: next }).where(eq(clips.id, clip.id));
  await queueRenders(db, project.id, "preview", clip.id);
  await step("Rendering a new preview");
  await updateJob(db, job.id, { status: "done", progress: 1, message: changes.length ? `Done with ${by}: ${changes.length} change${changes.length > 1 ? "s" : ""}` : `Done with ${by}: nothing needed changing` });
}

/** Queue renders for every clip in a project (or one clip), once per ratio (the project's ratios when not given). Analysis is never re-run. */
export async function queueRenders(db: Db, projectId: string, quality: "final" | "preview", clipId?: string, ratios?: Ratio[]): Promise<string[]> {
  if (!ratios?.length) {
    const p = await db.select({ settings: projects.settings }).from(projects).where(eq(projects.id, projectId)).get();
    ratios = p ? ProjectSettingsSchema.parse(p.settings).ratios : ["9:16"];
  }
  // A preview is for judging the edit: one ratio is enough.
  if (quality === "preview") ratios = ratios.slice(0, 1);
  const rows = await db
    .select({ id: clips.id })
    .from(clips)
    .where(clipId ? and(eq(clips.projectId, projectId), eq(clips.id, clipId)) : eq(clips.projectId, projectId))
    .orderBy(asc(clips.rank));
  const ids: string[] = [];
  for (const r of rows) for (const ratio of ratios) ids.push(await enqueue(db, { projectId, kind: "render", clipId: r.id, quality, ratio }));
  return ids;
}

export async function runJob(deps: PipelineDeps, job: Job): Promise<void> {
  try {
    if (job.kind === "analyze") await runAnalyze(deps, job);
    else if (job.kind === "edit") await runEdit(deps, job);
    else await runRender(deps, job);
  } catch (e) {
    const msg = redact((e as Error).message ?? String(e)).slice(0, 1000);
    const hint = (e as { hint?: string }).hint;
    await updateJob(deps.db, job.id, { status: "failed", error: hint ? `${msg}\n${hint}` : msg, message: "Failed" });
    if (job.kind === "analyze") await deps.db.update(projects).set({ status: "failed", error: msg, updatedAt: Date.now() }).where(eq(projects.id, job.projectId));
  }
}
