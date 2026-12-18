import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { probe, runProcess, schema } from "@oneclip/core";
import { eq } from "drizzle-orm";
import { brollAssets, brollDir } from "@/lib/broll";
import { streamFile } from "@/lib/media";
import { app, guard, isId, json } from "@/lib/server";

type Context = { params: Promise<{ id: string }> };
async function project(id: string) {
  return isId(id) && await app().db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.id, id)).get();
}

export async function GET(req: Request, { params }: Context) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  if (!await project(id)) return json({ error: "No such project." }, 404);
  const asset = new URL(req.url).searchParams.get("asset");
  if (!asset) return json(await brollAssets(id));
  if (!isId(asset)) return json({ error: "Invalid asset." }, 400);
  return streamFile(req, join(brollDir(id), asset + ".mp4"));
}

// Raw file body keeps large imports out of multipart buffers. Only a silent, browser-ready copy is retained.
export async function POST(req: Request, { params }: Context) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  if (!await project(id)) return json({ error: "No such project." }, 404);
  const name = new URL(req.url).searchParams.get("name")?.split(/[\\/]/).pop() ?? "";
  const format = /\.(mp4|m4v|mov)$/i.test(name) ? "mov" : /\.(webm|mkv)$/i.test(name) ? "matroska" : "";
  const bytes = Number(req.headers.get("content-length"));
  if (!format || !req.body || !bytes || bytes > 512 * 1024 ** 2) return json({ error: "Choose an MP4, MOV, M4V, WebM or MKV video up to 512 MB." }, 400);
  const { cfg } = app();
  const temp = await mkdtemp(join(cfg.dataDir, "broll-"));
  const input = join(temp, "upload");
  const output = join(temp, "video.mp4");
  try {
    await pipeline(Readable.fromWeb(req.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(input));
    const result = await runProcess(cfg.ffmpeg, [
      "-v", "error", "-nostdin", "-protocol_whitelist", "file", "-f", format, "-i", input,
      "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1", "-t", "600",
      "-vf", "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
      "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-movflags", "+faststart", output,
    ], { timeoutMs: 600_000 });
    if (result.code !== 0) throw new Error();
    const { duration } = await probe(cfg.ffprobe, output);
    if (!Number.isFinite(duration) || duration < 0.1) throw new Error();
    const dir = brollDir(id);
    if (!await project(id) || !existsSync(join(cfg.projectsDir, id))) return json({ error: "Project no longer exists." }, 404);
    if (!existsSync(dir)) mkdirSync(dir);
    const asset = { id: randomUUID(), name: name.slice(0, 160), duration };
    const video = join(dir, asset.id + ".mp4");
    renameSync(output, video);
    try {
      writeFileSync(join(dir, asset.id + ".json"), JSON.stringify(asset), { flag: "wx" });
    } catch (e) {
      rmSync(video, { force: true });
      throw e;
    }
    return json(asset, 201);
  } catch {
    return json({ error: "Could not import the video. Check the file format and available disk space." }, 400);
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
