import { signInToYouTube, signOutOfYouTube, youtubeLoginStatus } from "@oneclip/core";
import { app, errorText, guard, json } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Where the sign-in window is up to. Kept on globalThis so a Next dev hot reload doesn't lose it. */
type Flow = { state: "idle" | "waiting"; error?: string };
const g = globalThis as unknown as { __oneclipYouTubeLogin?: Flow };
const flow = (): Flow => (g.__oneclipYouTubeLogin ??= { state: "idle" });

function status() {
  return { ...youtubeLoginStatus(app().cfg), ...flow() };
}

/** GET: signed in or not, and whether the sign-in window is open. */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  return json(status());
}

/**
 * POST {action: "sign-in"}: opens YouTube's sign-in page in its own browser window and, once
 * you close it, saves the cookies for yt-dlp (poll GET). POST {action: "sign-out"}: forgets them.
 */
export async function POST(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  try {
    const { action } = (await req.json()) as { action?: unknown };
    const f = flow();
    if (action === "sign-out") {
      signOutOfYouTube(app().cfg);
      f.error = undefined;
      return json(status());
    }
    if (action !== "sign-in") return json({ error: "Unknown action." }, 400);
    if (f.state !== "waiting") {
      f.state = "waiting";
      f.error = undefined;
      signInToYouTube(app().cfg)
        .then((r) => {
          if (!r.signedIn) f.error = "The window closed before YouTube saw a sign-in. Try again and sign in before closing it.";
        })
        .catch((e) => (f.error = errorText(e)))
        .finally(() => (f.state = "idle"));
    }
    return json(status());
  } catch (e) {
    return json({ error: errorText(e) }, 400);
  }
}
