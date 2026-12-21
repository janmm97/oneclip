import { toSentences, type ClipCandidate } from "../discovery/segment.ts";
import type { Word } from "../transcription/types.ts";
import { normalizeRanges, totalDuration, type Range } from "./compile.ts";
import type { PlanDraft } from "./schema.ts";

/** Automatic speech edits only. Never reinterpret the user's manual timeline or a music/action sequence. */
export function reelSpeech(draft: PlanDraft, clip: ClipCandidate, words: Word[], duration: number): PlanDraft {
  const inside = words.filter((w) => w.start >= clip.start && w.end <= clip.end && w.end > w.start);
  if (inside.length < 3) return { ...draft, segments: undefined, bed: undefined, keep: [], removeSilences: false };
  const requested = draft.segments?.length ? draft.segments : normalizeRanges(draft.keep, clip);
  const phrases = toSentences(inside, 0.5);
  // The built-in planner can discard a complete greeting, but never a fragment of the following thought.
  const first = phrases[0];
  const skip = first && first.end - first.start < 4 && /^(?:hey (?:guys|everyone)|welcome (?:back|to)|hello everyone)\b/i.test(first.text);
  const start = skip && phrases[1] && clip.end - phrases[1].start >= 5 ? phrases[1].start : clip.start;
  const sourceEnd = Number.isFinite(duration) ? Math.max(clip.end, duration) : clip.end;
  const used = new Set<number>();
  const segments: Range[] = [];
  // Resolve imprecise model timestamps against real words. A cold open may be out of order.
  // Reject a duplicate phrase instead of playing its punchline twice.
  for (const range of requested.length ? requested : [{ start, end: clip.end }]) {
    const selected = phrases
      .filter((p) => p.end > range.start + 0.001 && p.start < range.end - 0.001)
      .flatMap((p) => Array.from({ length: p.to - p.from }, (_, i) => p.from + i))
      .filter((index) => !used.has(index));
    if (!selected.length) continue;
    let group = inside[selected[0]!]!;
    for (const [i, index] of selected.entries()) {
      used.add(index);
      const word = inside[index]!;
      const nextIndex = selected[i + 1];
      const next = nextIndex === undefined ? undefined : inside[nextIndex];
      if (next && nextIndex === index + 1 && next.start - word.end < 0.85) continue;
      const before = words.findLast((w) => w.end <= group.start);
      const after = words.find((w) => w.start >= word.end);
      const head = Math.max(0, group.start - Math.min(0.08, (group.start - (before?.end ?? 0)) / 2));
      const tail = Math.min(sourceEnd, word.end + Math.min(0.16, ((after?.start ?? sourceEnd) - word.end) / 2));
      segments.push({ start: head, end: tail });
      if (next) group = next;
    }
  }
  // Avoid truncated lines from nonsensical model ranges or tiny, isolated syllables.
  if (segments.length > 60 || segments.some((s) => s.end - s.start < 0.2) || totalDuration(segments) < Math.min(3, clip.duration))
    return { ...draft, segments: undefined, bed: undefined, removeSilences: false, keep: [] };
  return { ...draft, segments, bed: undefined, keep: [], removeSilences: false };
}
