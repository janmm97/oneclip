import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrollAsset, EditPlan } from "@oneclip/core";
import { app, isId } from "./server";

export const brollDir = (id: string) => join(app().cfg.projectsDir, id, "broll");

export async function brollAssets(id: string): Promise<BrollAsset[]> {
  const dir = brollDir(id);
  const files = await readdir(dir).catch(() => []);
  return Promise.all(files.filter((f) => f.endsWith(".json") && isId(f.slice(0, -5))).map(async (f) => {
    const { name, duration } = JSON.parse(await readFile(join(dir, f), "utf8"));
    return { id: f.slice(0, -5), name, duration };
  }));
}

export async function validateBroll(id: string, plan: EditPlan, sourceInfo: unknown) {
  const assets = new Map((await brollAssets(id)).map((a) => [a.id, a.duration]));
  assets.set("source", (sourceInfo as { duration?: number })?.duration ?? 0);
  for (const b of plan.broll ?? []) {
    const duration = assets.get(b.asset);
    if (!duration || b.offset + b.duration > duration + 0.001)
      throw new Error("B-roll is missing or shorter than the selected range.");
  }
}
