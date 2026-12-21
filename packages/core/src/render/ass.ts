import { frameOf, panesOf } from "../plan/frame.ts";
import type { Caption, EditPlan } from "../plan/schema.ts";

/** How a look draws a page: light up each word as it is spoken, or show the page as it is. */
interface CaptionStyle {
  font: string;
  size: number;
  primary: string;
  highlight: string;
  outline: number;
  upper: boolean;
  y: number;
  still?: boolean;
}

/**
 * Caption looks shared by both renderers (colors are ASS &HBBGGRR). `y` is the default centre of the caption block, as a fraction of the frame height: the lower third, under the faces of a typical talking-head or podcast shot.
 * `streamer` sits on the seam of a split frame, `keywords` pops only the emphasised words, `none` draws nothing.
 */
export const CAPTION_STYLES: Record<EditPlan["editing"]["captionPreset"], CaptionStyle> = {
  reel: { font: "Arial Black", size: 0.052, primary: "&H00FFFFFF", highlight: "&H003BEAFF", outline: 6, upper: true, y: 0.67 },
  "bold-pop": { font: "Arial Black", size: 0.06, primary: "&H00FFFFFF", highlight: "&H0000E5FF", outline: 6, upper: true, y: 0.72 },
  clean: { font: "Arial", size: 0.05, primary: "&H00FFFFFF", highlight: "&H00FFC94D", outline: 3, upper: false, y: 0.76 },
  karaoke: { font: "Arial Black", size: 0.055, primary: "&H80FFFFFF", highlight: "&H0066FF66", outline: 5, upper: true, y: 0.72 },
  streamer: { font: "Arial Black", size: 0.056, primary: "&H00FFFFFF", highlight: "&H00FFFFFF", outline: 8, upper: false, y: 0.68, still: true },
  keywords: { font: "Arial Black", size: 0.095, primary: "&H00FFFFFF", highlight: "&H00FFFFFF", outline: 9, upper: true, y: 0.68, still: true },
  none: { font: "Arial", size: 0.05, primary: "&H00FFFFFF", highlight: "&H00FFFFFF", outline: 3, upper: false, y: 0.72, still: true },
};

/** libass sizes text by the font's line height, browsers by its em square: this ratio makes both renderers draw the same size. */
const LINE_HEIGHT: Record<string, number> = { "Arial Black": 1.41, Arial: 1.12 };

/** Amounts ("$10,000", "50%") are green in the `keywords` look; the hook title's first line is yellow. */
export const MONEY_COLOR = "&H0066E83C";
export const HOOK_COLOR = "&H0000E5FF";
export const isAmount = (text: string) => /[$€£¥%]/.test(text) && /\d/.test(text);

/** Where a caption at output time `t` goes when nothing is in its way: on the seam of a split frame in the streamer look, else the look's own height. */
export function captionY(plan: EditPlan, t: number): number {
  const st = CAPTION_STYLES[plan.editing.captionPreset];
  if (!["streamer", "reel"].includes(plan.editing.captionPreset)) return st.y;
  let end = 0;
  const cut = plan.cuts.find((c) => t < (end += (c.end - c.start) / (c.speed ?? 1)) - 1e-3) ?? plan.cuts[plan.cuts.length - 1];
  const f = cut && frameOf(cut, plan);
  return f?.mode === "split" ? (panesOf(f, plan.output)[0]?.height ?? 0) / plan.output.height : st.y;
}

/** Longest title the streamer look opens with: two short lines a viewer reads at a glance. */
const HOOK_MAX = 48;
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

/** A separate opening line keeps the spoken captions readable from frame one. */
export function reelTitle(plan: EditPlan) {
  const title = plan.title.trim();
  if (plan.editing.captionPreset !== "reel" || !title || title.length > HOOK_MAX || /^(Visual|Sound|Music) moment at /i.test(title)) return;
  const spoken = plain(plan.captions.slice(0, 12).flatMap((p) => p.words.map((w) => w.text)).join(" "));
  if (spoken.startsWith(plain(title))) return;
  const until = Math.min(plan.outputDuration, 2.4);
  const y = plan.captions.some((c) => c.start < until && (plan.editing.captionPosition?.y ?? c.y ?? captionY(plan, c.start)) < 0.32) ? 0.67 : 0.17;
  const longest = Math.max(1, ...title.split(/\s+/).map((s) => s.length));
  const size = Math.round(plan.output.width * Math.min(0.058, 0.8 / longest, 1.95 / title.length));
  return { title, y, until, size };
}

