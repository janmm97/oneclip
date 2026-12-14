import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { agentModels, DRAFT_JSON_SCHEMA, editPlanners, parseCodexModels, parseOpencodeModels, pickPlanner, ProjectSettingsSchema, resolveCommand, shimTarget } from "@oneclip/core";

const dir = mkdtempSync(join(tmpdir(), "oneclip-agents-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// The npm shim Windows installs for `npm i -g @openai/codex` (trimmed).
const NPM_SHIM = `@ECHO off\r\nSETLOCAL\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n`;

describe("shimTarget", () => {
  it("finds the script an npm .cmd shim runs", () => {
    expect(shimTarget(join(dir, "codex.cmd"), NPM_SHIM)).toBe(join(dir, "node_modules", "@openai", "codex", "bin", "codex.js"));
  });
  it("finds a native .exe an npm shim runs (newer Claude Code), not the local-node check before it", () => {
    const shim = `IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n`;
    expect(shimTarget(join(dir, "claude.cmd"), shim)).toBe(join(dir, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"));
  });
  it("returns nothing for a shim with no target", () => {
    expect(shimTarget(join(dir, "x.cmd"), "@echo off")).toBeUndefined();
  });
});

describe.runIf(process.platform === "win32")("resolveCommand on Windows", () => {
  const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD", USERPROFILE: dir, APPDATA: dir, LOCALAPPDATA: dir };
  writeFileSync(join(dir, "codex.cmd"), NPM_SHIM);
  writeFileSync(join(dir, "codex"), "#!/bin/sh\n"); // the extensionless POSIX shim npm also writes: not runnable on Windows
  writeFileSync(join(dir, "claude.exe"), "");
  const js = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
  mkdirSync(dirname(js), { recursive: true });
  writeFileSync(js, "");

  it("runs an npm .cmd shim's script with this Node, so spawn without a shell works", () => {
    expect(resolveCommand("codex", env, "win32")).toEqual({ cmd: process.execPath, pre: [js] });
  });
  it("finds an .exe on PATH", () => {
    const r = resolveCommand("claude", env, "win32");
    expect(r?.cmd.toLowerCase()).toBe(join(dir, "claude.exe").toLowerCase());
    expect(r?.pre).toEqual([]);
  });
  it("returns null when the command isn't installed", () => {
    expect(resolveCommand("opencode-missing", env, "win32")).toBeNull();
  });
});

describe("DRAFT_JSON_SCHEMA", () => {
  it("has no 2020-12 $schema line (Claude Code's --json-schema rejects it and every chat edit failed)", () => {
    const s = JSON.parse(DRAFT_JSON_SCHEMA) as Record<string, unknown>;
    expect(s.$schema).toBeUndefined();
    expect(s.type).toBe("object");
  });
});

describe("editPlanners", () => {
  const cfg = { claudeBin: "oneclip-no-such-claude", codexBin: "oneclip-no-such-codex", opencodeBin: "oneclip-no-such-opencode", openrouterModels: [] };
  it("asks nobody when AI is off", async () => {
    expect(await editPlanners("template", cfg)).toEqual([]);
  });
  it("skips agents that aren't installed", async () => {
    const one = { findOpenRouterConnection: async () => { throw new Error("none"); } } as never;
    expect((await editPlanners("codex", cfg, one)).map((p) => p.name)).toEqual([]);
  });
  it("asks only the picked agent, never another one", async () => {
    const one = { findOpenRouterConnection: async () => ({}) } as never; // OpenRouter would be available
    const installed = { ...cfg, claudeBin: process.execPath, codexBin: process.execPath }; // `node --version` stands in for an installed agent
    expect((await editPlanners("codex", installed, one)).map((p) => p.name)).toEqual([expect.stringMatching(/codex/i)]);
    expect((await editPlanners("auto", installed, one)).length).toBe(3);
  });
});

describe("model selector", () => {
  const cfg = { claudeBin: "oneclip-no-such-claude", codexBin: "oneclip-no-such-codex", opencodeBin: "oneclip-no-such-opencode", openrouterModels: ["deepseek/deepseek-v4-flash", "openai/gpt-5.5"] };
  const one = {} as never;

  it("hands the picked model to the picked agent", async () => {
    expect((await pickPlanner("claude-code", cfg, one, "claude-opus-5-5")).name).toBe("Claude Code (claude-opus-5-5)");
    expect((await pickPlanner("codex", cfg, one, "gpt-6.3-astra")).name).toBe("Codex (gpt-6.3-astra)");
    expect((await pickPlanner("openrouter", cfg, one, "anthropic/claude-opus-5.5")).name).toBe("OpenRouter via One (anthropic/claude-opus-5.5)");
  });
  it("keeps each agent's own default without a model, and ignores a model that could be read as a flag", async () => {
    expect((await pickPlanner("codex", cfg, one)).name).toBe("Codex");
    expect((await pickPlanner("codex", cfg, one, "--dangerously-bypass-approvals-and-sandbox")).name).toBe("Codex");
  });
  it("only accepts plain model names in project settings", () => {
    for (const ok of ["opus", "claude-opus-5-5", "gpt-6.3-astra", "anthropic/claude-opus-5.5", "ollama/qwen3:32b"]) expect(ProjectSettingsSchema.safeParse({ agentModel: ok }).success).toBe(true);
    for (const bad of ["-x", "--model", "a b", "x;rm", "", "m".repeat(101)]) expect(ProjectSettingsSchema.safeParse({ agentModel: bad }).success).toBe(false);
  });
  it("reads Codex's own model catalogue: listed models only, best first", () => {
    const out = JSON.stringify({
      models: [
        { slug: "gpt-6.2-sol", display_name: "GPT-6.2-Sol", visibility: "list", priority: 2 },
        { slug: "gpt-secret", display_name: "Hidden", visibility: "hide", priority: 0 },
        { slug: "gpt-6.3-astra", display_name: "GPT-6.3-Astra", visibility: "list", priority: 1 },
        { slug: "-evil", display_name: "Bad", visibility: "list", priority: 3 },
      ],
    });
    expect(parseCodexModels(out)).toEqual([
      { id: "gpt-6.3-astra", label: "GPT-6.3-Astra" },
      { id: "gpt-6.2-sol", label: "GPT-6.2-Sol" },
    ]);
    expect(parseCodexModels("not json")).toEqual([]);
  });
  it("reads OpenCode's provider/model list", () => {
    expect(parseOpencodeModels("anthropic/claude-opus-5-5\nopenai/gpt-6.3-astra\n\nWARN something\n")).toEqual([
      { id: "anthropic/claude-opus-5-5", label: "anthropic/claude-opus-5-5" },
      { id: "openai/gpt-6.3-astra", label: "openai/gpt-6.3-astra" },
    ]);
  });
  it("offers Opus 5.5 for Claude Code and the configured models for OpenRouter", async () => {
    expect((await agentModels("claude-code", { ...cfg, claudeBin: process.execPath }))[0]).toEqual({ id: "claude-opus-5-5", label: "Opus 5.5" });
    expect(await agentModels("claude-code", cfg)).toEqual([]);
    expect((await agentModels("openrouter", cfg)).map((m) => m.id)).toEqual(cfg.openrouterModels);
    expect(await agentModels("codex", cfg)).toEqual([]); // not installed: nothing to pick
  });
});
