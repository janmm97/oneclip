"use client";

import { Bot, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CliModel, discoverCliAgents } from "@oneclip/core";
import { cliSelection } from "@oneclip/core/browser";
import { Button } from "./ui";
import { api, cn } from "@/lib/utils";

const otherChoices = [
  ["auto", "Automatic"],
  ["astra", "GPT Astra · Latest (API)"],
  ["muse", "Muse Wonder"],
  ["openrouter", "OpenRouter via One"],
  ["template", "Built-in rules"],
] as const;
type Discovery = { models: [string, string][]; astra: string; meta: boolean };
type CliDiscovery = Awaited<ReturnType<typeof discoverCliAgents>>;
type Catalog = { agent: string; models: CliModel[]; error?: string };
const control = "h-9 w-full min-w-0 truncate rounded-md border border-line bg-panel px-2 text-sm text-fg disabled:opacity-60";

export function AgentPicker({ value, onChange, disabled, compact }: {
  value: string; onChange: (choice: string) => void; disabled?: boolean; compact?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // In Assistant, save the agent and model together only after the user confirms.
  const [draft, setDraft] = useState<string>();
  const choice = draft ?? value;
  const select = compact ? setDraft : onChange;
  const cli = cliSelection(choice);
  const agent = cli?.id ?? choice;
  const [data, setData] = useState<Discovery>();
  const [detected, setDetected] = useState<CliDiscovery>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [scan, setScan] = useState(0);
  const [checking, setChecking] = useState(true);
  const [cliError, setCliError] = useState(false);
  const [serverError, setServerError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: "no-store" } as const;
    setChecking(true);
    setCliError(false);
    setServerError("");
    void Promise.all([
      api<CliDiscovery>("/api/agents", options).then(setDetected).catch(() => {
        if (!controller.signal.aborted) setCliError(true);
      }),
      api<Discovery>("/api/models", options).then(setData).catch((e) => {
        if (!controller.signal.aborted) setServerError(e.message);
      }),
    ]).then(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [scan]);

  const installed = detected?.agents.filter((a) => a.ok) ?? [];
  const active = installed.find((a) => a.id === agent);
  const query = active?.id;
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    setCatalog(undefined);
    void api<{ models: CliModel[] }>("/api/agents/models?agent=" + encodeURIComponent(query), {
      signal: controller.signal, cache: "no-store",
    }).then(({ models }) => setCatalog({ agent: query, models })).catch((e) => {
      if (!controller.signal.aborted) setCatalog({ agent: query, models: [], error: e.message });
    });
    return () => controller.abort();
  }, [query, scan]);

  const options = [...otherChoices, ...(data?.models ?? [])];
  const label = (id: string) => detected?.agents.find((a) => a.id === id)?.name ?? options.find(([v]) => v === id)?.[1] ?? id;
  const missing = !!agent && !active && !options.some(([id]) => id === agent);
  const current = catalog?.agent === query ? catalog : undefined;
  const models = current?.models ?? [];
  const loading = !!active && !current;
  const validModel = models.some((m) => m.id === cli?.model);
  const saved = cliSelection(value);
  const savedLabel = saved ? [label(saved.id), saved.model].filter(Boolean).join(" · ") : label(value);
  const summary = missing && !checking && choice === value ? savedLabel + " · unavailable" : savedLabel;

  function pickerHint() {
    if (cliError) return "Couldn’t check installed agents. Try refreshing.";
    if (missing && !checking) return label(agent) + " is unavailable. Refresh or choose another agent.";
    if (current?.error) return current.error;
    if (current && !models.length) return "No models found. Check your CLI sign-in and refresh.";
    if (current && cli?.model && !validModel) return "This model is no longer listed. Choose a model or refresh.";
    if (choice === "muse" && data && !data.meta) return "Set META_API_KEY and restart OneClip to use Muse Wonder.";
    if (choice === "astra" && data) return "Latest Astra via " + data.astra + ".";
    if (!checking && !installed.length && !choice) return "No supported CLI agents detected. Install Claude Code, Codex or OpenCode, then refresh.";
    return serverError;
  }
  const hint = pickerHint();

  const choices = (
    <div className="grid min-w-0 gap-2">
      <div className="flex items-center gap-1.5">
        <Bot className="size-4 text-muted" aria-hidden />
        <span className="mr-auto text-xs font-medium">Editing agent</span>
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs" loading={checking || loading} disabled={disabled}
          aria-label="Refresh CLI agents and models" onClick={() => setScan((n) => n + 1)}>
          {!checking && !loading && <RefreshCw aria-hidden />} Refresh
        </Button>
        {compact && <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Close agent picker" onClick={() => dialog.current?.close()}><X aria-hidden /></Button>}
      </div>
      <div className={cn("grid min-w-0 gap-2", !compact && (cli || !agent) && "sm:grid-cols-2")}>
        <label className="grid min-w-0 gap-1 text-xs text-muted">Agent
          <select className={control} required={!compact} disabled={disabled} value={missing ? "" : agent} onChange={(e) => select(e.target.value)}>
            <option value="" disabled>{missing ? label(agent) : "Choose an agent"}</option>
            {!!installed.length && <optgroup label="Installed CLI agents">
              {installed.map(({ id, name, version }) => <option key={id} value={id}>{name}{version && " · " + version}</option>)}
            </optgroup>}
            {!!data?.models.length && <optgroup label="Model servers">
              {data.models.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </optgroup>}
            <optgroup label="Other options">
              {otherChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </optgroup>
            {!!detected?.other.length && <optgroup label="Other detected commands" disabled>
              {detected.other.map((name) => <option key={name} value={name}>{name}</option>)}
            </optgroup>}
          </select>
        </label>
        {(cli || !agent) && <label className="grid min-w-0 gap-1 text-xs text-muted">Model
          <select className={control} required={!compact} disabled={disabled || !cli} value={validModel ? cli?.model : ""}
            onChange={(e) => select(agent + ":" + e.target.value)}>
            <option value="" disabled>{loading ? "Loading models…" : cli?.model ?? "Choose a model"}</option>
            {models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>}
      </div>
      {hint && <p role="status" className="text-xs text-muted">{hint}</p>}
      {compact && <Button type="button" variant="primary" size="sm" className="justify-self-end"
        disabled={disabled || missing || !choice || choice === value || (!!cli && !validModel)}
        onClick={() => { dialog.current?.close(); onChange(choice); }}>Apply</Button>}
    </div>
  );

  if (!compact) return choices;
  return (
    <div className="min-w-0">
      <Button type="button" size="sm" disabled={disabled} aria-haspopup="dialog" aria-label={"Editing agent, " + summary}
        className="max-w-full gap-1.5 rounded-full px-2.5 text-xs" title={"Change editing agent · " + summary}
        onClick={() => dialog.current?.showModal()}>
        <Bot aria-hidden /><span className="truncate">{summary}</span><SlidersHorizontal aria-hidden />
      </Button>
      <dialog ref={dialog} onClose={() => setDraft(undefined)} aria-label="Choose editing agent" className="glass fixed m-auto w-[min(92vw,28rem)] rounded-xl p-4 text-fg backdrop:bg-black/65">
        {choices}
      </dialog>
    </div>
  );
}
