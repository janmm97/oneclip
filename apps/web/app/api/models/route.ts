import { discoverModels } from "@oneclip/core";
import { guard, json } from "@/lib/server";

export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  try {
    return json({
      models: await discoverModels(),
      meta: !!process.env.META_API_KEY,
      astra: process.env.OPENAI_API_KEY ? "OpenAI" : process.env.OPENROUTER_API_KEY ? "OpenRouter" : "OpenRouter via One",
    });
  } catch {
    return json({ error: "Check ONECLIP_MODEL_URL in the server environment." }, 400);
  }
}
