"use client";

import { CLIP_PROMPT_LIMIT, CONTENT_TYPES, DURATION_PRESETS, extractYouTubeId, RATIOS, twitchSource, TWITCH_CAPTURE_MINUTES, type Ratio, type YouTubeMeta } from "@oneclip/core/browser";
import { Check, ChevronDown, Link2, Minus, Play, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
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
  ["ffmpeg", "Simple (faster)"],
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
  ["auto", "Match the kind of video"],
  ["streamer", "Streamer: your facecam over the game"],
  ["irl", "IRL: long takes with punch-ins"],
  ["general", "Fast: quick cuts and key words"],
  ["classic", "Classic"],
] as const;
const EDIT_HINTS: Record<string, string> = {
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
  const [clipPrompt, setClipPrompt] = useState("");
  const [minutes, setMinutes] = useState(String(TWITCH_CAPTURE_MINUTES[0]));
  const [meta, setMeta] = useState<YouTubeMeta>();
  const [authorized, setAuthorized] = useState(false);
  const [s, setS] = useState({ preset: "standard", topN: 5, renderer: "remotion", planner: "template", vision: "off", captions: "english", content: "auto", editStyle: "auto", ratios: ["9:16"] as Ratio[] });
  const [busy, setBusy] = useState<"meta" | "go">();
  const [error, setError] = useState<string>();
  const [needsTick, setNeedsTick] = useState(false);
  const ownership = useRef<HTMLInputElement>(null);

  const clean = source.trim().replace(/^"|"$/g, "");
  const twitch = twitchSource(clean);
  const isLink = /^https?:\/\//i.test(clean);

  /** YouTube links get a title/thumbnail preview; other links show theirs once downloaded. */
  async function lookup() {
    if (!extractYouTubeId(clean)) return setMeta(undefined);
    setBusy("meta");
    setError(undefined);
    try {
      setMeta(await api<YouTubeMeta>("/api/youtube", { method: "POST", body: JSON.stringify({ url: clean }) }));
    } catch (e) {
      setMeta(undefined);
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (twitch?.kind === "invalid") return setError("Paste a Twitch channel, video or clip link.");
    if (!authorized) {
      setNeedsTick(true);
      return ownership.current?.focus();
    }
    setBusy("go");
    setError(undefined);
    try {
      const { projectId } = await api<{ projectId: string }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          sourcePath: twitch?.url ?? clean, authorized, youtubeUrl: extractYouTubeId(clean) ? clean : "",
          settings: { ...s, clipPrompt: clipPrompt.trim() || undefined, twitchMinutes: twitch?.kind === "live" ? Number(minutes) : undefined },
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
      <Field
        label="Video link or file path"
        hint="Paste a YouTube link, Twitch channel, VOD, clip, other video URL or local file path."
      >
        <div className="flex gap-2">
          <Input
            required
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setError(undefined);
              setMeta(undefined);
            }}
            onBlur={lookup}
            placeholder="https://youtu.be/…  or  C:\Videos\episode-12.mp4"
            spellCheck={false}
            className="min-w-0"
          />
          {extractYouTubeId(clean) ? <Button type="button" onClick={lookup} loading={busy === "meta"} aria-label="Preview video">
            <Link2 aria-hidden />
          </Button> : null}
        </div>
      </Field>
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
          <Segmented label="Caption style" options={RENDERERS} value={s.renderer} onChange={(renderer) => setS({ ...s, renderer })} />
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
          {twitch?.kind === "live" ? "Record and generate clips" : "Generate clips"}
        </Button>
      </div>
    </form>
  );
}
