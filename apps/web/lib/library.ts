import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildCaptions, type Footage, type SceneFile, type Word } from "@oneclip/core";
import { app } from "./server";

export type SourceShot = Footage & { key: string; frame?: number; description?: string };

/** Use the analysis artefacts when available. Older projects can still browse time ranges. */
export async function sourceShots(id: string, info: unknown): Promise<SourceShot[]> {
  const dir = join(app().cfg.projectsDir, id);
  const duration = (info as { duration?: number } | null)?.duration;
  if (!duration || !Number.isFinite(duration)) return [];
  const read = async (file: string) => {
    try {
      return JSON.parse(await readFile(join(dir, file), "utf8"));
    } catch {
      return undefined;
    }
  };
  const scenes = (await read("scenes.json") as SceneFile | undefined)?.scenes;
  const transcript = await read("transcript.json") as { words?: Word[]; captions?: Word[] } | undefined;
  const words = transcript?.captions ?? transcript?.words ?? [];
  const step = Math.max(10, Math.ceil(duration / 240));
  const ranges = scenes?.length ? scenes : Array.from({ length: Math.ceil(duration / step) }, (_, i) => ({
    start: i * step, end: (i + 1) * step, description: undefined, frame: "",
  }));
  return ranges.flatMap(({ start, end, description, frame }, i) => {
    end = Math.min(end, duration);
    if (!(start >= 0 && end - start >= 0.2)) return [];
    const cuts = [{ start, end }];
    const number = /^frames\/(\d{4})\.jpg$/.exec(frame)?.[1];
    return [{ key: "scene-" + i, frame: number ? Number(number) : undefined, description,
      cuts, captions: buildCaptions(words.filter((w) => w.end > start && w.start < end), cuts, []), zoomEvents: [] }];
  });
}
