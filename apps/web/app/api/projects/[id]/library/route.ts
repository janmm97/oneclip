import { join } from "node:path";
import { schema } from "@oneclip/core";
import { eq } from "drizzle-orm";
import { sourceShots } from "@/lib/library";
import { streamFile } from "@/lib/media";
import { app, guard, isId, json } from "@/lib/server";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  const { db, cfg } = app();
  const project = isId(id) && await db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
  if (!project) return json({ error: "No such project." }, 404);
  const frame = new URL(req.url).searchParams.get("frame");
  if (frame === null) return json(await sourceShots(id, project.sourceInfo));
  if (!/^\d{1,4}$/.test(frame)) return json({ error: "Invalid frame." }, 400);
  return streamFile(req, join(cfg.projectsDir, id, "frames", frame.padStart(4, "0") + ".jpg"));
}
