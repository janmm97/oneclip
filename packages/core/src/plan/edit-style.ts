import type { ContentType } from "../discovery/content-types.ts";
import type { ClipCandidate } from "../discovery/segment.ts";
import type { Word } from "../transcription/types.ts";
import { heardAt, type Cut } from "./compile.ts";
import type { EditPlan, PlanDraft } from "./schema.ts";

/**
 * How a finished short is edited, modelled on what each kind of channel posts:
 * - `classic`: OneClip's own look, up to the planner;
 * - `reel`: phrase cuts, short highlighted captions, an opening hook and measured punch-ins;
 * - `streamer`: facecam on top, game below, short white captions on the seam, the cam goes in every few seconds;
 * - `irl`: long takes, no captions, a hard punch-in now and then, and a close-up on the last reaction;
 * - `general`: a wide/close change about every second and only the key words on screen.
 */
export const EDIT_STYLES = ["auto", "classic", "streamer", "irl", "general", "reel"] as const;
export type EditStyle = Exclude<(typeof EDIT_STYLES)[number], "auto">;

/** `auto` follows the kind of video. Talking, music and film keep the classic edit. */
export function styleFor(setting: (typeof EDIT_STYLES)[number], content?: ContentType): EditStyle {
  if (setting !== "auto") return setting;
  if (content === "stream" || content === "gameplay") return "streamer";
  if (content === "vlog" || content === "sports") return "irl";
  return content === "footage" ? "general" : "classic";
}

/** Seconds between framing changes; the next one lands on the first good beat within 1.7× that. */
const GAP = { streamer: 3, irl: 8, general: 1.2, reel: 4 };
/** Shots in one clip, at most: a faster rhythm slows down on a long clip. */
const MAX_SHOTS = 60;
const CAPTIONS = { streamer: "streamer", irl: "none", general: "keywords", reel: "reel" } as const;
/** Long words that carry no meaning on their own. */
const FILLER = /^(because|something|everything|anything|someone|everyone|actually|literally|basically|probably|through|another|already)$/i;

const bare = (w: string) => w.replace(/[^\p{L}\p{N}%$']/gu, "");

/** One key word for every ~5 s that has none yet: an amount if there is one, else the longest word. */
function keyWords(emphasis: string[], words: Word[], clip: ClipCandidate): string[] {
  const out = [...emphasis];
  const has = (w: string) => out.some((e) => bare(e).toLowerCase() === w.toLowerCase());
  for (let t = clip.start; t < clip.end && out.length < 30; t += 5) {
    const said = words.filter((w) => w.start >= t && w.start < Math.min(t + 5, clip.end)).map((w) => bare(w.word).slice(0, 40));
    if (said.some(has)) continue;
    const pick = said.find((w) => /\d/.test(w)) ?? said.filter((w) => w.length >= 5 && !FILLER.test(w)).sort((a, b) => b.length - a.length)[0];
    if (pick) out.push(pick);
  }
  return out;
}

/** The style's captions, pacing and framing on a planner's draft. `translated`: the captions are a translation, so every word must stay readable. */
export function styleDraft(draft: PlanDraft, style: EditStyle, words: Word[], clip: ClipCandidate, translated = false): PlanDraft {
  if (style === "classic") return draft;
  return {
    ...draft,
    // The plain template: the others add a vignette, a progress bar or boxed captions.
    template: "podcast-short",
    layout: style === "reel" ? draft.layout : "crop-center",
    captionPreset: translated && style !== "reel" ? "streamer" : CAPTIONS[style],
    transitionPreset: "none",
    zoomIntensity: 0,
    zoomAt: [],
    removeSilences: style === "irl" ? false : draft.removeSilences,
    emphasis: style === "general" || style === "reel" ? keyWords(draft.emphasis, words, clip) : draft.emphasis,
  };
}

/**
 * The style's rhythm on a compiled plan: shots are split so wide and close framings alternate. Changes land where
 * an edit would put them: on a cut that's already there (it hides the jump), a new sentence or a key word, else any
 * word. The sound and the length stay as they were. `irl` always ends on a close-up.
 */
export function punchIn(plan: EditPlan, style: EditStyle, words: Word[]): EditPlan {
  const end = plan.outputDuration;
  if (style === "classic" || end < 4 || plan.cuts.length >= MAX_SHOTS) return plan;
  const joins: number[] = [];
  let at = 0;
  for (const c of plan.cuts.slice(0, -1)) joins.push((at += (c.end - c.start) / (c.speed ?? 1)));
  const heard = words.flatMap((w) => heardAt(w, plan.cuts).map((r) => ({ at: r.start, ends: /[.!?]$/.test(w.word.trim()) }))).sort((a, b) => a.at - b.at);
  const strong = [...heard.filter((_, i) => heard[i - 1]?.ends).map((w) => w.at), ...plan.captions.flatMap((p) => p.words.filter((w) => w.emphasis).map((w) => w.start))].sort((a, b) => a - b);
  const any = heard.map((w) => w.at);
  const snap = (t: number) => joins.find((j) => Math.abs(j - t) < 0.4) ?? t;

  const gap = Math.max(GAP[style], end / Math.max(1, MAX_SHOTS - plan.cuts.length));
  let beats: number[] = [];
  for (let last = 0; ; ) {
    const within = (ts: number[]) => ts.find((t) => t >= last + gap && t <= last + gap * 1.7);
    const next = snap(within(joins) ?? within(strong) ?? within(any) ?? last + gap * 1.7);
    if (next > end - 0.7) break;
    beats.push((last = next));
  }
  if (style === "irl") {
    const late = (ts: number[]) => ts.filter((t) => t >= end - 5 && t <= end - 1.2).pop();
    const closing = snap(late(strong) ?? late(any) ?? end - 2.5);
    beats = beats.filter((t) => t < closing - 3);
    if (beats.length % 2) beats.pop(); // wide before the closing close-up
    beats.push(closing);
  }

  const { fps } = plan.output;
  const cuts: Cut[] = [];
  let close = false;
  let i = 0;
  at = 0;
  for (const c of plan.cuts) {
    const speed = c.speed ?? 1;
    const length = (c.end - c.start) / speed;
    let from = c.start;
    const piece = (to: number) => cuts.push({ ...c, start: from, end: to, ...(c.audioFrom !== undefined ? { audioFrom: c.audioFrom + from - c.start } : {}), ...(close ? { close } : {}) });
    for (; i < beats.length && (beats[i] as number) < at + length - 0.2; i++) {
      // On the output's frame grid, so the pieces meet without a dropped or doubled frame.
      const to = c.start + (Math.round(((beats[i] as number) - at) * fps) / fps) * speed;
      if (to - from >= 0.2 * speed) {
        piece(to);
        from = to;
      }
      close = !close;
    }
    piece(c.end);
    at += length;
  }
  return { ...plan, cuts };
}
