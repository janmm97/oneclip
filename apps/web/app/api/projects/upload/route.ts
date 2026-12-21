import { uploadProject } from "@oneclip/core";
import { app, errorText, guard, json } from "@/lib/server";

export async function POST(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  try {
    return json(await uploadProject(app(), req), 201);
  } catch (e) {
    return json({ error: errorText(e) }, 400);
  }
}
