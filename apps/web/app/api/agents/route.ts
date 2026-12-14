import { detectAgents } from "@oneclip/core";
import { app, errorText, guard, json } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The AI helpers installed on this computer and the models each one offers, for the model picker. */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  try {
    const agents = await detectAgents(app().cfg);
    return json({ agents: agents.map(({ id, ok, models }) => ({ id, ok, models })) });
  } catch (e) {
    return json({ error: errorText(e) }, 500);
  }
}
