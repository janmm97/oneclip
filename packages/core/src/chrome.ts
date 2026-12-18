/**
 * The Chrome (or Edge/Chromium) already on this computer: found for `pnpm app` and the
 * YouTube sign-in window, and driven headless over the DevTools protocol to read cookies.
 */
import { spawn } from "node:child_process";
import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";

type Env = Record<string, string | undefined>;

/** First Chromium-family browser found: ONECLIP_BROWSER, then Chrome, Edge, Chromium. */
export function findBrowser(platform: NodeJS.Platform = process.platform, env: Env = process.env, exists: (p: string) => boolean = existsSync): string | undefined {
  if (env.ONECLIP_BROWSER) return env.ONECLIP_BROWSER;
  let candidates: string[];
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean) as string[];
    const apps = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe"];
    candidates = apps.flatMap((a) => roots.map((r) => `${r}\\${a}`));
  } else if (platform === "darwin") {
    candidates = ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  } else {
    const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
    const bins = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
    candidates = bins.flatMap((b) => dirs.map((d) => join(d, b)));
  }
  return candidates.find(exists);
}

/**
 * Whether a browser has this profile open. Chrome holds `lockfile` (Windows) or the
 * `SingletonLock` link (macOS, Linux) in the profile folder while it runs.
 */
export function profileInUse(profileDir: string): boolean {
  if (existsSync(join(profileDir, "lockfile"))) return true;
  try {
    lstatSync(join(profileDir, "SingletonLock"));
    return true;
  } catch {
    return false;
  }
}

export interface Cdp {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `fn` against a headless copy of `browser` on the profile in `profileDir`, over the
 * DevTools protocol on a random local port, then closes it. The browser decrypts its own
 * cookies, so this works whatever cookie encryption it uses. The profile must not be open
 * in a window: one browser process at a time can use a profile.
 */
export async function withHeadlessBrowser<T>(browser: string, profileDir: string, fn: (cdp: Cdp) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  if (profileInUse(profileDir)) throw new Error("The browser window for this profile is still open. Close it, then try again.");
  const portFile = join(profileDir, "DevToolsActivePort");
  rmSync(portFile, { force: true });
  const child = spawn(browser, ["--headless=new", `--user-data-dir=${profileDir}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", windowsHide: true });
  let exited = false;
  child.once("exit", () => (exited = true));
  child.once("error", () => (exited = true));
  const stop = async () => {
    for (let i = 0; i < 50 && !exited; i++) await sleep(100);
    if (!exited) child.kill();
  };

  let ws: WebSocket | undefined;
  try {
    const deadline = Date.now() + timeoutMs;
    let endpoint: string | undefined;
    while (!endpoint) {
      if (exited) throw new Error("The browser closed before OneClip could read its cookies.");
      if (Date.now() > deadline) throw new Error("The browser didn't start in time.");
      const [port, path] = existsSync(portFile) ? readFileSync(portFile, "utf8").trim().split(/\r?\n/) : [];
      if (port && path) endpoint = `ws://127.0.0.1:${port}${path}`;
      else await sleep(100);
    }

    const socket = new WebSocket(endpoint);
    ws = socket;
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("Couldn't connect to the browser."));
    });
    let nextId = 0;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    socket.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message?: string } };
      const p = m.id === undefined ? undefined : pending.get(m.id);
      if (!p) return;
      pending.delete(m.id as number);
      if (m.error) p.reject(new Error(m.error.message ?? "DevTools error"));
      else p.resolve(m.result);
    };
    socket.onclose = () => {
      for (const p of pending.values()) p.reject(new Error("The browser closed the connection."));
      pending.clear();
    };
    const cdp: Cdp = {
      send: <R>(method: string, params: Record<string, unknown> = {}) =>
        new Promise<R>((resolve, reject) => {
          const id = ++nextId;
          pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
          socket.send(JSON.stringify({ id, method, params }));
        }),
    };

    const result = await fn(cdp);
    await cdp.send("Browser.close").catch(() => undefined);
    return result;
  } finally {
    ws?.close();
    await stop();
  }
}
