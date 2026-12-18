import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_EXTENSIONS, downloadFailure, findDownloaded, isRemoteSource, openDb, parseProbe, schema, updateYtDlp, YOUTUBE_ARGS, type Config } from "@oneclip/core";

describe("isRemoteSource", () => {
  it("accepts http(s) links from any site", () => {
    expect(isRemoteSource("https://youtu.be/icXUkIfZxyg?si=dd89rDAfK76Y8Znu")).toBe(true);
    expect(isRemoteSource("https://www.youtube.com/watch?v=icXUkIfZxyg")).toBe(true);
    expect(isRemoteSource("http://example.com/episode.mp3")).toBe(true);
    expect(isRemoteSource("  https://vimeo.com/123  ")).toBe(true);
  });
  it("rejects local paths and other schemes", () => {
    expect(isRemoteSource("C:\\videos\\talk.mp4")).toBe(false);
    expect(isRemoteSource("/home/me/talk.mp4")).toBe(false);
    expect(isRemoteSource("file:///etc/passwd")).toBe(false);
    expect(isRemoteSource("javascript:alert(1)")).toBe(false);
    expect(isRemoteSource("-o /tmp/x")).toBe(false);
  });
});

describe("accepted files", () => {
  it("covers common video containers and podcast audio", () => {
    for (const e of [".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mp3", ".m4a", ".wav", ".flac", ".ogg", ".opus"]) expect(ALLOWED_EXTENSIONS).toContain(e);
  });
});

describe("parseProbe", () => {
  it("treats an MP3 with embedded cover art as audio-only", () => {
    const streams = [
      { codec_type: "audio", codec_name: "mp3" },
      { codec_type: "video", codec_name: "mjpeg", width: 600, height: 600, disposition: { attached_pic: 1 } },
    ];
    expect(() => parseProbe({ format: { duration: "60" }, streams })).toThrow(/No video stream/);
    const real = parseProbe({ format: { duration: "60" }, streams: [...streams, { codec_type: "video", codec_name: "h264", width: 1080, height: 1080 }] });
    expect(real.width).toBe(1080);
    expect(real.videoCodec).toBe("h264");
  });
});

describe("db migration", () => {
  it("adds source_url to a database made before link support", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "oneclip-mig-")), "old.db");
    const old = new DatabaseSync(path);
    old.exec("CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, youtube_url TEXT, youtube_meta TEXT, source_path TEXT NOT NULL, source_info TEXT, settings TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', transcriber TEXT, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
    old.close();
    const db = openDb(path);
    await db.insert(schema.projects).values({ id: "p", title: "t", sourcePath: "", sourceUrl: "https://youtu.be/x", settings: {} });
    const [row] = await db.select().from(schema.projects).all();
    expect(row?.sourceUrl).toBe("https://youtu.be/x");
  });
});

describe("downloadFailure", () => {
  it("explains a skipped live stream instead of an empty reason", () => {
    const out = "[youtube] Extracting URL: https://youtu.be/x\n[download] Some stream does not pass filter (!is_live), skipping ..\n";
    expect(downloadFailure(out, "")).toMatch(/Live streams can't be clipped/);
  });
  it("prefers the ERROR line, then any stderr, then stdout", () => {
    expect(downloadFailure("", "WARNING: a\nERROR: [generic] Unsupported URL: https://x\n")).toBe("Couldn't download that link: [generic] Unsupported URL: https://x");
    expect(downloadFailure("", "something broke\n")).toBe("Couldn't download that link: something broke");
    expect(downloadFailure("[download]  50.0% of 1MiB\n", "")).toBe("Couldn't download that link: yt-dlp didn't save a file.");
  });
  it("turns YouTube's bot check into plain words, even with a mangled apostrophe", () => {
    const err = "ERROR: [youtube] Ap3TH5OazrI: Sign in to confirm you\uFFFDre not a bot. This helps protect our community. Use --cookies-from-browser or --cookies for the authentication.\n";
    const msg = downloadFailure("", err);
    expect(msg).toMatch(/YouTube/);
    expect(msg).not.toMatch(/cookies/);
  });
});

describe("updateYtDlp", () => {
  it("reports a newer version once, shares it between callers, then waits before trying again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-ytu-"));
    const fake = join(dir, "fake-yt-dlp.mjs");
    // A stand-in yt-dlp: --version prints a number that -U bumps.
    writeFileSync(fake, `import fs from "node:fs"; const f = ${JSON.stringify(join(dir, "v"))}; const v = fs.existsSync(f) ? +fs.readFileSync(f, "utf8") : 1; if (process.argv.includes("-U")) fs.writeFileSync(f, String(v + 1)); else console.log(v);`);
    const cfg = { python: join(dir, "no-python") } as Config;
    const y = { cmd: process.execPath, pre: [fake] };
    // Two downloads failing together both wait for the one update, then both retry.
    expect(await Promise.all([updateYtDlp(cfg, y), updateYtDlp(cfg, y)])).toEqual([true, true]);
    expect(await updateYtDlp(cfg, y)).toBe(false);
  });
});

describe("YOUTUBE_ARGS", () => {
  it("adds the embedded-player client, which YouTube doesn't bot-check, to yt-dlp's defaults", () => {
    expect(YOUTUBE_ARGS.join(" ")).toContain("youtube:player_client=default,web_embedded");
    expect(YOUTUBE_ARGS).toContain("--js-runtimes");
  });
});

describe("findDownloaded", () => {
  it("uses the printed path, else falls back to source.<ext> in the folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-dl-"));
    for (const n of ["source.info.json", "cover.jpg", "source.f137.mp4", "source.mp4"]) writeFileSync(join(dir, n), "x");
    expect(findDownloaded(`[download] 100%\n${join(dir, "source.mp4")}\n`, dir)).toBe(join(dir, "source.mp4"));
    expect(findDownloaded("C:\Mangled ??\source.mp4\n", dir)).toBe(join(dir, "source.mp4"));
    expect(findDownloaded("", mkdtempSync(join(tmpdir(), "oc-empty-")))).toBeUndefined();
  });
});
