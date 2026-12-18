import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { config, createProject, downloadSource, openDb, ProjectSettingsSchema, readSourceMeta, schema, twitchSource } from "@oneclip/core";
import { runProcess } from "../../packages/core/src/proc.ts";

vi.mock("../../packages/core/src/proc.ts", async (load) => ({
  ...await load<typeof import("../../packages/core/src/proc.ts")>(), runProcess: vi.fn(),
}));

describe("Twitch sources", () => {
  it("distinguishes live channels, past broadcasts, clips, and unrelated hosts", () => {
    expect(twitchSource("twitch.tv/team_1?ref=share")).toEqual({ kind: "live", channel: "team_1", url: "https://www.twitch.tv/team_1" });
    expect(twitchSource("https://player.twitch.tv/?channel=test")?.kind).toBe("live");
    expect(twitchSource("https://m.twitch.tv/videos/123?t=12s")?.kind).toBe("vod");
    expect(twitchSource("https://www.twitch.tv/demo/clip/Test-123?ref=share")?.kind).toBe("clip");
    expect(twitchSource("https://clips.twitch.tv/Test-123")?.kind).toBe("clip");
    expect(twitchSource("https://www.twitch.tv/directory")?.kind).toBe("invalid");
    expect(twitchSource("https://twitch.tv.example.com/demo")).toBeUndefined();
    expect(ProjectSettingsSchema.safeParse({ twitchMinutes: 999 }).success).toBe(false);
  });

  it("queues a normalized link with the prompt and time limit", async () => {
    const db = openDb(":memory:");
    await createProject({ db, cfg: config() }, { sourcePath: "twitch.tv/demo", authorized: true, settings: { clipPrompt: "  final play ", twitchMinutes: 15 } });
    expect(await db.select().from(schema.projects).get()).toMatchObject({
      sourceUrl: "https://www.twitch.tv/demo", settings: { clipPrompt: "final play", twitchMinutes: 15 },
    });
  });

  it("bounds live recording with FFmpeg, reports progress and handles offline channels", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-live-"));
    const cfg = config({});
    const runner = vi.mocked(runProcess);
    const ok = { code: 0, stdout: "", stderr: "" };
    runner.mockImplementation(async (cmd, args, opts) => {
      if (args.includes("--version")) return { ...ok, stdout: "test" };
      if (cmd === cfg.ytdlp) {
        expect(args).toContain("is_live");
        expect(args).not.toContain("--cookies");
        return { ...ok, stdout: "https://example.org/live.m3u8?secret=private\n" };
      }
      expect(cmd).toBe(cfg.ffmpeg);
      expect(args[args.indexOf("-t") + 1]).toBe("600");
      expect(opts.timeoutMs).toBeLessThan(720_000);
      opts.onStdout?.("out_time_us=300000000\n");
      writeFileSync(join(dir, "source.mp4"), "test");
      return ok;
    });
    const progress = vi.fn();
    await downloadSource(cfg, "https://twitch.tv/demo", dir, progress, 10);
    expect(progress).toHaveBeenCalledWith(0.5);
    expect(readSourceMeta(dir, "")).toMatchObject({ site: "TwitchStream", uploader: "demo", wasLive: true });
    runner.mockResolvedValueOnce({ ...ok, code: 1, stderr: "The channel is not currently live" });
    await expect(downloadSource(cfg, "https://twitch.tv/demo", dir)).rejects.toThrow(/offline/);
    runner.mockResolvedValueOnce({ ...ok, stdout: join(dir, "source.mp4") });
    await downloadSource(cfg, "https://twitch.tv/videos/123", dir);
    expect(runner.mock.lastCall?.[1]).toContain("!is_live");
  });
});
