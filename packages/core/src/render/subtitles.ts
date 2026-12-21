import type { EditPlan } from "../plan/schema.ts";

function timestamp(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return two(ms / 3600000) + ":" + two((ms / 60000) % 60) + ":" + two((ms / 1000) % 60) + "," + String(ms % 1000).padStart(3, "0");
}

/** Full spoken track, even when the burned-in look shows just the key words. */
export function masterSrt(plan: EditPlan) {
  if (plan.editing.captionPreset === "none") return "";
  const cues: string[] = [];
  for (const [i, page] of plan.captions.entries()) {
    const text = page.words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim();
    const end = Math.min(page.end, plan.captions[i + 1]?.start ?? Infinity, plan.outputDuration);
    if (!text || end - page.start < 0.001) continue;
    cues.push([cues.length + 1, timestamp(page.start) + " --> " + timestamp(end), text, ""].join("\n"));
  }
  return cues.length ? cues.join("\n") + "\n" : "";
}
