"use client";

import { applyManualEdit, HOOK_TYPES, type HookType, planForRatio, ProjectSettingsSchema, type Ratio, WEIGHTS, type Arrangement, type EditPlan, type ManualEdit, type Library } from "@oneclip/core/browser";
import type { PlayerRef } from "@remotion/player";
import { Captions, Download, Eye, Meh, Redo2, RotateCcw, Save, SlidersHorizontal, Sparkles, ThumbsDown, ThumbsUp, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Meter, Notice, Select } from "@/components/ui";
import type { SourceShot } from "@/lib/library";
import type { ClipRow, View } from "@/lib/use-project";
import { api, cn } from "@/lib/utils";
import { EditChat } from "./edit-chat";
import { CaptionEditor, FrameEditor } from "./manual-editor";
import { markers, Timeline } from "./timeline";
import { LibraryPanel } from "./library";
import { BrollPanel } from "./broll";
import { Monitor } from "./monitor";

const DIMENSIONS: Record<keyof typeof WEIGHTS, string> = {
  hookStrength: "Grabs attention",
  standaloneClarity: "Easy to follow",
  narrativePayoff: "Good ending",
  novelty: "Something new",
  emotionalEngagement: "Makes you feel something",
  editingSuitability: "Easy to edit",
};
const hookName = (h: HookType) => (h === "none" ? "No clear hook" : h.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase()));

interface Step { edit: ManualEdit; plan: EditPlan; group?: string; time: number }
const panels = [["Assistant", Sparkles], ["Captions", Captions], ["Frame", SlidersHorizontal]] as const;

