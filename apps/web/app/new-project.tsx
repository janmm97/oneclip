"use client";

import { CLIP_PROMPT_LIMIT, CONTENT_TYPES, DURATION_PRESETS, extractYouTubeId, RATIOS, twitchSource, TWITCH_CAPTURE_MINUTES, type Ratio, type YouTubeMeta } from "@oneclip/core/browser";
import { Check, ChevronDown, Link2, Minus, Play, Plus, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { UPLOAD_EXTENSIONS, UPLOAD_LIMIT } from "@oneclip/core/browser";
import { AgentPicker } from "@/components/agent-picker";
import { Button, Field, Input, Notice, Segmented, Select } from "@/components/ui";
import { clampTopN, TOP_N_MAX, TOP_N_MIN, toggleRatio } from "@/lib/form";
import { api, cn } from "@/lib/utils";

/** Plain names for the length presets; the seconds stay as a small second line so four segments fit a phone. */
const LENGTH_NAMES: Record<string, string> = { quick: "Quick", short: "Short", standard: "Medium", extended: "Long" };
const PRESETS = Object.entries(DURATION_PRESETS).map(([k, v]) => {
  const range = v.label.match(/\((.+)\)/)?.[1];
  const name = LENGTH_NAMES[k] ?? v.label;
  return [
    k,
    <span key={k} className="grid py-1 leading-tight">
      {name}
      {range ? <span className="num text-[0.6875rem] font-normal text-muted">{range}</span> : null}
    </span>,
  ] as const;
});
const RENDERERS = [
  ["remotion", "Animated (slower)"],
  ["ffmpeg", "FFmpeg (faster)"],
] as const;
const RECORDING_LENGTHS = TWITCH_CAPTURE_MINUTES.map((n) => [String(n), n + " min"] as const);

/** A settings group, like a section in iOS Settings. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-4 border-t border-line pt-5">
      <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</h2>
      {children}
    </section>
  );
}

/** A labelled row for controls that aren't a single input (segments, stepper, chips). */
function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid content-start gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </div>
  );
}
/** Where each shape gets posted, in plain words. */
const PLACES: Record<Ratio, string> = { "9:16": "TikTok, Reels, Shorts (tall)", "4:5": "Instagram post", "1:1": "Square", "16:9": "YouTube (wide)", "4:3": "Old-TV shape" };
const CAPTIONS = [
  ["english", "English"],
  ["original", "Same language as the video"],
  ["off", "No subtitles"],
] as const;
const EDITS = [
  ["reel", "Reel · hook and word highlights"],
  ["auto", "Match the kind of video"],
  ["streamer", "Streamer: your facecam over the game"],
  ["irl", "IRL: long takes with punch-ins"],
  ["general", "Fast: quick cuts and key words"],
  ["classic", "Classic"],
] as const;
const EDIT_HINTS: Record<string, string> = {
  reel: "Open on the strongest line or action. Highlight spoken words in short phrases and punch in on changes of thought.",
  auto: "Streams and gameplay get the streamer edit, vlogs and sports the IRL one, podcasts, talks and music the classic one, other footage the fast one.",
  streamer: "Your facecam on top, the game below, short captions where they meet. The camera goes in every few seconds.",
  irl: "Few cuts and no captions. The picture goes in on the big moments and ends on a close-up.",
  general: "The picture changes about every second. Only amounts and key words show on screen.",
  classic: "Captions for every word, cuts at the pauses and small zooms.",
};
const CONTENT = [["auto", "Let OneClip guess"], ...Object.entries(CONTENT_TYPES).map(([k, v]) => [k, k === "footage" ? "Other" : v.label] as const)] as const;


