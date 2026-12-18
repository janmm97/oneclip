import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { clipFolder, config, deleteProject, fileFingerprint, openDb, projectDir, schema } from "@oneclip/core";

it("deletes only the chosen project's work, exports, caches and related records, preserving shared source files", async () => {
  const root = mkdtempSync(join(tmpdir(), "oneclip-delete-"));
  const cfg = config({ ONECLIP_DATA_DIR: root, ONECLIP_CLIPS_DIR: join(root, "exports") });
  const db = openDb(cfg.dbPath);
  const sourcePath = join(root, "original.mp4");
  writeFileSync(sourcePath, "external");
  const make = async () => {
    const p = { id: randomUUID(), title: "Same title", sourcePath, settings: {} };
    await db.insert(schema.projects).values(p);
    const projectId = p.id;
    const clipId = randomUUID();
    await db.insert(schema.clips).values({ id: clipId, projectId, rank: 1, candidate: {}, evaluation: {} });
    await db.insert(schema.jobs).values({ id: randomUUID(), projectId, kind: "edit", status: "queued" });
    await db.insert(schema.feedback).values({ projectId, clipId, rating: "good" });
    await db.insert(schema.renders).values({ id: randomUUID(), projectId, clipId, quality: "final", renderer: "ffmpeg", path: sourcePath, status: "done" });
    await db.insert(schema.projectScores).values({ projectId, key: "score" });
    for (const folder of [clipFolder(cfg, p), projectDir(cfg, p.id)]) {
      mkdirSync(join(folder, "sub"), { recursive: true });
      writeFileSync(join(folder, "sub", "sample.mp4"), "copy");
    }
    return p;
  };
  const a = await make();
  const b = await make();
  await db.insert(schema.transcripts).values({ cacheKey: fileFingerprint(sourcePath) + ":test", data: {}, model: "x", engine: "test" });
  await db.insert(schema.jevCache).values({ key: "score", data: {} });
  expect(deleteProject(cfg, "../exports")).toBe(false);
  await db.update(schema.jobs).set({ status: "running" }).where(eq(schema.jobs.projectId, a.id));
  expect(() => deleteProject(cfg, a.id)).toThrow(/running/);
  expect(existsSync(projectDir(cfg, a.id))).toBe(true);
  await db.update(schema.jobs).set({ status: "done" }).where(eq(schema.jobs.projectId, a.id));
  expect(deleteProject(cfg, a.id)).toBe(true);
  expect(deleteProject(cfg, a.id)).toBe(false);
  for (const table of [schema.projects, schema.jobs, schema.feedback, schema.clips, schema.renders, schema.jevCache, schema.transcripts, schema.projectScores])
    expect(await db.select().from(table).all()).toHaveLength(1);
  expect(existsSync(projectDir(cfg, a.id))).toBe(false);
  expect(existsSync(clipFolder(cfg, a))).toBe(false);
  expect(existsSync(clipFolder(cfg, b))).toBe(true);
  expect(deleteProject(cfg, b.id)).toBe(true);
  expect(existsSync(sourcePath)).toBe(true);
  expect(await db.select().from(schema.transcripts).all()).toHaveLength(0);
  expect(await db.select().from(schema.jevCache).all()).toHaveLength(0);
});
