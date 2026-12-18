import { readFile } from "node:fs/promises";
import type { OneClient, ChatPart } from "../one/client.ts";
import type { ProjectSettings } from "../pipeline/settings.ts";

export const ASTRA_LATEST = "~openai/gpt-astra-latest";
export function latestAstra(ids: string[]) {
  const best = ids.filter((m) => /^gpt-\d+(?:\.\d+)*-astra$/.test(m))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
  if (!best) throw new Error("No GPT Astra model is available to this OpenAI project.");
  return best;
}

type Endpoint = { name: string; base: string; key?: string; model?: string };
type Frame = { at: number; path: string };
type Choice = ProjectSettings["planner"];

function servers(): Record<string, Endpoint> {
  const { ONECLIP_MODEL_URL: base, ONECLIP_MODEL_KEY: key, ONECLIP_MODEL_ID: model } = process.env;
  const endpoints: Record<string, Endpoint> = {
    ollama: { name: "Ollama", base: "http://127.0.0.1:11434/v1" },
    lmstudio: { name: "LM Studio", base: "http://127.0.0.1:1234/v1", key: process.env.LM_STUDIO_API_TOKEN },
  };
  if (base) {
    const url = new URL(base);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
      throw new Error("ONECLIP_MODEL_URL must use HTTPS or a local server.");
    endpoints.compatible = { name: "Custom", base: base.replace(/\/+$/, ""), key, model };
  }
  return endpoints;
}

async function request(endpoint: Endpoint, path: string, body?: unknown, timeout = 240_000) {
  const result = await fetch(endpoint.base + path, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: { "Content-Type": "application/json", ...(endpoint.key ? { Authorization: "Bearer " + endpoint.key } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!result.ok) throw new Error(`${endpoint.name} returned HTTP ${result.status}. Check model access and credentials.`);
  return result.json();
}

async function list(endpoint: Endpoint, timeout = 1800): Promise<string[]> {
  const { data } = await request(endpoint, "/models", undefined, timeout);
  return data.map((item: { id: string }) => item.id).filter((id: unknown) => typeof id === "string" && id.length <= 160 && !/embed|rerank/i.test(id));
}

export async function discoverModels() {
  return (await Promise.all(Object.entries(servers()).map(async ([key, server]) => {
    const ids = server.model ? [server.model] : await list(server).catch(() => []);
    return ids.map((id) => [key + ":" + id, server.name + " · " + id] as const);
  }))).flat();
}

export function isModel(choice: string) {
  return choice === "astra" || choice === "muse" || /^(ollama|lmstudio|compatible):/.test(choice);
}

/** Transport and credentials are server-owned. The browser only selects a provider and model ID. */
export class ModelClient {
  readonly name: string;
  readonly endpoint?: Endpoint;
  private readonly responses: boolean;
  private readonly model: string;

  constructor(readonly choice: Choice, private one: OneClient) {
    this.responses = choice === "astra" && !!process.env.OPENAI_API_KEY;
    if (choice === "astra") {
      this.name = "GPT Astra · Latest";
      this.model = ASTRA_LATEST;
      if (this.responses) this.endpoint = { name: "OpenAI", base: "https://api.openai.com/v1", key: process.env.OPENAI_API_KEY };
      else if (process.env.OPENROUTER_API_KEY) this.endpoint = { name: "OpenRouter", base: "https://openrouter.ai/api/v1", key: process.env.OPENROUTER_API_KEY };
    } else if (choice === "muse") {
      this.name = "Muse Wonder";
      this.model = "muse-wonder-1.0";
      this.endpoint = { name: "Meta", base: "https://api.meta.ai/v1", key: process.env.META_API_KEY };
    } else {
      const colon = choice.indexOf(":");
      this.model = choice.slice(colon + 1);
      this.endpoint = servers()[choice.slice(0, colon)];
      if (!this.endpoint) throw new Error("Configure ONECLIP_MODEL_URL for this model.");
      this.name = (this.endpoint.name + " · " + this.model).slice(0, 60);
    }
  }

  async available() {
    try {
      if (this.choice === "muse" && !this.endpoint?.key) throw new Error("Set META_API_KEY to use Muse Wonder.");
      if (!this.endpoint) await this.one.findOpenRouterConnection();
      return { ok: true, detail: this.name };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }

  async complete(system: string, text: string, frames: Frame[] = []): Promise<string> {
    if (this.choice === "muse" && !this.endpoint?.key) throw new Error("Set META_API_KEY to use Muse Wonder.");
    const pictures = await Promise.all(frames.map(async (f) => "data:image/jpeg;base64," + (await readFile(f.path)).toString("base64")));
    const prompt = frames.length ? text + "\nImage times in order (s): " + frames.map((f) => f.at.toFixed(2)).join(", ") : text;
    if (this.responses && this.endpoint) {
      const model = latestAstra(await list(this.endpoint, 20_000));
      const result = await request(this.endpoint, "/responses", {
        model, store: false, instructions: system,
        input: [{ role: "user", content: [{ type: "input_text", text: prompt }, ...pictures.map((image_url) => ({ type: "input_image", image_url }))] }],
      });
      const output = result.output?.find((part: { type: string }) => part.type === "message");
      const response = output?.content?.find((part: { type: string }) => part.type === "output_text")?.text;
      if (typeof response !== "string") throw new Error("Astra returned no text.");
      return response;
    }
    const content: ChatPart[] = [{ type: "text", text: prompt }, ...pictures.map((url): ChatPart => ({ type: "image_url", image_url: { url } }))];
    const messages = [{ role: "system" as const, content: system }, { role: "user" as const, content: pictures.length ? content : prompt }];
    if (!this.endpoint) return (await this.one.openRouterChat({ models: [ASTRA_LATEST], messages })).content;
    const reply = await request(this.endpoint, "/chat/completions", { model: this.model, messages, stream: false });
    const response = reply.choices?.[0]?.message?.content;
    if (typeof response !== "string" || !response) throw new Error(this.name + " returned no text.");
    return response.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  }
}
