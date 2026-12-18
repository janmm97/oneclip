import type { Word } from "../transcription/types.ts";
import type { Scene } from "../vision/scenes.ts";

const tokens = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu));

/** Give explicit times and rare matching words a chance before the normal sampling cap.
 * The scorer still judges intent, exclusions and paraphrases across both sets of candidates. */
export function promptTimes(prompt: string, words: Word[], scenes: Scene[], duration: number): number[] {
  const times = [...prompt.matchAll(/\b(?:\d+:)?\d{1,2}:[0-5]\d\b/g)]
    .map(([time]) => time.split(":").reduce((sum, n) => sum * 60 + Number(n), 0))
    .filter((t) => t < duration);
  const terms = tokens(prompt);
  const counts = new Map<string, number>();
  const hits: { at: number; matches: string[] }[] = [];
  function scan(at: number, text: string) {
    const matches = [...tokens(text)].filter((term) => terms.has(term));
    if (!matches.length) return;
    for (const term of matches) counts.set(term, (counts.get(term) ?? 0) + 1);
    hits.push({ at, matches });
  }
  // Short windows keep hits near the right time even when the transcript has no punctuation.
  for (let i = 0; i < words.length;) {
    const from = i;
    const start = words[from]!.start;
    while (i < words.length && words[i]!.start < start + 5) i++;
    scan((start + words[i - 1]!.end) / 2, words.slice(from, i).map((w) => w.word).join(" "));
  }
  for (const s of scenes) scan(s.at, [s.description, s.action, ...(s.tags ?? [])].join(" "));
  const ranked = hits.map(({ at, matches }) => ({ at, weight: matches.reduce((sum, term) => sum + 1 / counts.get(term)!, 0) }));
  return times.concat(ranked.sort((a, b) => b.weight - a.weight).map((h) => h.at));
}
