"use client";

import { Bot, Check, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { discoverCliAgents } from "@oneclip/core";
import { Button } from "./ui";
import { api, cn } from "@/lib/utils";

const builtins = [
  ["auto", "Automatic"],
  ["astra", "GPT Astra · Latest"],
  ["muse", "Muse Wonder"],
  ["openrouter", "OpenRouter via One"],
  ["template", "Built-in rules"],
] as const;
type Discovery = { models: [string, string][]; astra: string; meta: boolean };
type CliDiscovery = Awaited<ReturnType<typeof discoverCliAgents>>;

export function AgentPicker({ value, onChange, disabled, compact }: {
  value: string; onChange: (choice: string) => void; disabled?: boolean; compact?: boolean;
}) {
  const [data, setData] = useState<Discovery>();
  const [cli, setCli] = useState<CliDiscovery>();
  const [cliError, setCliError] = useState(false);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  async function refresh(manual: boolean) {
    setLoading(true);
    setMessage("");
    setCliError(false);
    await Promise.all([
      api<CliDiscovery>("/api/agents", { cache: "no-store" }).then(setCli).catch(() => {
        setCli(undefined);
        setCliError(true);
      }),
      api<Discovery>("/api/models", { cache: "no-store" }).then((result) => {
        setData(result);
        if (manual && !result.models.length) setMessage("No server models found. Start Ollama or LM Studio, then refresh.");
      }).catch((e) => setMessage(e.message)),
    ]);
    setLoading(false);
  }
  useEffect(() => { void refresh(false); }, []);
  const options = [...builtins, ...(data?.models ?? [])];
  const installed = cli?.agents.filter((agent) => agent.ok) ?? [];
  const current = cli?.agents.find((agent) => agent.id === value);
  const option = options.find(([id]) => id === value);
  const selected = current?.name ?? option?.[1] ?? value;
  const unavailable = current ? !current.ok : !!data && !!cli && !option;
  const summary = unavailable ? selected + " · unavailable" : selected;
  function choice(id: string, label: string, version?: string) {
    return (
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
        {version && <span className="num opacity-75">{version}</span>}
      </button>
    );
  }
  const choices = (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center gap-1.5">
        <Bot className="size-4 text-muted" aria-hidden />
        <span className="mr-auto text-xs font-medium">Editing agent</span>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs" loading={loading} disabled={disabled}
          aria-label="Refresh CLI agents and models" title="Check installed CLI agents and model servers again" onClick={() => refresh(true)}>
          {!loading && <RefreshCw aria-hidden />}
          Refresh
        </Button>
        {compact && <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Close agent picker" onClick={() => dialog.current?.close()}><X aria-hidden /></Button>}
      </div>
      <div role="group" aria-label="Installed CLI agents" className="grid min-w-0 gap-1.5">
        <p className="text-xs font-medium text-muted">Installed CLI agents</p>
        {installed.length ? (
          <div className="flex flex-wrap gap-1.5">
            {installed.map(({ id, name, version }) => choice(id, name, version))}
          </div>
        ) : (
          <p role="status" className="text-xs text-muted">
            {cliError ? "Couldn’t check CLI agents. Try refreshing." : !cli ? "Checking this computer…" :
              "No supported CLI agents found. Install Claude Code, Codex or OpenCode, then refresh."}
          </p>
        )}
        {!!cli?.other.length && <p className="text-xs text-muted">Also detected (view only) · {cli.other.join(", ")}</p>}
      </div>
      <div role="group" aria-label="Other editing options" className="flex max-h-40 min-w-0 flex-wrap gap-1.5 overflow-y-auto border-t border-line pt-2">
        {options.map(([id, label]) => choice(id, label))}
      </div>
      {unavailable && <p role="status" className="text-xs text-warn">{selected} is unavailable. Refresh or choose another agent.</p>}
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
          <Button type="button" size="sm" disabled={disabled} aria-haspopup="dialog" aria-label={"Editing agent, " + summary}
            className="max-w-full gap-1.5 rounded-full px-2.5 text-xs" title={"Change editing agent · " + summary}
            onClick={() => dialog.current?.showModal()}>
            <Bot aria-hidden /><span className="truncate">{summary}</span><SlidersHorizontal aria-hidden />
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