export function Results({ projectId, view, clips, refresh }: { projectId: string; view: View; clips: ClipRow[]; refresh: () => Promise<void> }) {
  const [selected, setSelected] = useState(clips[0].id);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [at, setAt] = useState(0);
  const [panel, setPanel] = useState<string>("Assistant");
  const [libraryTab, setLibraryTab] = useState("shots");
  const [selectedBroll, setSelectedBroll] = useState<number>();
  const [shots, setShots] = useState<SourceShot[]>();
  const player = useRef<PlayerRef>(null);
  const clip = clips.find((c) => c.id === selected) ?? clips[0];
  const settings = useMemo(() => ProjectSettingsSchema.parse(view.project.settings), [view.project.settings]);
  const ratios = settings.ratios;
  const [ratio, setRatio] = useState<Ratio>(ratios[0]);
  const source = view.project.sourceInfo as { width?: number; height?: number } | null;
  const url = "/api/projects/" + projectId;

  useEffect(() => {
    api<SourceShot[]>(url + "/library").then(setShots).catch((e) => { setShots([]); setError(e.message); });
  }, [url]);

  const library = useMemo(() => {
    const items: Library = new Map();
    for (const s of shots ?? []) items.set(s.key, s);
    for (const c of clips) if (c.plan) items.set("clip-" + c.id, c.plan);
    return items;
  }, [shots, clips]);

  const [history, setHistory] = useState<Step[]>([]);
  const [cursor, setCursor] = useState(0);
  const base = useRef<string>("");
  const dirty = cursor > 0;
  const plan = history[cursor - 1]?.plan ?? clip.plan;
  const shaped = useMemo(() => plan && planForRatio(plan, ratio, source), [plan, ratio, source]);
  const live = view.jobs.filter((j) => j.status === "queued" || j.status === "running");
  const editing = live.some((j) => j.kind === "edit" && j.clipId === clip.id);
  const rendering = live.find((j) => j.kind === "render" && j.clipId === clip.id);
  const locked = !!busy || editing;
  const last = view.renders.find((r) => r.clipId === clip.id);
  const blocks = useMemo(() => plan ? markers(plan) : [], [plan]);
  const shot = Math.max(0, blocks.findLastIndex((b) => b.start <= at + 0.001));

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function reset() {
    setHistory([]);
    setCursor(0);
    setError(undefined);
  }

  function select(id: string) {
    if (id === clip.id || busy) return;
    if (dirty && !window.confirm("Discard unsaved changes and open another clip?")) return;
    reset();
    setSelectedBroll(undefined);
    setSelected(id);
  }

  function seek(t: number) {
    const fps = shaped?.output.fps ?? 30;
    player.current?.pause();
    player.current?.seekTo(Math.max(0, Math.min(Math.ceil(t * fps), Math.round((plan?.outputDuration ?? 1) * fps) - 1)));
  }

  useEffect(() => {
    if (plan && at >= plan.outputDuration) seek(0);
  }, [plan, at]);

  function edit(op: ManualEdit, group?: string) {
    if (!plan || locked) return;
    try {
      const next = applyManualEdit(plan, op, library);
      if (next === plan) return;
      if (!dirty) base.current = JSON.stringify(clip.plan);
      const previous = history[cursor - 1];
      const time = Date.now();
      const combine = group && previous?.group === group && time - previous.time < 700;
      const steps = history.slice(0, combine ? cursor - 1 : cursor);
      if (steps.length >= 500) throw new Error("Save your changes to continue editing.");
      steps.push({ edit: op, plan: next, group, time });
      setHistory(steps);
      setCursor(steps.length);
      setError(undefined);
      const action = op.arrange;
      if (action || op.trim) {
        player.current?.pause();
        let i = 0;
        if (action?.kind === "insert") i = action.to;
        if (action?.kind === "move") i = action.to - Number(action.from < action.to);
        if (action?.kind === "remove") i = Math.min(next.cuts.length - 1, action.from);
        const t = action?.kind === "split" ? at : markers(next)[i]?.start ?? 0;
        requestAnimationFrame(() => player.current?.seekTo(Math.ceil(t * next.output.fps)));
      }
    } catch (e) {
      setError((e as Error).name === "ZodError" ? "This edit exceeds the clip limits. Try a shorter selection." : (e as Error).message);
    }
  }

  const arrange = (action: Arrangement) => edit({ arrange: action });
  const controls = shaped && { plan: shaped, at, shot, onEdit: edit, seek };

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (locked || e.target instanceof HTMLElement && e.target.closest("input, textarea, select, button, [contenteditable]")) return;
      if (e.code === "Space") { e.preventDefault(); player.current?.toggle(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setCursor((i) => Math.min(history.length, Math.max(0, i + (e.shiftKey ? 1 : -1))));
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [locked, history.length]);

  async function save(preview: boolean) {
    if (!dirty) return;
    await api(url + "/edit", { method: "PATCH", body: JSON.stringify({ clipId: clip.id, base: base.current, edits: history.slice(0, cursor).map((h) => h.edit), preview }) });
    await refresh();
    reset();
  }

  async function submit(instruction: string) {
    setBusy("assistant");
    try {
      await save(false);
      await api(url + "/edit", { method: "POST", body: JSON.stringify({ clipId: clip.id, instruction }) });
      reset();
      await refresh();
    } finally {
      setBusy(undefined);
    }
  }

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(undefined);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  const render = (quality: "preview" | "final", all = false) => act(all ? "all" : quality, async () => {
    await save(false);
    await api(url + "/render", { method: "POST", body: JSON.stringify({ quality, clipId: all ? undefined : clip.id, ratios: quality === "preview" ? [ratio] : ratios }) });
  });
  const rate = (rating: string) => act("rate", () => api("/api/feedback", { method: "POST", body: JSON.stringify({ projectId, clipId: clip.id, rating }) }));

  return (
    <div className="grid min-w-0 gap-2.5">
      <div className="glass flex flex-wrap items-center gap-1.5 rounded-lg p-2">
        <Select className="h-8 w-auto max-w-40 pl-2 font-medium" aria-label="Current clip" value={clip.id} onChange={(e) => select(e.target.value)}
          options={clips.map((c) => [c.id, "Clip " + c.rank])} disabled={!!busy} />
        <Select className="h-8 w-auto pl-2" aria-label="Preview shape" value={ratio} onChange={(e) => setRatio(e.target.value as Ratio)}
          options={ratios.map((r) => [r, r])} />
        <Button variant="ghost" size="icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={locked || !dirty} onClick={() => setCursor(cursor - 1)}><Undo2 /></Button>
        <Button variant="ghost" size="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={locked || cursor === history.length} onClick={() => setCursor(cursor + 1)}><Redo2 /></Button>
        <Button variant="ghost" size="icon" aria-label="Reset changes" title="Reset changes" disabled={locked || !dirty} onClick={() => setCursor(0)}><RotateCcw /></Button>
        <span className="num text-xs text-muted" role="status">{editing ? "Editing…" : dirty ? "Unsaved changes" : rendering ? `Rendering · ${Math.round(rendering.progress * 100)}%` : "Saved"}</span>
        <div className="ml-auto flex flex-wrap gap-1.5 max-sm:w-full max-sm:justify-between max-sm:[&_button]:px-2 max-sm:[&_button]:text-xs">
          <Button size="sm" variant="ghost" title="Render preview" aria-label="Render preview" onClick={() => render("preview")} loading={busy === "preview"} disabled={locked || !!rendering || !plan}><Eye /><span className="hidden sm:inline">Preview</span></Button>
          <Button size="sm" onClick={() => act("save", () => save(true))} loading={busy === "save"} disabled={locked || !dirty}><Save />Save<span className="-ml-1 hidden sm:inline"> changes</span></Button>
          <Button size="sm" variant="primary" onClick={() => render("final")} loading={busy === "final"} disabled={locked || !!rendering || !plan}><Download />Export</Button>
          <Button size="sm" onClick={() => render("final", true)} loading={busy === "all"} disabled={locked || live.length > 0}>Export all</Button>
        </div>
      </div>
      {error && <Notice>{error}</Notice>}
      {last?.status === "failed" && !rendering && <Notice tone="warn">Last render failed. {last.error}</Notice>}
      <div className={cn("grid min-w-0 grid-cols-1 gap-2.5 lg:grid-cols-[clamp(15rem,21vw,24rem)_minmax(0,1fr)_clamp(20rem,25vw,28rem)]",
        plan?.broll?.length ? "lg:grid-rows-[max(23rem,calc(100dvh_-_25.5rem))_auto]" : "lg:grid-rows-[max(25rem,calc(100dvh_-_23.5rem))_auto]")}>
        <div className="grid h-80 min-w-0 grid-rows-1 lg:order-first lg:h-auto">
          <LibraryPanel tab={libraryTab} setTab={setLibraryTab} broll={plan && <BrollPanel key={clip.id} projectId={projectId} plan={plan} at={at} disabled={locked} shots={shots ?? []} seek={seek} edit={edit} selected={selectedBroll} select={setSelectedBroll} />} clips={clips} projectId={projectId} selected={clip.id} shots={shots} disabled={locked || !plan}
            onSelect={select} onAdd={(key) => arrange({ kind: "insert", key, to: blocks.length })} />
        </div>
        <div className="order-first grid h-[58dvh] min-w-0 grid-rows-1 lg:order-none lg:h-auto">
          {shaped ? <Monitor key={clip.id} player={player} plan={shaped} projectId={projectId} at={at} onTime={setAt}
            onPosition={(captionPosition) => { edit({ captionPosition }); setPanel("Captions"); }} disabled={locked} />
            : <Notice>{clip.planError ?? "No edit plan for this clip."}</Notice>}
        </div>
        <aside className="glass flex h-[30rem] min-h-0 min-w-0 flex-col overflow-hidden rounded-lg lg:h-auto">
          <div className="flex shrink-0 justify-evenly border-b border-line px-1">
            {panels.map(([name, Icon]) => (
              <button key={name} aria-pressed={panel === name} onClick={() => setPanel(name)} className={cn("flex h-11 items-center gap-1.5 border-b-2 px-1 text-[13px] font-medium", panel === name ? "border-fg" : "border-transparent text-muted hover:text-fg")}>
                <Icon className="size-4" />{name}
              </button>
            ))}
          </div>
          <div className={cn("min-h-0 flex-1", panel !== "Assistant" && "hidden")}>
            <EditChat planner={settings.planner} key={clip.id} projectId={projectId} clipId={clip.id} jobs={view.jobs} refresh={refresh} submit={submit} dirty={dirty} disabled={locked || !plan} />
          </div>
          {panel !== "Assistant" && controls && <fieldset key={clip.id} disabled={locked} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            {panel === "Captions" ? <CaptionEditor {...controls} /> : <FrameEditor {...controls} />}
          </fieldset>}
        </aside>
        {plan && <div className="order-first min-w-0 lg:order-none lg:col-span-3">
          <Timeline plan={plan} projectId={projectId} shots={shots ?? []} at={at} shot={shot} seek={seek} disabled={locked}
            onBroll={(i) => { setSelectedBroll(i); seek(plan.broll![i].at); setLibraryTab("broll"); }} onArrange={arrange} onCaption={(t) => { seek(t); setPanel("Captions"); }} />
        </div>}
      </div>
      <section className="flex flex-wrap items-start gap-2 px-2 pt-1">
        <details className="group min-w-0 flex-1 text-sm">
          <summary className="flex min-h-9 cursor-pointer flex-wrap items-center gap-2 text-muted hover:text-fg">
            {clip.evaluation.model === "demo" ? "Example scores" : "Why this clip?"}
            <Badge tone="tally">{hookName(clip.evaluation.hookType)}</Badge>
            {clip.evaluation.promptMatch !== undefined ? <Badge>{Math.round(clip.evaluation.promptMatch * 100)}% prompt match</Badge> : null}
            {clip.evaluation.penalties.map((p) => (
              <Badge key={p} tone="warn">
                {p}
              </Badge>
            ))}
          </summary>
          <div className="mt-3 grid gap-4">
            {clip.evaluation.hookType !== "none" ? <p className="text-muted">{HOOK_TYPES[clip.evaluation.hookType]}</p> : null}
            <dl className="grid gap-2 sm:grid-cols-2 sm:gap-x-6">
              {(Object.keys(DIMENSIONS) as (keyof typeof WEIGHTS)[]).map((d) => (
                <div key={d} className="grid grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-3">
                  <dt className="text-muted">
                    {DIMENSIONS[d]}
                  </dt>
                  <dd>
                    <Meter value={clip.evaluation.scores[d]} label={DIMENSIONS[d]} />
                  </dd>
                </div>
              ))}
              <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-3">
                <dt className="text-muted">Makes sense on its own</dt>
                <dd>
                  <Meter value={clip.evaluation.contextIntegrity} label="Makes sense on its own" />
                </dd>
              </div>
              <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-3">
                <dt className="font-medium">Overall</dt>
                <dd>
                  <Meter value={clip.evaluation.final} label="Overall" tone="tally" />
                </dd>
              </div>
            </dl>
            <div>
              <p className="text-muted">What's said</p>
              <p className="mt-1 max-h-48 overflow-auto leading-relaxed">{clip.candidate.transcript}</p>
            </div>
          </div>
        </details>
        <div className="ml-auto flex items-center gap-1" role="group" aria-label="Rate this pick">
            <span className="mr-1 text-xs text-muted">Like this clip?</span>
            {(
              [
                ["good", ThumbsUp, "text-good"],
                ["average", Meh, "text-warn"],
                ["bad", ThumbsDown, "text-bad"],
              ] as const
            ).map(([r, Icon, tone]) => (
              <Button key={r} size="icon" variant="ghost" aria-label={r} aria-pressed={clip.rating === r} onClick={() => rate(r)} disabled={!!busy} className={cn(clip.rating === r && `bg-raised ${tone}`)}>
                <Icon aria-hidden />
              </Button>
            ))}
          </div>
      </section>
    </div>
  );
}
