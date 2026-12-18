import { afterEach, expect, it, vi } from "vitest";
import { ASTRA_LATEST, discoverModels, latestAstra, ModelClient, OneClient, PlannerSchema, ProjectSettingsSchema, createDeps, config, openDb } from "@oneclip/core";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("resolves Astra using version numbers and excludes previews and snapshots", async () => {
  expect(latestAstra(["gpt-6.9-astra", "gpt-6.10-astra", "gpt-7-astra-preview", "gpt-8-astra-2026-12-11"])).toBe("gpt-6.10-astra");
  expect(() => latestAstra(["gpt-6-luna"])).toThrow(/Astra/);
  vi.stubEnv("OPENAI_API_KEY", "").stubEnv("OPENROUTER_API_KEY", "");
  const one = new OneClient();
  const chat = vi.spyOn(one, "openRouterChat").mockResolvedValue({ model: "astra", content: "ok" });
  await new ModelClient("astra", one).complete("system", "input");
  expect(chat.mock.calls[0]?.[0].models).toEqual([ASTRA_LATEST]);
});

it("routes Meta and local models to the selected provider without sharing API keys", async () => {
  vi.stubEnv("META_API_KEY", "test-only").stubEnv("ONECLIP_MODEL_URL", "");
  const http = vi.fn(async (url: string, init: RequestInit) => Response.json(init.method === "GET"
    ? { data: [{ id: "model:latest" }, { id: "embed-test" }] }
    : { choices: [{ message: { content: "ok" } }] }));
  vi.stubGlobal("fetch", http);
  const models = await discoverModels();
  expect(models).toEqual([["ollama:model:latest", "Ollama · model:latest"], ["lmstudio:model:latest", "LM Studio · model:latest"]]);
  const one = new OneClient();
  await new ModelClient("muse", one).complete("system", "user");
  expect(http.mock.calls[2]?.[0]).toBe("https://api.meta.ai/v1/chat/completions");
  expect(http.mock.calls[2]?.[1].body).toContain("muse-wonder-1.0");
  await new ModelClient(PlannerSchema.parse("ollama:model:latest"), one).complete("system", "user");
  expect(http.mock.calls[3]?.[0]).toBe("http://127.0.0.1:11434/v1/chat/completions");
  expect(JSON.stringify(http.mock.calls[3])).not.toContain("test-only");
  expect(PlannerSchema.safeParse("https://example.org").success).toBe(false);
});

it("uses local models for scoring, planning, chat and opt-in vision", async () => {
  const deps = createDeps(openDb(":memory:"), config());
  const s = ProjectSettingsSchema.parse({ planner: "lmstudio:demo" });
  const name = "LM Studio · demo";
  expect((await deps.planner(s)).name).toBe(name);
  expect((await deps.editPlanners?.(s))?.[0]?.name).toBe(name);
  expect((await deps.describer?.(s))?.name).toBe(name);
  expect((await deps.reviewer?.(s))?.name).toBe(name);
  expect(await deps.reviewer?.({ ...s, vision: "off" })).toBeUndefined();
  expect(deps.evaluator({ get: async () => undefined, set: async () => {} }, s).name).toBe(name);
});