/**
 * The streamer look opens on the title for a second or two, in the captions' place. A long title, or one that only
 * repeats the first words spoken, is left out: the captions say those already.
 */
export function hookTitle(plan: EditPlan): { lines: string[]; until: number; y: number } | undefined {
  const title = plan.title.trim();
  if (plan.editing.captionPreset !== "streamer" || !title || title.length > HOOK_MAX) return;
  const spoken = plain(plan.captions.slice(0, 12).flatMap((p) => p.words.map((w) => w.text)).join(" "));
  if (spoken.startsWith(plain(title))) return;
  const words = title.split(/\s+/);
  // The split that makes the longer line shortest.
  const longer = (n: number) => Math.max(words.slice(0, n).join(" ").length, words.slice(n).join(" ").length);
  let n = 1;
  for (let i = 2; i < words.length; i++) if (longer(i) < longer(n)) n = i;
  const lines = [words.slice(0, n).join(" "), words.slice(n).join(" ")].filter(Boolean).map((l) => l.toUpperCase());
  return { lines, until: Math.min(plan.outputDuration, Math.max(1.2, Math.min(2, words.length * 0.3))), y: plan.editing.captionPosition?.y ?? plan.captions[0]?.y ?? captionY(plan, 0) };
}

const KEYWORD_GAP = 2;
const KEYWORD_HOLD = 0.9;

/**
 * The caption pages as they are drawn, for both renderers: the plan keeps every spoken word, and the look decides
 * what shows, so switching looks never loses text.
 */
export function shownCaptions(plan: EditPlan): (Caption & { y: number })[] {
  const look = plan.editing.captionPreset;
  if (look === "none") return [];
  const place = (c: Caption) => ({ ...c, y: plan.editing.captionPosition?.y ?? c.y ?? captionY(plan, c.start) });
  if (look === "keywords") {
    const out: Caption[] = [];
    for (const page of plan.captions) {
      for (const w of page.words) {
        if (!w.emphasis) continue;
        const last = out[out.length - 1];
        const run = last?.words[last.words.length - 1];
        // Key words spoken back to back are one pop ("10,000 dollars"); others keep their distance.
        if (last && run && last.words.length < 3 && page.words.includes(run) && page.words.indexOf(w) === page.words.indexOf(run) + 1) last.words.push(w);
        else if (!last || w.start - last.start >= KEYWORD_GAP) out.push({ ...page, start: w.start, end: w.end, words: [w] });
      }
    }
    return out.map((c, i) => {
      const end = Math.max((c.words[c.words.length - 1] as Caption["words"][number]).end, c.start + KEYWORD_HOLD);
      return place({ ...c, end: Math.min(end, plan.outputDuration, out[i + 1]?.start ?? Infinity) });
    });
  }
  if (look !== "streamer") return plan.captions.map(place);
  const from = hookTitle(plan)?.until ?? 0;
  return plan.captions
    .flatMap((page) => {
      // Four words become two and two, never three and a straggler.
      const size = page.words.length > 3 ? Math.ceil(page.words.length / Math.ceil(page.words.length / 3)) : 3;
      const parts: Caption[] = [];
      for (let i = 0; i < page.words.length; i += size) {
        const words = page.words.slice(i, i + size);
        parts.push({ ...page, words, start: (words[0] as Caption["words"][number]).start, end: page.words[i + size]?.start ?? page.end });
      }
      return parts;
    })
    .filter((c) => c.end > from + 0.15)
    .map((c) => place({ ...c, start: Math.max(c.start, from) }));
}

export function assTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

/** Transcript text is untrusted: strip anything ASS could read as an override tag or line break. */
export function assEscape(text: string): string {
  return text.replace(/[{}\\]/g, "").replace(/[\r\n]+/g, " ");
}

/** How far to shrink a page so its longest word stays inside the caption width: neither renderer breaks a word. */
export function captionWidth(plan: EditPlan) {
  return 0.84 - 2 * Math.abs((plan.editing.captionPosition?.x ?? 0.5) - 0.5);
}

