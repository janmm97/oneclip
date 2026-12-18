"use client";

import { Film, Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Broll, BrollAsset, EditPlan, ManualEdit } from "@oneclip/core/browser";
import { Button, Input, Notice } from "@/components/ui";
import type { SourceShot } from "@/lib/library";
import { api, fmtTime } from "@/lib/utils";

type Props = {
  projectId: string;
  plan: EditPlan;
  at: number;
  shots: SourceShot[];
  disabled: boolean;
  seek: (t: number) => void;
  edit: (op: ManualEdit) => void;
  selected?: number;
  select: (i?: number) => void;
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function BrollPanel({ projectId, plan, shots, at, disabled, seek, edit, selected, select }: Props) {
  const url = "/api/projects/" + projectId + "/broll";
  const [assets, setAssets] = useState<BrollAsset[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const items = plan.broll ?? [];
  const active = selected === undefined ? undefined : items[selected];
  useEffect(() => {
    api<BrollAsset[]>(url).then(setAssets).catch((e) => setError(e.message));
  }, [url]);

  async function upload(files: File[]) {
    setBusy(true);
    setError("");
    try {
      for (const file of files) {
        const response = await fetch(url + "?name=" + encodeURIComponent(file.name), { method: "POST", body: file });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        setAssets((old) => [result, ...old]);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function apply(b: Broll, replace?: number) {
    const others = items.filter((_, i) => i !== replace);
    if (items.length >= 40 && replace === undefined) return setError("Up to 40 cutaways per clip.");
    const length = b.asset === "source" ? shots.at(-1)?.cuts[0].end ?? 0 : assets.find((a) => a.id === b.asset)?.duration ?? 0;
    if (b.at < 0 || b.offset < 0 || b.duration < 0.033 || b.duration + b.offset > length + 0.001 || b.at + b.duration > plan.outputDuration + 0.001)
      return setError("Check that the range fits both videos.");
    if (others.some((x) => x.at < b.at + b.duration - 0.001 && x.at + x.duration > b.at + 0.001))
      return setError("Move the playhead to an empty part of the B-roll track.");
    setError("");
    const broll = [...others, b].sort((a, b) => a.at - b.at);
    edit({ broll });
    select(broll.indexOf(b));
    seek(b.at);
  }

  function add(asset: string, duration: number, offset = 0) {
    const start = r3(at);
    const end = items.find((b) => b.at > start)?.at ?? plan.outputDuration;
    apply({ asset, at: start, offset, duration: r3(Math.min(3, duration, end - start)) });
  }

  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 p-3 text-xs">
      <input ref={picker} type="file" multiple accept=".mp4,.mov,.m4v,.webm,.mkv" className="hidden" onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (files.length) void upload(files);
      }} />
      <Button onClick={() => picker.current?.click()} loading={busy} variant="primary" size="sm"><Upload />{busy ? "Importing…" : "Browse videos"}</Button>
      <p className="text-muted">Add a silent cutaway at {fmtTime(at)}. Audio and captions continue. Imports keep the first 10 minutes, up to 512 MB per file.</p>
      {error && <Notice>{error}</Notice>}
      {active && <form className="grid gap-2 rounded-md border border-line p-2" key={JSON.stringify([selected, active])} onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        apply({ ...active, at: Number(data.get("at")), offset: Number(data.get("offset")), duration: Number(data.get("duration")) }, selected);
      }}>
        <div className="flex items-center justify-between font-medium">B-roll {selected! + 1}
          <Button type="button" variant="ghost" size="icon" className="size-6" aria-label="Remove B-roll" onClick={() => {
            edit({ broll: items.filter((_, i) => i !== selected) }); select(); setError("");
          }}><Trash2 /></Button>
        </div>
        {(["at", "offset", "duration"] as const).map((k) => <label key={k} className="flex items-center justify-between gap-1 text-muted">
          {{ at: "Timeline (s)", offset: "Source in (s)", duration: "Duration (s)" }[k]}
          <Input name={k} type="number" className="h-7 w-22 px-2 text-xs" min={0} step="any" required defaultValue={r3(active[k])} />
        </label>)}
        <Button type="submit" size="sm">Apply timing</Button>
      </form>}
      {assets.map((asset) => <div key={asset.id} className="grid gap-1">
        <video className="aspect-video w-full rounded-md bg-black" src={url + "?asset=" + asset.id} preload="metadata" controls muted playsInline />
        <div className="flex items-center gap-1"><span className="flex-1 truncate" title={asset.name}>{asset.name}</span>
          <Button size="sm" className="px-2 text-xs" onClick={() => add(asset.id, asset.duration)}><Plus />Add</Button>
        </div>
      </div>)}
      <h3 className="flex items-center gap-2 border-t border-line pt-3 font-medium"><Film className="size-4" />Project shots</h3>
      <div className="grid grid-cols-2 gap-2">
        {shots.map((s, i) => <button className="group grid gap-1 text-left" key={s.key} onClick={() => add("source", s.cuts[0].end - s.cuts[0].start, s.cuts[0].start)}>
          {s.frame && <img src={`/api/projects/${projectId}/library?frame=${s.frame}`} loading="lazy" alt="" className="aspect-video w-full rounded-sm object-cover group-hover:ring-1" />}
          <span className="flex items-center justify-between">Shot {i + 1}<Plus className="size-3" /></span>
        </button>)}
      </div>
    </fieldset>
  );
}