export function NewProject() {
  const router = useRouter();
  const [source, setSource] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [progress, setProgress] = useState(0);
  const [clipPrompt, setClipPrompt] = useState("");
  const [minutes, setMinutes] = useState(String(TWITCH_CAPTURE_MINUTES[0]));
  const [meta, setMeta] = useState<YouTubeMeta>();
  const [authorized, setAuthorized] = useState(false);
  const [s, setS] = useState({ preset: "short", topN: 3, autoExport: true, renderer: "ffmpeg", planner: "template", vision: "off", captions: "english", content: "auto", editStyle: "reel", ratios: ["9:16"] as Ratio[] });
  const [busy, setBusy] = useState<"go">();
  const [lookingUp, setLookingUp] = useState(false);
  const lookupVersion = useRef(0);
  const [error, setError] = useState<string>();
  const [needsTick, setNeedsTick] = useState(false);
  const ownership = useRef<HTMLInputElement>(null);

  const clean = source.trim().replace(/^"|"$/g, "");
  const twitch = twitchSource(clean);
  const isLink = /^https?:\/\//i.test(clean);

  /** YouTube links get a title/thumbnail preview; other links show theirs once downloaded. */
  async function lookup() {
    if (!extractYouTubeId(clean)) return setMeta(undefined);
    const version = ++lookupVersion.current;
    setLookingUp(true);
    setError(undefined);
    try {
      const result = await api<YouTubeMeta>("/api/youtube", { method: "POST", body: JSON.stringify({ url: clean }) });
      if (version === lookupVersion.current) setMeta(result);
    } catch (e) {
      if (version !== lookupVersion.current) return;
      setMeta(undefined);
      setError((e as Error).message);
    } finally {
      if (version === lookupVersion.current) setLookingUp(false);
    }
  }

  function chooseFile(video?: File) {
    if (!video || busy === "go") return;
    if (!UPLOAD_EXTENSIONS.some((ext) => video.name.toLowerCase().endsWith(ext)) || !video.size || video.size > UPLOAD_LIMIT)
      return setError("Choose a non-empty MP4, MOV, M4V, WebM, MKV or AVI up to 8 GB.");
    setSource("");
    lookupVersion.current++;
    setLookingUp(false);
    setMeta(undefined);
    setFile(video);
    setError(undefined);
  }

  function upload(video: File, settings: object) {
    return new Promise<{ projectId: string }>((resolve, reject) => {
      const req = new XMLHttpRequest();
      req.open("POST", "/api/projects/upload");
      req.responseType = "json";
      req.setRequestHeader("X-OneClip-Name", encodeURIComponent(video.name));
      req.setRequestHeader("X-OneClip-Settings", encodeURIComponent(JSON.stringify(settings)));
      req.setRequestHeader("X-OneClip-Authorized", String(authorized));
      req.upload.onprogress = (e) => setProgress(Math.round(100 * e.loaded / video.size));
      req.onerror = () => reject(new Error("Upload interrupted. Check that OneClip is running."));
      req.onload = () => req.status === 201 && req.response?.projectId
        ? resolve(req.response)
        : reject(new Error(req.response?.error ?? "Could not import this video."));
      req.send(video);
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (twitch?.kind === "invalid") return setError("Paste a Twitch channel, video or clip link.");
    if (!authorized) {
      setNeedsTick(true);
      return ownership.current?.focus();
    }
    setBusy("go");
    lookupVersion.current++;
    setLookingUp(false);
    setProgress(0);
    setError(undefined);
    try {
      const settings = { ...s, clipPrompt: clipPrompt.trim() || undefined, twitchMinutes: twitch?.kind === "live" ? Number(minutes) : undefined };
      const { projectId } = file ? await upload(file, settings) : await api<{ projectId: string }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          sourcePath: twitch?.url ?? clean, authorized, youtubeUrl: extractYouTubeId(clean) ? clean : "",
          settings,
        }),
      });
      router.push(`/projects/${projectId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(undefined);
    }
  }

  return (
    <form onSubmit={submit} className="glass mt-6 grid grid-cols-1 gap-5 rounded-xl p-[clamp(1rem,1.6vw,1.75rem)]">
      <div className="grid min-w-0 gap-2" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); chooseFile(e.dataTransfer.files[0]); }}>
        <input hidden ref={picker} type="file" accept={UPLOAD_EXTENSIONS.join(",")} onChange={(e) => { chooseFile(e.target.files?.[0]); e.target.value = ""; }} />
        <span className="text-sm font-medium">Source video</span>
        {file ? (
          <div className="flex min-w-0 items-center gap-2 rounded-md border border-line bg-raised px-3 py-2 text-sm">
            <Upload className="size-4 shrink-0 text-tally-fg" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <span className="num text-xs text-muted">{(file.size / 1024 ** 2).toFixed(1)} MB</span>
            <Button type="button" size="icon" variant="ghost" aria-label="Remove video" disabled={busy === "go"} onClick={() => setFile(undefined)}><X /></Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Input
              required
              aria-label="Video link or file path"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                lookupVersion.current++;
                setLookingUp(false);
                setError(undefined);
                setMeta(undefined);
              }}
              onBlur={lookup}
              placeholder="Paste a link or local path"
              spellCheck={false}
              className="min-w-0"
            />
            {extractYouTubeId(clean) ? <Button type="button" onClick={lookup} loading={lookingUp} aria-label="Preview video">
              <Link2 aria-hidden />
            </Button> : null}
            <Button type="button" disabled={!!busy} onClick={() => picker.current?.click()}><Upload aria-hidden />Upload</Button>
          </div>
        )}
        <p className="text-xs text-muted" role="status">{file
          ? busy === "go" ? progress < 100 ? "Uploading · " + progress + "%" : "Checking video…" : "OneClip will save a copy in this project on your computer."
          : "YouTube, Twitch channel, VOD or clip. You can also drop a video here up to 8 GB."}</p>
      </div>
      {twitch?.kind === "live" ? (
        <Row label="Live recording length" hint="Recording starts when the worker opens the stream. For earlier moments, paste a past broadcast link.">
          <Segmented label="Live recording length" options={RECORDING_LENGTHS} value={minutes} onChange={setMinutes} />
        </Row>
      ) : twitch?.kind === "invalid" ? (
        <p className="-mt-2 text-xs text-bad">Use a Twitch channel, past broadcast or individual clip link.</p>
      ) : twitch ? (
        <p className="-mt-2 text-xs text-muted">{twitch.kind === "vod" ? "Twitch past broadcast" : "Twitch clip"} · OneClip will download the recording for analysis.</p>
      ) : meta ? (
        <div className="flex items-center gap-3 rounded-md border border-line bg-raised p-2">
          {/* oEmbed thumbnails are remote and tiny; next/image would need a remote pattern for one 120px image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={meta.thumbnailUrl} alt="" className="h-14 w-24 rounded object-cover" />
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium">{meta.title}</p>
            <p className="truncate text-muted">{meta.author}</p>
          </div>
        </div>
      ) : isLink ? (
        <p className="-mt-2 text-xs text-muted">OneClip gets this video when it starts making clips.</p>
      ) : null}

      <div className="grid gap-1.5 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor="clip-prompt" className="font-medium">What should the AI clip?</label>
          <span className="num text-xs text-muted">{clipPrompt.length ? clipPrompt.length + " / " + CLIP_PROMPT_LIMIT : "Optional"}</span>
        </div>
        <div className="min-w-0 rounded-xl border border-line bg-raised focus-within:border-tally/60">
          <textarea
            id="clip-prompt"
            name="clipPrompt"
            rows={3}
            maxLength={CLIP_PROMPT_LIMIT}
            value={clipPrompt}
            onChange={(e) => setClipPrompt(e.target.value)}
            aria-describedby="clip-prompt-hint"
            placeholder={twitch ? "Find the last play of each round and keep my reaction after the win. Skip the lobby." : "Find the moment the guest explains how they got their first customer. Keep the punchline."}
            className="block min-h-20 w-full resize-y bg-transparent px-3.5 py-2.5 text-fg placeholder:text-muted/70 focus-visible:outline-none"
          />
          <div className="mx-3 grid gap-2 border-t border-line py-3">
            <Segmented label="Editing method" options={[["template", "Built-in editor"], ["cli", "CLI agent"]] as const}
              value={s.planner === "template" ? "template" : "cli"}
              onChange={(mode) => setS({ ...s, planner: mode === "template" ? "template" : "", vision: "off" })} />
            {s.planner !== "template" && <AgentPicker value={s.planner} disabled={busy === "go"} onChange={(planner) => setS({ ...s, planner, vision: "off" })} />}
          </div>
        </div>
        <p id="clip-prompt-hint" className="text-xs text-muted">
          {clipPrompt.trim() ? "Your prompt goes to Jev and any selected AI editor. You may get fewer clips if only a few moments match." : "Describe a topic, quote or moment, or leave this blank for automatic highlights."}
        </p>
      </div>

      <Group title="Output">
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-1 accent-tally" checked={s.autoExport} onChange={(e) => setS({ ...s, autoExport: e.target.checked })} />
          <span className="grid gap-1 font-medium">Export HD videos automatically
            <span className="text-xs font-normal text-muted">Save checked MP4s to Exports after editing. Turn off to review the cuts first.</span>
          </span>
        </label>
        <Row label="Clip length">
          <Segmented label="How long?" options={PRESETS} value={s.preset} onChange={(preset) => setS({ ...s, preset })} />
        </Row>
        <div className="grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
          <Row label="Clip count">
            <div className="flex h-10 w-fit items-center gap-1 rounded-md bg-raised p-1">
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Fewer clips" disabled={s.topN <= TOP_N_MIN} onClick={() => setS({ ...s, topN: clampTopN(s.topN - 1) })}>
                <Minus aria-hidden />
              </Button>
              <output className="num w-8 text-center font-semibold" aria-live="polite">
                {s.topN}
              </output>
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More clips" disabled={s.topN >= TOP_N_MAX} onClick={() => setS({ ...s, topN: clampTopN(s.topN + 1) })}>
                <Plus aria-hidden />
              </Button>
            </div>
          </Row>
          <Row label="Aspect ratios" hint={`${s.topN} clips × ${s.ratios.length} ${s.ratios.length === 1 ? "shape" : "shapes"} = ${s.topN * s.ratios.length} videos`}>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Where will you post?">
              {RATIOS.map((r) => {
                const on = s.ratios.includes(r);
                return (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={on}
                    aria-disabled={on && s.ratios.length === 1 ? true : undefined}
                    onClick={() => setS({ ...s, ratios: toggleRatio(s.ratios, r) })}
                    className={cn(
                      "press inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-[0.8125rem] font-medium",
                      on ? "border-tally/50 bg-tally/15 text-tally-fg" : "border-line text-muted hover:text-fg",
                    )}
                  >
                    {on ? <Check className="size-3.5" aria-hidden /> : null}
                    <span title={PLACES[r]}>{r}</span>
                  </button>
                );
              })}
            </div>
          </Row>
        </div>
      </Group>

      <details className="group border-y border-line py-4">
        <summary className="flex items-center justify-between text-sm font-medium">Editing, captions & AI<ChevronDown className="size-4 group-open:rotate-180" /></summary>
        <div className="mt-4 grid gap-4">
        <Row label="Renderer">
          <Segmented label="Renderer" options={RENDERERS} value={s.renderer} onChange={(renderer) => setS({ ...s, renderer })} />
        </Row>
        <Field label="Edit style" hint={EDIT_HINTS[s.editStyle]}>
          <Select options={EDITS} value={s.editStyle} onChange={(e) => setS({ ...s, editStyle: e.target.value })} />
        </Field>
        <Field label="Subtitles" hint="English uses the video's own English subtitles when it has them, otherwise OneClip translates the words on this computer.">
          <Select options={CAPTIONS} value={s.captions} onChange={(e) => setS({ ...s, captions: e.target.value })} />
        </Field>
        <Field label="What kind of video is it?" hint="Helps Jev, OneClip's clip judge, spot the best part: the chorus of a song, the end of a story, the big play in a game.">
          <Select options={CONTENT} value={s.content} onChange={(e) => setS({ ...s, content: e.target.value })} />
        </Field>
        {s.planner.startsWith("claude-code") && <label className="flex items-start gap-2 text-sm">
          <input className="mt-1 accent-tally" type="checkbox" checked={s.vision !== "off"} onChange={(e) => setS({ ...s, vision: e.target.checked ? "agent" : "off" })} />
          Share sampled scene and export frames with Claude Code
        </label>}
      </div>
      </details>

      <p className="text-xs text-muted">
        Jev receives transcript excerpts and your prompt through One to rank clips. Usage may cost credits.{" "}
        {s.planner === "template" ? "The built-in editor uses local rules." : "Your agent also receives clip text and instructions."}{" "}
        <a href="/setup" target="_blank" rel="noopener" className="underline">Check setup</a>
      </p>
      <label className="flex items-start gap-2.5 text-sm">
        <input
          ref={ownership}
          type="checkbox"
          checked={authorized}
          onChange={(e) => {
            setAuthorized(e.target.checked);
            setNeedsTick(false);
          }}
          aria-describedby={needsTick ? "tick-first" : undefined}
          aria-invalid={needsTick || undefined}
          className="mt-0.5 size-4 accent-(--color-tally)"
        />
        <span>This is my video, or I have permission to use it</span>
      </label>
      {needsTick ? (
        <p id="tick-first" role="alert" className="-mt-3 text-sm font-medium text-bad">
          Tick this first
        </p>
      ) : null}

      {error ? <Notice>{error}</Notice> : null}

      <div className="flex items-center justify-end gap-4">
        <Button type="submit" className="w-full" variant="primary" loading={busy === "go"}>
          <Play aria-hidden />
          {twitch?.kind === "live" ? "Record and generate clips" : s.autoExport ? "Generate and export clips" : "Generate clips"}
        </Button>
      </div>
    </form>
  );
}
