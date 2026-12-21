import type { Config } from "./config.ts";
import { OneClient, OneError } from "./one/client.ts";
import { detectAgents, pickPlanner } from "./plan/planners.ts";
import { discoverModels } from "./plan/models.ts";
import { runProcess } from "./proc.ts";
import { resolveYtDlp } from "./media/source.ts";
import { youtubeLoginStatus } from "./media/youtube-login.ts";
import { FfmpegRenderer } from "./render/ffmpeg-renderer.ts";
import { FasterWhisperProvider, OnnxWhisperProvider } from "./transcription/providers.ts";

export interface Check {
  id: string;
  label: string;
  ok: boolean;
  /** Required checks block analysis; optional ones only change which engine is used. */
  required: boolean;
  detail: string;
  fix?: string;
}

async function version(bin: string, args: string[]) {
  try {
    const r = await runProcess(bin, args, { timeoutMs: 20_000 });
    return r.code === 0 ? (r.stdout || r.stderr).split(/\r?\n/)[0]?.trim() || "ok" : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Everything OneClip needs, checked for real. `testJev` sends one tiny Jev
 * request (a few hundred tokens on the user's TypeSafe account), so it is opt-in.
 */
export async function runChecks(cfg: Config, opts: { one?: OneClient; testJev?: boolean; remotion?: { available(): Promise<{ ok: boolean; detail: string }> } } = {}): Promise<Check[]> {
  const one = opts.one ?? new OneClient({ typesafeKey: cfg.typesafeKey, openrouterKey: cfg.openrouterKey });
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  add({ id: "node", label: "Node.js 22.16+ or 24+", required: true, ok: nodeMajor >= 24 || (nodeMajor === 22 && Number(process.versions.node.split(".")[1]) >= 16), detail: `v${process.versions.node}`, fix: "Install Node.js 24 LTS or newer from nodejs.org" });

  const ff = await version(cfg.ffmpeg, ["-hide_banner", "-version"]);
  const fp = await version(cfg.ffprobe, ["-hide_banner", "-version"]);
  add({ id: "ffmpeg", label: "FFmpeg and FFprobe", required: true, ok: !!ff && !!fp, detail: ff ?? "not found", fix: "Install FFmpeg (winget install Gyan.FFmpeg / brew install ffmpeg / apt install ffmpeg) or set FFMPEG_BIN and FFPROBE_BIN" });
  if (ff) {
    const lib = await new FfmpegRenderer(cfg.ffmpeg).available();
    add({ id: "libass", label: "FFmpeg captions (libass)", required: false, ok: lib.ok, detail: lib.detail, fix: "Use a full FFmpeg build; without libass the FFmpeg renderer can't burn captions (Remotion still can)" });
  }

  // One CLI → sign-in → TypeSafe → Jev. Each step only runs if the one before it passed.
  let oneOk = false;
  try {
    const v = await one.checkInstallation();
    add({ id: "one-cli", label: "One CLI installed", required: true, ok: true, detail: v.version });
    const who = await one.checkAuthentication();
    add({ id: "one-auth", label: "Signed in to One", required: true, ok: true, detail: who.organization ?? who.user ?? "signed in" });
    const conn = await one.findTypeSafeConnection();
    add({ id: "typesafe", label: "TypeSafe connected", required: true, ok: true, detail: `connection ${conn.key.replace(/(::[^:]{4})[^:]+$/, "$1…")}` });
    const action = await one.discoverJevAction();
    add({ id: "jev-action", label: "Jev action found", required: true, ok: true, detail: action.title });
    oneOk = true;
  } catch (e) {
    const err = e instanceof OneError ? e : undefined;
    const step = err?.code === "NOT_INSTALLED" ? "one-cli" : err?.code === "NOT_AUTHENTICATED" ? "one-auth" : err?.code === "NO_TYPESAFE" ? "typesafe" : "jev-action";
    const labels: Record<string, string> = { "one-cli": "One CLI installed", "one-auth": "Signed in to One", typesafe: "TypeSafe connected", "jev-action": "Jev action found" };
    add({ id: step, label: labels[step] as string, required: true, ok: false, detail: (e as Error).message, fix: err?.hint });
  }

  if (oneOk && opts.testJev) {
    try {
      const r = await one.executeJevDecision({
        model: cfg.jevModel,
        state: "Setup check for OneClip. Clip opening: 'Most people think productivity is about doing more. That is wrong.'",
        questions: { ok: { type: "noul", instructions: "Does this opening state a clear claim?" } },
      });
      add({ id: "jev-call", label: "Jev test call", required: true, ok: true, detail: `${r.model}, ${r.usage?.input_tokens ?? "?"} input tokens` });
    } catch (e) {
      add({ id: "jev-call", label: "Jev test call", required: true, ok: false, detail: (e as Error).message, fix: (e as OneError).hint });
    }
  }

  const yt = await resolveYtDlp(cfg, false).then((y) => version(y.cmd, [...y.pre, "--version"])).catch(() => undefined);
  add({ id: "yt-dlp", label: "Links (yt-dlp)", required: false, ok: !!yt, detail: yt ? `yt-dlp ${yt}` : "not installed", fix: `Run: ${cfg.python} -m pip install -U "yt-dlp[default]" (needed for YouTube and other links; local files work without it)` });
  const ytLogin = youtubeLoginStatus(cfg);
  add({ id: "youtube-login", label: "YouTube sign-in", required: false, ok: ytLogin.signedIn, detail: ytLogin.signedIn ? "Signed in: YouTube links download as you" : "Not signed in. Only needed when YouTube says \"Sign in to confirm you're not a bot\"", fix: "Sign in to YouTube on the Setup page, or run pnpm youtube-login" });

  const fw = await new FasterWhisperProvider(cfg.python).available();
  const onnx = await new OnnxWhisperProvider().available();
  add({ id: "transcriber", label: "Transcription engine", required: true, ok: fw.ok || onnx.ok, detail: fw.ok ? fw.detail : onnx.ok ? `${onnx.detail} (faster-whisper: ${fw.detail.replace(/^faster-whisper unavailable: /, "").slice(0, 160)})` : fw.detail, fix: fw.ok ? undefined : "Optional: run pnpm run setup (Python 3.10–3.12) for faster-whisper (faster, GPU). The built-in ONNX engine works without it." });

  const planner = await pickPlanner("auto", cfg, one);
  add({ id: "planner", label: "Editing agent", required: false, ok: !planner.name.startsWith("template"), detail: planner.name, fix: "Optional: run `one add open-router` for AI edit plans with cheap models (or install Claude Code, Codex or OpenCode); otherwise OneClip uses its deterministic template planner" });
  const local = (await detectAgents(cfg, one)).filter((a) => a.id !== "openrouter");
  const found = local.filter((a) => a.ok);
  const models = await discoverModels().catch(() => []);
  add({ id: "model-servers", label: "Local and custom models", required: false, ok: !!models.length,
    detail: models.map(([, name]) => name).join(", ") || "No model server detected",
    fix: "Start Ollama or LM Studio, or set ONECLIP_MODEL_URL to a compatible API. Use --planner with pnpm clip." });
  add({ id: "direct-models", label: "GPT Astra and Muse Wonder", required: false,
    ok: !!(process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.META_API_KEY || (await one.findOpenRouterConnection().catch(() => undefined))),
    detail: `GPT Astra · Latest uses ${process.env.OPENAI_API_KEY ? "OpenAI" : process.env.OPENROUTER_API_KEY ? "OpenRouter" : "OpenRouter via One"}. Muse Wonder ${process.env.META_API_KEY ? "has a Meta key configured" : "requires META_API_KEY"}.`,
    fix: "Set OPENAI_API_KEY or connect OpenRouter for Astra. Set META_API_KEY for Muse Wonder. Restart OneClip after changing environment variables." });
  add({ id: "chat-agent", label: "Chat edits (your coding agent)", required: false, ok: found.length > 0, detail: found.length ? found.map((a) => `${a.name} ${a.detail}`).join(", ") : "none found", fix: "Install Claude Code, Codex or OpenCode, or set CLAUDE_BIN / CODEX_BIN / OPENCODE_BIN in .env to its full path. Without one, chat edits use the built-in rules (\"split shot 2\", \"cut 3 s from the end\")." });

  if (opts.remotion) {
    const r = await opts.remotion.available();
    add({ id: "remotion", label: "Remotion renderer", required: false, ok: r.ok, detail: r.detail, fix: "Run pnpm install; FFmpeg rendering still works without it" });
  }
  return checks;
}
