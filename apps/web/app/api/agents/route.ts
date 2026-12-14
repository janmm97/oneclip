import { detectAgents } from "@oneclip/core";
import { app, errorText, guard, json } from "@/lib/server";

export const dynamic = "force-dynamic";

// Detection starts up to four CLIs (Codex and OpenCode list their models, up to 20 s each), so a page load must not repeat it.
const TTL_MS = 60_000;
let cache: { at: number; agents: { id: string; ok: boolean; models: { id: string; label: string }[] }[] } | undefined;

/** The AI helpers installed on this computer and the models each one offers, for the model picker. */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  try {
    if (!cache || Date.now() - cache.at > TTL_MS) {
      const agents = await detectAgents(app().cfg);
      cache = { at: Date.now(), agents: agents.map(({ id, ok, models }) => ({ id, ok, models })) };
    }
    return json({ agents: cache.agents });
  } catch (e) {
    return json({ error: errorText(e) }, 500);
  }
}
