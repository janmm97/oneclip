import { z } from "zod";
import { CONTENT_TYPE_KEYS } from "../discovery/content-types.ts";
import { DURATION_PRESETS } from "../discovery/segment.ts";
import { EDIT_STYLES } from "../plan/edit-style.ts";
import { CAPTION_PRESETS, RATIOS, TEMPLATES } from "../plan/schema.ts";
import { MODEL_SIZES } from "../transcription/types.ts";

export const CAPTION_MODES = ["english", "original", "off"] as const;
export const CLIP_PROMPT_LIMIT = 1000;
export const UPLOAD_EXTENSIONS = [".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"];
export const UPLOAD_LIMIT = 8 * 1024 ** 3;
export const TWITCH_CAPTURE_MINUTES = [5, 10, 15, 30] as const;

export const CODEX_MODEL = /^gpt-\d+(?:\.\d+)*-(?:astra|sol)$/;
export const OPENCODE_MODEL = /^[\w][\w.-]*\/[\w][\w.+:@-]*(?:\/[\w][\w.+:@-]*)*(?:#[\w.-]+)?$/;
export const CLAUDE_MODELS = ["fable", "opus", "sonnet"] as const;

/** Split only CLI selections. Server models and OpenCode IDs may themselves contain colons. */
export function cliSelection(choice: string) {
  const id = choice.split(":", 1)[0];
  if (id === "claude-code" || id === "codex" || id === "opencode")
    return { id, model: choice.slice(id.length + 1) || undefined } as const;
}

export const PlannerSchema = z.union([
  z.enum(["auto", "openrouter", "claude-code", "codex", "opencode", "template", "astra", "muse"]),
  z.templateLiteral(["claude-code:", z.enum(CLAUDE_MODELS)]),
  z.templateLiteral(["codex:", z.string()]).refine((s) => s.length <= 70 && CODEX_MODEL.test(s.slice("codex:".length))),
  z.templateLiteral(["opencode:", z.string()]).refine((s) => s.length <= 169 && OPENCODE_MODEL.test(s.slice("opencode:".length))),
  z.templateLiteral([z.enum(["ollama:", "lmstudio:", "compatible:"]), z.string().min(1).max(160)]).refine((id) => !/[\r\n]/.test(id) && !id.endsWith(":") && id.length <= 171),
]);

export const ProjectSettingsSchema = z.object({
  autoExport: z.boolean().default(false),
  clipPrompt: z.string().trim().max(CLIP_PROMPT_LIMIT).transform((s) => s || undefined).optional(),
  twitchMinutes: z.literal(TWITCH_CAPTURE_MINUTES).optional(),
  preset: z.enum(Object.keys(DURATION_PRESETS) as [keyof typeof DURATION_PRESETS, ...(keyof typeof DURATION_PRESETS)[]]).default("standard"),
  topN: z.number().int().min(1).max(20).default(5),
  maxCandidates: z.number().int().min(3).max(60).default(24),
  transcriber: z.enum(["auto", "faster-whisper", "whisper-onnx"]).default("auto"),
  model: z.enum(MODEL_SIZES).default("small"),
  language: z.string().regex(/^[a-z]{2,3}$/).optional(),
  planner: PlannerSchema.default("auto"),
  renderer: z.enum(["remotion", "ffmpeg"]).default("remotion"),
  template: z.enum(["auto", ...TEMPLATES]).default("auto"),
  captionPreset: z.enum(["auto", ...CAPTION_PRESETS]).default("auto"),
  /** How the short is edited (see EDIT_STYLES). auto: follows the kind of video. */
  editStyle: z.enum(EDIT_STYLES).default("auto"),
  /** english: always English (the site's English subtitles, else Whisper's translation); original: the spoken language; off: no captions. */
  captions: z.enum(CAPTION_MODES).default("english"),
  /** What kind of source this is (music video, podcast, gameplay…). auto: detected from the page and the file. */
  content: z.enum(["auto", ...CONTENT_TYPE_KEYS]).default("auto"),
  /**
   * Who describes what's on screen: agent (the user's Claude Code, when installed) or off (frames and contact sheets only).
   * Projects saved with the old choices (auto, local, openrouter) read as agent.
   */
  vision: z.preprocess((v) => (v === "off" ? "off" : "agent"), z.enum(["agent", "off"])),
  /** strict: every finished clip is checked frame by frame (FFmpeg, faces, the user's agent) and fixed before Exports; off: no check. */
  qa: z.enum(["strict", "off"]).default("strict"),
  /** Frame shapes to render each clip in (one file per ratio). */
  ratios: z.array(z.enum(RATIOS)).min(1).max(RATIOS.length).default(["9:16"]).transform((r) => [...new Set(r)]),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

export const STAGES = ["download", "prepare", "probe", "audio", "transcribe", "signals", "scenes", "candidates", "jev", "plan", "render"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  download: "Downloading from link",
  prepare: "Preparing source",
  probe: "Reading video",
  audio: "Extracting audio",
  transcribe: "Transcribing",
  signals: "Measuring sound and picture",
  scenes: "Looking at the scenes",
  candidates: "Finding hooks and moments",
  jev: "Ranking hooks",
  plan: "Planning edits",
  render: "Rendering",
};
