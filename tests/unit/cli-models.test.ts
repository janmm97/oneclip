import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  codexModels, config, createDeps, discoverCliModels, editPlanners, openCodeModels, openDb, pickPlanner,
  PlannerSchema, ProjectSettingsSchema, TemplatePlanner, type PlanInput,
} from "@oneclip/core";
import { runProcess } from "../../packages/core/src/proc.ts";

vi.mock("../../packages/core/src/proc.ts", async (load) => ({
  ...await load<typeof import("../../packages/core/src/proc.ts")>(), runProcess: vi.fn(),
}));

const cfg = config({ CLAUDE_BIN: "my-claude", CODEX_BIN: "my-codex", OPENCODE_BIN: "my-opencode" });
const run = vi.mocked(runProcess);
beforeEach(() => { run.mockReset(); });

describe("CLI model catalogs", () => {
  it("uses the three Claude aliases without invoking the agent", async () => {
    expect((await discoverCliModels("claude-code", cfg)).map((m) => m.id)).toEqual(["fable", "opus", "sonnet"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("picks the latest visible Codex version per family and excludes hidden or unrelated models", () => {
    const models = ["gpt-6.2-astra", "gpt-6.10-astra", "gpt-6-sol", "gpt-7-sol-preview", "gpt-7-luna"].map((slug) => ({ slug }));
    expect(codexModels(JSON.stringify({ models: [...models, { slug: "gpt-8-sol", visibility: "hide" }] }))).toEqual([
      { id: "gpt-6.10-astra", label: "Astra" }, { id: "gpt-6-sol", label: "Sol" },
    ]);
  });

  it("lists only OpenCode provider/model IDs and refreshes when the account changes", async () => {
    expect(openCodeModels("warning: no connection\r\nprovider/org/name:free\r\nprovider/org/name:free\r\n")).toEqual([
      { id: "provider/org/name:free", label: "provider/org/name:free" },
    ]);
    const replies = ["one/model", "two/model"];
    run.mockImplementation(async (_bin, args) => ({ code: 0, stdout: args[0] === "--version" ? "1.19.6" : replies.shift()!, stderr: "" }));
    expect((await discoverCliModels("opencode", cfg))[0]?.id).toBe("one/model");
    expect((await discoverCliModels("opencode", cfg))[0]?.id).toBe("two/model");
    expect(run).toHaveBeenCalledWith("my-opencode", ["models"], expect.anything());
  });

  it("does not expose CLI diagnostics on a failed catalog request", async () => {
    run.mockResolvedValue({ code: 1, stdout: "", stderr: "sensitive output" });
    await expect(discoverCliModels("codex", cfg)).rejects.toThrow(/^Model discovery failed\.$/);
    expect(run).toHaveBeenCalledWith("my-codex", ["debug", "models"], expect.anything());
  });
});

describe("OpenCode background service", () => {
  const input: PlanInput = {
    candidate: { id: "c", videoId: "v", start: 0, end: 15, duration: 15, openingText: "", transcript: "", precedingContext: "", followingContext: "" },
    words: [], style: {},
  };

  // 2.x hands work to a shared service that never sees our locked-down agent; 1.x exits on the unknown flag.
  it.each([
    ["opencode v2.6.7", ["--standalone"]],
    ["opencode v10.0.0", ["--standalone"]],
    ["1.19.6", []],
    ["unknown", []],
  ])("with version %j adds %j to plans, chat edits and the model list", async (version, flag) => {
    const draft = await new TemplatePlanner().plan(input);
    run.mockImplementation(async (_bin, args) => ({
      code: 0, stdout: args[0] === "--version" ? version : args[0] === "models" ? "a/b" : JSON.stringify(draft), stderr: "",
    }));
    await (await pickPlanner("opencode:a/b", cfg)).plan(input);
    await (await editPlanners("opencode:a/b", cfg))[0]!.plan({ ...input, revision: { instruction: "Change the title", current: draft } });
    await discoverCliModels("opencode", cfg);
    const runArgs = ["run", ...flag, "--agent", "oneclip-planner", "--model", "a/b"];
    expect(run.mock.calls.map(([, args]) => args).filter((args) => args[0] !== "--version")).toEqual([runArgs, runArgs, ["models", ...flag]]);
  });
});

describe("project model selection", () => {
  it("rejects invalid model IDs and keeps existing projects readable", () => {
    for (const id of ["codex:sol", "codex:gpt-7-luna", "claude-code:astra", "opencode:--flag", "opencode:a/b\n--flag", "opencode:a/" + "x".repeat(160)])
      expect(PlannerSchema.safeParse(id).success).toBe(false);
    for (const id of ["auto", "codex", "claude-code", "opencode", "astra", "ollama:local:latest"])
      expect(PlannerSchema.parse(id)).toBe(id);
  });

  it.each([
    ["claude-code", "sonnet", "my-claude"], ["codex", "gpt-6.3-astra", "my-codex"], ["codex", "gpt-6.2-sol", "my-codex"],
    ["opencode", "provider/org/model:free", "my-opencode"],
  ])("passes the saved %s model %s to both planning and chat", async (agent, model, bin) => {
    const { planner } = ProjectSettingsSchema.parse({ planner: agent + ":" + model });
    const input: PlanInput = {
      candidate: { id: "c", videoId: "v", start: 0, end: 15, duration: 15, openingText: "", transcript: "", precedingContext: "", followingContext: "" },
      words: [], style: {},
    };
    const draft = await new TemplatePlanner().plan(input);
    run.mockResolvedValue({ code: 0, stdout: JSON.stringify(agent === "claude-code" ? { structured_output: draft } : draft), stderr: "" });
    await (await pickPlanner(planner, cfg)).plan(input);
    const chat = await editPlanners(planner, cfg);
    expect(chat).toHaveLength(1);
    await chat[0]!.plan({ ...input, revision: { instruction: "Change the title", current: draft } });
    const calls = run.mock.calls.filter(([, args]) => !args.includes("--version"));
    expect(calls).toHaveLength(2);
    for (const [command, args] of calls) {
      expect(command).toBe(bin);
      expect(args[args.indexOf("--model") + 1]).toBe(model);
    }
  });

  it("uses the chosen Claude model for enabled vision tasks only", async () => {
    const deps = createDeps(openDb(":memory:"), cfg);
    const settings = ProjectSettingsSchema.parse({ planner: "claude-code:opus" });
    run.mockResolvedValue({ code: 0, stdout: "", stderr: "" });
    expect(await deps.describer?.(settings)).toMatchObject({ opts: { model: "opus" } });
    expect(await deps.reviewer?.(settings)).toMatchObject({ opts: { model: "opus" } });
    expect(await deps.describer?.({ ...settings, vision: "off" })).toBeUndefined();
    expect(await deps.reviewer?.({ ...settings, planner: "codex:gpt-6-sol" })).toBeUndefined();
  });
});
