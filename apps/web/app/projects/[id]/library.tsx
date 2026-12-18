"use client";

import { Film, Layers, Layers2, Plus, Search, Video } from "lucide-react";
import { useState, type DragEvent } from "react";
import type { ReactNode } from "react";
import type { SourceShot } from "@/lib/library";
import type { ClipRow } from "@/lib/use-project";
import { cn, fmtTime } from "@/lib/utils";

export const dragType = "application/x-oneclip";
export function dragItem(e: DragEvent, key: string) {
  e.dataTransfer.effectAllowed = key.startsWith("move-") ? "move" : "copy";
  e.dataTransfer.setData(dragType, key);
}

export function thumbnail(id: string, shot?: SourceShot) {
  return shot?.frame ? `/api/projects/${id}/library?frame=${shot.frame}` : undefined;
}

export function shotAt(shots: SourceShot[], t: number) {
  return shots.find((s) => s.cuts[0].start <= t && t < s.cuts[0].end);
}

function Still({ src, duration }: { src?: string; duration: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-sm bg-black text-white">
      {src && !failed ? <img src={src} loading="lazy" alt="" draggable={false} onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" /> : <Video className="size-5 opacity-60" />}
      <span className="num absolute right-1 bottom-1 rounded-sm bg-black/80 px-1 text-[11px]">{fmtTime(duration)}</span>
    </span>
  );
}

interface Props {
  broll: ReactNode;
  tab: string;
  setTab: (tab: string) => void;
  projectId: string;
  clips: ClipRow[];
  selected: string;
  shots?: SourceShot[];
  disabled: boolean;
  onSelect: (id: string) => void;
  onAdd: (key: string) => void;
}

export function LibraryPanel({ tab, setTab, broll, projectId, clips, selected, shots, disabled, onSelect, onAdd }: Props) {
  const [query, setQuery] = useState("");
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const items = shots?.map((s, i) => {
    const cut = s.cuts[0];
    const name = "Shot " + (i + 1);
    const text = s.description ?? s.captions.flatMap((p) => p.words.map((w) => w.text)).join(" ");
    return { ...s, name, text, cut };
  }).filter((s) => matches(s.name + " " + s.text));
  return (
    <aside aria-label="Media library" className="glass flex min-h-0 min-w-0 flex-col rounded-lg">
      <div className="flex justify-around gap-1 border-b border-line px-1">
        {([["shots", "Shots", Layers, shots?.length], ["clips", "Clips", Film, clips.length], ["broll", "B-roll", Layers2, undefined]] as const).map(([value, label, Icon, count]) => {
          return <button key={String(value)} aria-pressed={tab === value} onClick={() => { setTab(value); setQuery(""); }}
            className={cn("flex h-11 items-center gap-1 border-b-2 text-[13px] font-medium", tab === value ? "border-fg" : "border-transparent text-muted hover:text-fg")}>
            <Icon className="size-4" />{label} <span className="text-xs text-muted">{count}</span>
          </button>;
        })}
      </div>
      <div className={cn("min-h-0 flex-1 overflow-auto", tab !== "broll" && "hidden")}>{broll}</div>
      {tab !== "broll" && <><div className="p-3 text-xs text-muted">
        {tab === "shots" ? <label className="mb-2 flex items-center gap-2 rounded-md border border-line bg-raised px-2">
          <Search className="size-4 shrink-0" />
          <input className="h-8 w-full min-w-0 text-fg placeholder:text-muted" type="search" aria-label="Search shots" placeholder="Search shots or dialogue" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label> : null}
        {tab === "shots" ? "Drag to the timeline or click to append." : "Click to open, drag or use + to append."}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {tab === "shots" ? (
          <div className="grid grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-3 lg:grid-cols-2">
            {items?.map((s) => (
              <button key={s.key} disabled={disabled} draggable={!disabled} onDragStart={(e) => dragItem(e, s.key)} onClick={() => onAdd(s.key)}
                aria-label={`Append ${s.name}`} title={s.text || s.name}
                className="group relative min-w-0 cursor-grab! rounded-sm text-left active:cursor-grabbing! disabled:opacity-50">
                <Still src={thumbnail(projectId, s)} duration={s.cut.end - s.cut.start} />
                <span className="absolute top-1 right-1 rounded-sm bg-black/80 p-0.5 text-white group-hover:bg-white group-hover:text-black"><Plus className="size-3.5" /></span>
                <span className="mt-1 flex flex-wrap items-center justify-between text-xs">{s.name}<span className="num text-muted">{fmtTime(s.cut.start)}</span></span>
              </button>
            ))}
            {!items?.length && <p className="col-span-full py-5 text-center text-sm text-muted">{!shots ? "Loading shots…" : shots.length ? "No matching shots" : "Open Clips to browse this project."}</p>}
          </div>
        ) : (
          <ol className="grid gap-2">
            {clips.map((c) => {
              const key = "clip-" + c.id;
              const cut = c.plan?.cuts[0];
              const src = thumbnail(projectId, shotAt(shots ?? [], cut?.start ?? c.candidate.start));
              return (
                <li key={key} draggable={!!c.plan && !disabled} onDragStart={(e) => dragItem(e, key)}
                  className={cn("flex items-center rounded-md border p-1.5", selected === c.id ? "border-fg bg-raised" : "border-line hover:bg-raised")}>
                  <button className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-current={selected === c.id} onClick={() => onSelect(c.id)}>
                    <span className="w-[36%] shrink-0"><Still src={src} duration={c.plan?.outputDuration ?? c.candidate.duration} /></span>
                    <span className="min-w-0 text-xs"><span className="block font-semibold">Clip {c.rank} · {Math.round(c.evaluation.final * 100)}/100</span>
                      <span className="line-clamp-2 text-muted">{c.candidate.openingText || c.plan?.title}</span>
                    </span>
                  </button>
                  <button disabled={!c.plan || disabled} onClick={() => onAdd(key)} aria-label={`Append clip ${c.rank}`} className="rounded-sm p-1 hover:bg-line disabled:opacity-40"><Plus className="size-4" /></button>
                </li>
              );
            })}
          </ol>
        )}
      </div></>}
    </aside>
  );
}
