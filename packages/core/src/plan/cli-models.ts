import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_MODELS, CODEX_MODEL, OPENCODE_MODEL } from "../pipeline/settings.ts";
import { runProcess } from "../proc.ts";
import { openCodeServerArgs, type PlannerCfg } from "./planners.ts";

export type CliModel = { id: string; label: string };

/** Use the newest visible version of each family, keeping the exact CLI ID for saved projects. */
export function codexModels(output: string): CliModel[] {
  const catalog = JSON.parse(output) as { models: { slug: string; visibility?: string }[] };
  const ids = catalog.models
    .filter((m) => (!m.visibility || m.visibility === "list") && typeof m.slug === "string" && m.slug.length <= 64 && CODEX_MODEL.test(m.slug))
    .map((m) => m.slug)
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  return ["Astra", "Sol"].flatMap((label) => {
    const id = ids.find((slug) => slug.endsWith("-" + label.toLowerCase()));
    return id ? [{ id, label }] : [];
  });
}

export function openCodeModels(output: string): CliModel[] {
  const ids = output.split(/\r?\n/).map((line) => line.trim()).filter((id) => id.length <= 160 && OPENCODE_MODEL.test(id));
  return [...new Set(ids)].map((id) => ({ id, label: id }));
}

/** Run the user's CLI in an empty directory, just as the planner does. Never return raw CLI diagnostics. */
export async function discoverCliModels(agent: "claude-code" | "codex" | "opencode", cfg: PlannerCfg): Promise<CliModel[]> {
  if (agent === "claude-code") return CLAUDE_MODELS.map((id) => ({ id, label: id[0]!.toUpperCase() + id.slice(1) }));
  const cwd = await mkdtemp(join(tmpdir(), "oneclip-models-"));
  try {
    const codex = agent === "codex";
    const result = await runProcess(codex ? cfg.codexBin : cfg.opencodeBin, codex ? ["debug", "models"] : ["models", ...(await openCodeServerArgs(cfg.opencodeBin))], { cwd, timeoutMs: 20_000 });
    if (result.code !== 0) throw new Error("Model discovery failed.");
    return codex ? codexModels(result.stdout) : openCodeModels(result.stdout);
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
