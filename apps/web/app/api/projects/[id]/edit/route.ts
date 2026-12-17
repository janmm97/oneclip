import { applyManualEdit, editPlanners, EditPlanSchema, enqueue, ManualEditSchema, ProjectSettingsSchema, queueRenders, schema } from "@oneclip/core";
import { and, eq, inArray } from "drizzle-orm";
import { app, guard, isId, json } from "@/lib/server";

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

/** Which agents a chat edit on this project will ask, in order (the chat shows the first). Empty: built-in rules only. */
export async function GET(req: Request, { params }: Ctx) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  const { db, cfg } = app();
  const project = isId(id) ? await db.select().from(schema.projects).where(eq(schema.projects.id, id)).get() : undefined;
  if (!project) return json({ error: "No such project." }, 404);
  const settings = ProjectSettingsSchema.parse(project.settings);
  return json({ agents: (await editPlanners(settings.planner, cfg, undefined, settings.agentModel)).map((p) => p.name), aiOff: settings.planner === "template" });
}

/** Queue a chat edit on one clip: `{ clipId, instruction }`. The worker revises the plan and renders a new preview. */
export async function POST(req: Request, { params }: Ctx) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { clipId?: unknown; instruction?: unknown };
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  if (!instruction) return json({ error: "Type what to change." }, 400);
  if (instruction.length > 500) return json({ error: "Keep it under 500 characters." }, 400);
  const { db } = app();
  const clipId = typeof body.clipId === "string" ? body.clipId : "";
  const clip = isId(id) && clipId ? await db.select().from(schema.clips).where(and(eq(schema.clips.id, clipId), eq(schema.clips.projectId, id))).get() : undefined;
  if (!clip) return json({ error: "No such clip." }, 404);
  if (!clip.plan) return json({ error: "This clip has no edit yet: wait for analysis to finish." }, 409);
  return json({ jobId: await enqueue(db, { projectId: id, kind: "edit", clipId, instruction }) }, 202);
}

/** Save a hand edit from the editor: `{ clipId, edit }` (see ManualEditSchema). Applies it, stores the plan and renders a new preview. */
export async function PATCH(req: Request, { params }: Ctx) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { clipId?: unknown; edit?: unknown };
  const { db } = app();
  const clipId = typeof body.clipId === "string" ? body.clipId : "";
  const clip = isId(id) && clipId ? await db.select().from(schema.clips).where(and(eq(schema.clips.id, clipId), eq(schema.clips.projectId, id))).get() : undefined;
  if (!clip) return json({ error: "No such clip." }, 404);
  if (!clip.plan) return json({ error: "This clip has no edit yet: wait for analysis to finish." }, 409);
  // A chat edit that is still running would overwrite this save with a plan built from the old one (or the reverse).
  const busy = await db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(and(eq(schema.jobs.clipId, clip.id), eq(schema.jobs.kind, "edit"), inArray(schema.jobs.status, ["queued", "running"])))
    .get();
  if (busy) return json({ error: "A chat edit on this clip is still running: save your changes when it finishes." }, 409);
  const edit = ManualEditSchema.safeParse(body.edit);
  if (!edit.success) return json({ error: "That edit isn't valid." }, 400);
  let plan;
  try {
    plan = applyManualEdit(EditPlanSchema.parse(clip.plan), edit.data);
  } catch (e) {
    return json({ error: e instanceof Error && e.name !== "ZodError" ? e.message : "That edit isn't valid." }, 400);
  }
  await db.update(schema.clips).set({ plan }).where(eq(schema.clips.id, clip.id));
  return json({ plan, jobs: await queueRenders(db, id, "preview", clip.id) }, 202);
}
