import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { config, findBrowser, saveYouTubeCookies, withHeadlessBrowser, youtubeCookiesFile, youtubeProfileDir } from "@oneclip/core";

const browser = findBrowser();

/** The real hand-off: a browser profile with a YouTube login cookie ends up as yt-dlp's cookies file. Needs Chrome, Edge or Chromium. */
describe.skipIf(!browser)("YouTube sign-in with a real browser", () => {
  it("saves the profile's YouTube cookies for yt-dlp, and nothing from other sites", async () => {
    const cfg = config({ ONECLIP_DATA_DIR: mkdtempSync(join(tmpdir(), "oneclip-ytl-")) });
    const dir = youtubeProfileDir(cfg);
    mkdirSync(dir, { recursive: true });
    const expires = Math.floor(Date.now() / 1000) + 3600;
    await withHeadlessBrowser(browser as string, dir, (cdp) =>
      cdp.send("Storage.setCookies", {
        cookies: [
          { name: "LOGIN_INFO", value: "test-login", domain: ".youtube.com", path: "/", secure: true, httpOnly: true, expires },
          { name: "OTHER", value: "elsewhere", domain: ".example.com", path: "/", secure: true, expires },
        ],
      }),
    );

    expect(await saveYouTubeCookies(cfg, browser)).toEqual({ signedIn: true });
    const saved = readFileSync(youtubeCookiesFile(cfg), "utf8");
    expect(saved).toContain("#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t");
    expect(saved).toContain("\tLOGIN_INFO\ttest-login");
    expect(saved).not.toContain("example.com");
  }, 60_000);
});
