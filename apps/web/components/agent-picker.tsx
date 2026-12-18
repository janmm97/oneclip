"use client";

import { Bot, Check, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import { api, cn } from "@/lib/utils";

const builtins = [
  ["auto", "Automatic"],
  ["astra", "GPT Astra · Latest"],
  ["muse", "Muse Wonder"],
  ["codex", "Codex"],
  ["claude-code", "Claude Code"],
  ["opencode", "OpenCode"],
  ["openrouter", "OpenRouter via One"],
  ["template", "Built-in rules"],
] as const;
type Discovery = { models: [string, string][]; astra: string; meta: boolean };

export function AgentPicker({ value, onChange, disabled, compact }: {
  value: string; onChange: (choice: string) => void; disabled?: boolean; compact?: boolean;
}) {
  const [data, setData] = useState<Discovery>();
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  async function refresh(manual: boolean) {
    setLoading(true);
    setMessage("");
    try {
      const result = await api<Discovery>("/api/models");
      setData(result);
      if (manual && !result.models.length) setMessage("No models found. Start Ollama or LM Studio, then refresh.");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void refresh(false); }, []);
  const options = [...builtins, ...(data?.models ?? [])];
  if (!options.some(([v]) => v === value)) options.push([value, value + " · unavailable"]);
  const selected = options.find(([id]) => id === value)?.[1] ?? value;
  const choices = (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center gap-1.5">
        <Bot className="size-4 text-muted" aria-hidden />
        <span className="mr-auto text-xs font-medium">Editing agent</span>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs" loading={loading} disabled={disabled}
          aria-label="Refresh local models" title="Start Ollama or LM Studio, then refresh to list local models" onClick={() => refresh(true)}>
          {!loading && <RefreshCw aria-hidden />}
          Refresh models
        </Button>
        {compact && <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Close agent picker" onClick={() => dialog.current?.close()}><X aria-hidden /></Button>}
      </div>
      <div role="group" aria-label="Editing agent" className="flex max-h-40 min-w-0 flex-wrap gap-1.5 overflow-y-auto p-1 -m-1">
        {options.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === value}
            disabled={disabled}
            title={label}
            onClick={() => {
              dialog.current?.close();
              if (id !== value) onChange(id);
            }}
            className={cn(
              "press inline-flex min-h-8 min-w-0 max-w-full items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium disabled:opacity-50",
              id === value ? "border-tally bg-tally text-tally-ink" : "border-line bg-panel text-muted hover:border-muted/60 hover:text-fg",
            )}
          >
            {id === value && <Check className="size-3.5 shrink-0" aria-hidden />}
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>
      {message && <p role="status" className="text-xs text-muted">{message}</p>}
    </div>
  );
  const hint = value === "muse" && data && !data.meta
    ? "Set META_API_KEY and restart OneClip to use Muse Wonder."
    : value === "astra" && data ? "Latest Astra via " + data.astra + "." + (data.astra === "OpenRouter via One" ? " Requires a connected OpenRouter account." : "") : "";
  return (
    <div className="min-w-0">
      {compact ? (
        <>
          <Button type="button" size="sm" disabled={disabled} aria-haspopup="dialog" aria-label={"Editing agent, " + selected}
            className="max-w-full gap-1.5 rounded-full px-2.5 text-xs" title={"Change editing agent · " + selected}
            onClick={() => dialog.current?.showModal()}>
            <Bot aria-hidden /><span className="truncate">{selected}</span><SlidersHorizontal aria-hidden />
          </Button>
          <dialog ref={dialog} aria-label="Choose editing agent" className="glass fixed m-auto w-[min(92vw,28rem)] rounded-xl p-4 text-fg backdrop:bg-black/65">
            {choices}
          </dialog>
        </>
      ) : choices}
      {hint && <p role="status" className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}
