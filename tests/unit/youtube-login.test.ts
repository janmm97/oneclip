import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type BrowserCookie,
  config,
  downloadFailure,
  isSignedIn,
  isYouTubeCookieDomain,
  profileInUse,
  saveYouTubeCookies,
  toNetscape,
  youtubeCookieArgs,
  youtubeCookiesFile,
  youtubeLoginStatus,
} from "@oneclip/core";

const cookie = (c: Partial<BrowserCookie>): BrowserCookie => ({ name: "n", value: "v", domain: ".youtube.com", path: "/", expires: 1900000000.5, httpOnly: false, secure: true, ...c });
const tempCfg = () => config({ ONECLIP_DATA_DIR: mkdtempSync(join(tmpdir(), "oneclip-ytl-")) });

describe("YouTube sign-in cookies", () => {
  it("keeps youtube.com and its subdomains only", () => {
    expect(isYouTubeCookieDomain(".youtube.com")).toBe(true);
    expect(isYouTubeCookieDomain("www.youtube.com")).toBe(true);
    expect(isYouTubeCookieDomain("youtube.com")).toBe(true);
    expect(isYouTubeCookieDomain(".google.com")).toBe(false);
    expect(isYouTubeCookieDomain("notyoutube.com")).toBe(false);
    expect(isYouTubeCookieDomain("youtube.com.evil.example")).toBe(false);
  });

  it("is signed in only with a YouTube login cookie", () => {
    expect(isSignedIn([cookie({ name: "VISITOR_INFO1_LIVE" }), cookie({ name: "PREF" })])).toBe(false);
    expect(isSignedIn([cookie({ name: "LOGIN_INFO" })])).toBe(true);
    expect(isSignedIn([cookie({ name: "__Secure-3PAPISID" })])).toBe(true);
    expect(isSignedIn([cookie({ name: "SAPISID", domain: ".google.com" })])).toBe(false);
    expect(isSignedIn([cookie({ name: "LOGIN_INFO", value: "" })])).toBe(false);
  });

  it("writes the Netscape cookies.txt format yt-dlp reads", () => {
    const text = toNetscape([
      cookie({ name: "LOGIN_INFO", value: "abc", httpOnly: true }),
      cookie({ name: "PREF", value: "f6=40000000", domain: "www.youtube.com", secure: false, session: true, expires: -1 }),
      cookie({ name: "BAD", value: "a\tb" }),
    ]);
    const lines = text.trimEnd().split("\n");
    expect(lines[0]).toBe("# Netscape HTTP Cookie File");
    expect(lines).toContain("#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1900000000\tLOGIN_INFO\tabc");
    expect(lines).toContain("www.youtube.com\tFALSE\t/\tFALSE\t0\tPREF\tf6=40000000");
    expect(text).not.toContain("BAD");
  });

  it("passes the cookies to yt-dlp for YouTube links only, once signed in", () => {
    const cfg = tempCfg();
    const yt = "https://youtu.be/Ap3TH5OazrI?si=x";
    expect(youtubeCookieArgs(cfg, yt)).toEqual([]);
    expect(youtubeLoginStatus(cfg).signedIn).toBe(false);
    writeFileSync(youtubeCookiesFile(cfg), toNetscape([cookie({ name: "LOGIN_INFO" })]));
    expect(youtubeLoginStatus(cfg).signedIn).toBe(true);
    expect(youtubeCookieArgs(cfg, yt)).toEqual(["--cookies", youtubeCookiesFile(cfg)]);
    expect(youtubeCookieArgs(cfg, "https://www.youtube.com/shorts/Ap3TH5OazrI")).toEqual(["--cookies", youtubeCookiesFile(cfg)]);
    expect(youtubeCookieArgs(cfg, "https://vimeo.com/123")).toEqual([]);
  });

  it("has nothing to save before the sign-in window was ever opened", async () => {
    expect(await saveYouTubeCookies(tempCfg(), "no-browser-needed")).toEqual({ signedIn: false });
  });

  it("sees a profile as in use while the browser holds its lock", () => {
    const dir = mkdtempSync(join(tmpdir(), "oneclip-profile-"));
    expect(profileInUse(dir)).toBe(false);
    writeFileSync(join(dir, "lockfile"), "");
    expect(profileInUse(dir)).toBe(true);
    const other = join(dir, "posix");
    mkdirSync(other);
    writeFileSync(join(other, "SingletonLock"), "");
    expect(profileInUse(other)).toBe(true);
  });
});

describe("downloadFailure: YouTube's bot check", () => {
  const bot = "ERROR: [youtube] Ap3TH5OazrI: Sign in to confirm you’re not a bot. This helps protect our community. Use --cookies-from-browser or --cookies for the authentication.";

  it("points to the YouTube sign-in instead of yt-dlp's cookie advice", () => {
    const why = downloadFailure("", bot);
    expect(why).toMatch(/Sign in to YouTube once on the Setup page/);
    expect(why).not.toMatch(/cookies-from-browser/);
  });

  it("still matches when the console mangles the apostrophe", () => {
    expect(downloadFailure("", "ERROR: [youtube] x: Sign in to confirm youï¿½re not a bot.")).toMatch(/Setup page/);
  });

  it("says the sign-in expired when the download already used it", () => {
    expect(downloadFailure("", bot, true)).toMatch(/expired or was signed out/);
  });

  it("covers age-restricted videos too", () => {
    expect(downloadFailure("", "ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.")).toMatch(/Setup page/);
  });
});