export function captionFit(plan: EditPlan, texts: string[]): number {
  const st = CAPTION_STYLES[plan.editing.captionPreset];
  // Arial Black's glyph widths in em, rounded up: narrow, wide, the rest.
  const ems = (w: string) => [...(st.upper ? w.toUpperCase() : w)].reduce((sum, c) => sum + (/[Iijl1.,'!:;|]/.test(c) ? 0.4 : /[MWmw%@]/.test(c) ? 1 : 0.8), 0);
  const longest = Math.max(1, ...texts.flatMap((t) => t.split(/\s+/)).map(ems));
  return Math.min(1, (captionWidth(plan) * plan.output.width) / (longest * plan.output.height * st.size * 0.85));
}

/**
 * Word-highlight captions as ASS: one event per spoken word, showing the whole
 * caption page with the current word highlighted (emphasised words stay bigger).
 */
export function buildAss(plan: EditPlan): string {
  const st = CAPTION_STYLES[plan.editing.captionPreset];
  const { width: W, height: H } = plan.output;
  const margin = Math.round(W * (1 - captionWidth(plan)) / 2);
  const size = Math.round(H * st.size * 0.85 * (LINE_HEIGHT[st.font] ?? 1));
  const head = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Cap,${st.font},${size},${st.primary},&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,${st.outline},2,5,${margin},${margin},0,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const lines: string[] = [];
  const at = (y: number) => `\\an5\\pos(${Math.round(W * (plan.editing.captionPosition?.x ?? 0.5))},${Math.round(H * y)})`;
  const line = (start: number, end: number, text: string) => lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Cap,,0,0,0,,${text}`);
  const hook = hookTitle(plan);
  const reel = reelTitle(plan);
  if (reel) {
    const pos = "\\an5\\pos(" + Math.round(W / 2) + "," + Math.round(H * reel.y) + ")";
    line(0, reel.until, "{" + pos + "\\fs" + Math.round(reel.size * 1.41) + "\\fad(0,120)}" + assEscape(reel.title));
  }
  if (hook) {
    const [a, b] = hook.lines.map(assEscape);
    line(0, hook.until, `{${at(hook.y)}\\i1\\c${HOOK_COLOR}}${a}${b ? `\\N{\\i0\\c${st.primary}}${b}` : ""}`);
  }
  for (const page of shownCaptions(plan)) {
    // Each page is centred on its own height (face-safe placement may move it), the same point the Remotion renderer uses.
    const fitSize = plan.editing.captionPreset === "reel" ? Math.round(size * captionFit(plan, page.words.map((w) => w.text))) : size;
    const fitTag = fitSize < size ? "\\fs" + fitSize : "";
    const pos = "{" + at(page.y) + fitTag + "}";
    if (st.still) {
      const text = page.words.map((w) => `${plan.editing.captionPreset === "keywords" ? `{\\c${isAmount(w.text) ? MONEY_COLOR : st.primary}}` : ""}${assEscape(st.upper ? w.text.toUpperCase() : w.text)}`).join(" ");
      const fit = Math.floor(100 * captionFit(plan, page.words.map((w) => w.text)));
      const scale = (k: number) => `\\fscx${Math.round(fit * k)}\\fscy${Math.round(fit * k)}`;
      // Key words pop in; seam captions just change.
      line(page.start, page.end, `{${at(page.y)}${plan.editing.captionPreset === "keywords" ? `${scale(0.75)}\\t(0,90,${scale(1)})` : fit < 100 ? scale(1) : ""}}${text}`);
      continue;
    }
    page.words.forEach((w, i) => {
      const end = i + 1 < page.words.length ? (page.words[i + 1] as typeof w).start : page.end;
      if (end <= w.start) return;
      const text = page.words
        .map((x, j) => {
          const t = assEscape(st.upper ? x.text.toUpperCase() : x.text);
          const big = x.emphasis ? "\\fscx115\\fscy115" : "";
          const reset = "{\\r" + fitTag + "}";
          return j === i ? "{\\c" + st.highlight + big + "}" + t + reset : big ? "{" + big + "}" + t + reset : t;
        })
        .join(" ");
      line(w.start, end, `${pos}${text}`);
    });
  }
  return `${[...head, ...lines].join("\n")}\n`;
}
