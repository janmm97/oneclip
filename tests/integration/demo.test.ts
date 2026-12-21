import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config, EditPlanSchema, openDb, schema } from "@oneclip/core";
import { afterAll, describe, expect, it } from "vitest";
import { createDemo } from "../../scripts/demo.ts";

const hasTools = ["ffmpeg", "ffprobe"].every((bin) => spawnSync(bin, ["-version"]).status === 0);

describe("account-free editor demo", () => {
  const root = mkdtempSync(join(tmpdir(), "oneclip-demo-"));
  const cfg = config({ ONECLIP_DATA_DIR: root, ONECLIP_CLIPS_DIR: join(root, "clips") });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("cleans up a failed generation without queuing work", async () => {
    await expect(createDemo({ ...cfg, ffmpeg: join(root, "missing") })).rejects.toThrow();
    expect(readdirSync(cfg.projectsDir)).toEqual([]);
    expect(existsSync(cfg.dbPath)).toBe(false);
  });

  it.skipIf(!hasTools)("opens straight into a ready timeline with local media and no analysis jobs", async () => {
    const db = openDb(":memory:");
    const id = await createDemo(cfg, db);
    const project = await db.select().from(schema.projects).get();
    expect(project).toMatchObject({ id, status: "ready", settings: { planner: "template", vision: "off" },
      sourceInfo: { hasAudio: true, videoCodec: "h264" } });
    expect((project?.sourceInfo as { duration: number }).duration).toBeCloseTo(18, 1);
    expect(await db.select().from(schema.jobs).all()).toEqual([]);
    const clip = await db.select().from(schema.clips).get();
    expect(clip?.projectId).toBe(id);
    const plan = EditPlanSchema.parse(clip?.plan);
    expect(plan.cuts).toHaveLength(6);
    expect(plan.captions.length).toBeGreaterThan(0);
    expect(readdirSync(join(cfg.projectsDir, id, "frames"))).toHaveLength(plan.cuts.length);
  }, 150_000);
});
