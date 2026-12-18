import { config, discoverCliModels } from "@oneclip/core";
import { guard, json } from "@/lib/server";

export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const agent = new URL(req.url).searchParams.get("agent");
  if (agent !== "claude-code" && agent !== "codex" && agent !== "opencode")
    return json({ error: "Unknown CLI agent." }, 400);
  try {
    return json({ models: await discoverCliModels(agent, config()) });
  } catch {
    return json({ error: "Couldn’t list models. Check your CLI version and sign-in, then refresh." }, 502);
  }
}
