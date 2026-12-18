/**
 * Sign in to YouTube once, for yt-dlp. Some networks get "Sign in to confirm you're not a bot"
 * for every YouTube link; yt-dlp then needs a signed-in viewer's cookies. OneClip opens a
 * normal browser window on its own profile (`.oneclip/youtube-browser`), you sign in and
 * close it, then a headless copy of the same browser hands the youtube.com cookies over the
 * DevTools protocol and OneClip saves them for yt-dlp (`.oneclip/youtube-cookies.txt`).
 * Nothing is typed or clicked for you, and the cookies never leave this computer.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findBrowser, profileInUse, withHeadlessBrowser } from "../chrome.ts";
import type { Config } from "../config.ts";
import { extractYouTubeId } from "../youtube.ts";

/** YouTube's own sign-in page, returning to the YouTube home page. */
export const YOUTUBE_SIGN_IN_URL =
  "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fwww.youtube.com%252F";

/** Cookies YouTube sets only for a signed-in viewer. */
const SIGNED_IN = new Set(["LOGIN_INFO", "SAPISID", "__Secure-3PAPISID"]);

/** A cookie as the DevTools protocol's `Storage.getCookies` returns it. */
export interface BrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  session?: boolean;
}

export const youtubeProfileDir = (cfg: Config) => join(cfg.dataDir, "youtube-browser");
export const youtubeCookiesFile = (cfg: Config) => join(cfg.dataDir, "youtube-cookies.txt");

export function isYouTubeCookieDomain(domain: string): boolean {
  const d = domain.replace(/^\./, "").toLowerCase();
  return d === "youtube.com" || d.endsWith(".youtube.com");
}

export function isSignedIn(cookies: BrowserCookie[]): boolean {
  return cookies.some((c) => SIGNED_IN.has(c.name) && isYouTubeCookieDomain(c.domain) && c.value !== "");
}

/** Cookies in the Netscape cookies.txt format yt-dlp reads with `--cookies`. */
export function toNetscape(cookies: BrowserCookie[]): string {
  const lines = ["# Netscape HTTP Cookie File", "# Written by OneClip after you signed in to YouTube. It signs yt-dlp in as you: keep it private.", ""];
  for (const c of cookies) {
    if (/[\t\r\n]/.test(c.name + c.value + c.domain + c.path)) continue;
    const expires = c.session || !(c.expires > 0) ? 0 : Math.floor(c.expires);
    lines.push([`${c.httpOnly ? "#HttpOnly_" : ""}${c.domain}`, c.domain.startsWith(".") ? "TRUE" : "FALSE", c.path || "/", c.secure ? "TRUE" : "FALSE", String(expires), c.name, c.value].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

export interface YouTubeLogin {
  signedIn: boolean;
}

export function youtubeLoginStatus(cfg: Config): YouTubeLogin {
  return { signedIn: existsSync(youtubeCookiesFile(cfg)) };
}

/** `--cookies <file>` for YouTube links once you've signed in; nothing for other sites or before that. */
export function youtubeCookieArgs(cfg: Config, url: string): string[] {
  const file = youtubeCookiesFile(cfg);
  return extractYouTubeId(url) && existsSync(file) ? ["--cookies", file] : [];
}

function browserOrThrow(browser?: string): string {
  const b = browser ?? findBrowser();
  if (!b) throw new Error("No Chrome, Edge or Chromium found. Install one, or set ONECLIP_BROWSER to its full path.");
  return b;
}

/**
 * Reads the YouTube cookies of the sign-in profile (its window must be closed) and saves
 * them for yt-dlp. Signed out there: removes any saved cookies instead.
 */
export async function saveYouTubeCookies(cfg: Config, browser?: string): Promise<YouTubeLogin> {
  const dir = youtubeProfileDir(cfg);
  if (!existsSync(dir)) return { signedIn: false };
  const all = await withHeadlessBrowser(browserOrThrow(browser), dir, async (cdp) => (await cdp.send<{ cookies: BrowserCookie[] }>("Storage.getCookies")).cookies);
  const mine = all.filter((c) => isYouTubeCookieDomain(c.domain));
  const file = youtubeCookiesFile(cfg);
  if (!isSignedIn(mine)) {
    rmSync(file, { force: true });
    return { signedIn: false };
  }
  writeFileSync(file, toNetscape(mine), { mode: 0o600 });
  return { signedIn: true };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Opens YouTube's sign-in page in its own browser window, waits until you close that window
 * (up to `timeoutMs`), then saves the cookies. Calling it while the window is open brings
 * up another window on the same profile and waits for the same close.
 */
export async function signInToYouTube(cfg: Config, opts: { browser?: string; timeoutMs?: number; onWindowOpen?: () => void } = {}): Promise<YouTubeLogin> {
  const browser = browserOrThrow(opts.browser);
  const dir = youtubeProfileDir(cfg);
  mkdirSync(dir, { recursive: true });
  spawn(browser, [`--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "--new-window", YOUTUBE_SIGN_IN_URL], { detached: true, stdio: "ignore" }).unref();

  const opened = Date.now() + 30_000;
  while (!profileInUse(dir)) {
    if (Date.now() > opened) throw new Error("The sign-in window didn't open. Set ONECLIP_BROWSER to your browser's full path and try again.");
    await sleep(250);
  }
  opts.onWindowOpen?.();
  const deadline = Date.now() + (opts.timeoutMs ?? 30 * 60_000);
  while (profileInUse(dir)) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the YouTube sign-in window to close. Close it, then try again.");
    await sleep(500);
  }
  return saveYouTubeCookies(cfg, browser);
}

/** Forgets the YouTube sign-in: the saved cookies and the sign-in window's profile. */
export function signOutOfYouTube(cfg: Config) {
  const dir = youtubeProfileDir(cfg);
  if (profileInUse(dir)) throw new Error("Close the YouTube sign-in window first.");
  rmSync(youtubeCookiesFile(cfg), { force: true });
  rmSync(dir, { recursive: true, force: true });
}
