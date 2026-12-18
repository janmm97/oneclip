import { config, discoverCliAgents } from "@oneclip/core";
import { guard, json } from "@/lib/server";

// Overlapping picker mounts can share a scan. A later refresh always checks again.
let scan: ReturnType<typeof discoverCliAgents> | undefined;

export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  scan ??= discoverCliAgents(config()).finally(() => { scan = undefined; });
  return json(await scan);
}
