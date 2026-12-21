import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { jobs, projects } from "../db/schema.ts";
import { probe } from "../media/ffmpeg.ts";
import { projectDir, type PipelineDeps } from "./pipeline.ts";
import { ProjectSettingsSchema, UPLOAD_EXTENSIONS, UPLOAD_LIMIT } from "./settings.ts";

/** The name is display text only. Never accept an upload destination from the browser. */
export async function uploadProject({ cfg, db }: Pick<PipelineDeps, "cfg" | "db">, request: Request) {
  if (request.headers.get("x-oneclip-authorized") !== "true") throw new Error("Confirm you have permission to use this video.");
  const title = decodeURIComponent(request.headers.get("x-oneclip-name") ?? "").split(/[\\/]/).pop()?.trim() ?? "";
  const ext = extname(title).toLowerCase();
  if (!UPLOAD_EXTENSIONS.includes(ext)) throw new Error("Choose an MP4, MOV, M4V, WebM, MKV or AVI video.");
  const size = Number(request.headers.get("content-length"));
  if (!request.body || !Number.isSafeInteger(size) || size <= 0 || size > UPLOAD_LIMIT) throw new Error("Choose a non-empty video up to 8 GB.");
  const settings = ProjectSettingsSchema.parse(JSON.parse(decodeURIComponent(request.headers.get("x-oneclip-settings") ?? "{}")));
  const id = randomUUID();
  const dir = projectDir(cfg, id);
  const sourcePath = join(dir, "upload" + ext);
  await mkdir(dir);
  try {
    let bytes = 0;
    await pipeline(
      Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]),
      async function* (chunks) {
        for await (const chunk of chunks) {
          bytes += chunk.length;
          if (bytes > size) throw new Error("Video exceeds the declared size.");
          yield chunk;
        }
      },
      createWriteStream(sourcePath, { flags: "wx" }),
    );
    if (bytes !== size) throw new Error("The upload was interrupted. Try again.");
    // Reject playlists and disguised non-video files before handing anything to the worker.
    const info = await probe(cfg.ffprobe, sourcePath, true).catch(() => undefined);
    if (!info?.width || !info.height || !Number.isFinite(info.duration) || info.duration <= 0)
      throw new Error("Cannot read this video. Check the file format and duration.");
    await db.transaction(async (tx) => {
      await tx.insert(projects).values({ id, title: title.slice(0, 200), sourcePath, settings, status: "queued" });
      await tx.insert(jobs).values({ id: randomUUID(), projectId: id, kind: "analyze", status: "queued", message: "Waiting to start" });
    });
    return { projectId: id };
  } catch (error) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}
