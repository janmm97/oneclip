"use client";

import { EDIT_EXAMPLES } from "@oneclip/core/browser";
import { Check, CornerDownLeft, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AgentPicker } from "@/components/agent-picker";
import { Button, Notice } from "@/components/ui";
import type { View } from "@/lib/use-project";
import { api, cn } from "@/lib/utils";

type Job = View["jobs"][number];
const busy = (j?: Job) => j?.status === "queued" || j?.status === "running";

function Steps({ edit, render }: { edit: Job; render?: Job }) {
  const steps = edit.log ?? [];
  const lines = busy(edit) && !steps.length ? [edit.message ?? "Starting up…"] : steps;
  return (
    <ol className="grid gap-1.5 text-sm">
      {lines.map((line, i) => {
        const live = busy(edit) && i === lines.length - 1;
        return (
          <li key={i} className={cn("flex items-start gap-2", live ? "text-fg" : "text-muted")}>
            <span className={cn("mt-1 grid size-3.5 shrink-0 place-items-center rounded-full", live ? "tally-live bg-tally" : "bg-good/15 text-good")}>
              {live ? null : <Check className="size-2.5" aria-hidden />}
            </span>
            {line}
          </li>
        );
      })}
      {edit.status === "failed" ? (
        <li className="flex items-start gap-2 text-bad">
          <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="whitespace-pre-wrap">{edit.error}</span>
        </li>
      ) : null}
      {edit.status === "done" && render ? (
        <li className={cn("flex items-start gap-2", busy(render) ? "text-fg" : render.status === "failed" ? "text-bad" : "text-muted")}>
          <span className={cn("mt-1 grid size-3.5 shrink-0 place-items-center rounded-full", busy(render) ? "tally-live bg-tally" : render.status === "failed" ? "bg-bad/15" : "bg-good/15 text-good")}>
            {render.status === "done" ? <Check className="size-2.5" aria-hidden /> : null}
          </span>
          {busy(render) ? `${render.message ?? "Making the preview"} · ${Math.round((render.progress ?? 0) * 100)}%` : render.status === "done" ? "New preview ready" : `Couldn't make the preview: try again. ${render.error ?? ""}`}
        </li>
      ) : null}
    </ol>
  );
}

/** Chat with the editor about one clip: each request becomes an edit job whose steps stream in as the worker makes them. */
export function EditChat({ planner, projectId, clipId, jobs, refresh, submit, dirty, disabled }: { planner: string; projectId: string; clipId: string; jobs: Job[]; refresh: () => Promise<void>; submit: (instruction: string) => Promise<void>; dirty: boolean; disabled: boolean }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const feed = useRef<HTMLOListElement>(null);
  const edits = jobs.filter((j) => j.kind === "edit" && j.clipId === clipId);
  const working = edits.some(busy);
  const renderAfter = (e: Job) => jobs.find((j) => j.kind === "render" && j.clipId === clipId && j.quality === "preview" && j.createdAt >= e.createdAt);
  const progress = edits.reduce((n, e) => n + (e.log?.length ?? 0), 0) + jobs.filter(busy).length;
  const [agent, setAgent] = useState<string>();

  // Say up front who will make the change: the user's own agent, or only the built-in rules.
  useEffect(() => {
    api<{ agents: string[]; aiOff: boolean }>(`/api/projects/${projectId}/edit`)
      .then((r) => setAgent(r.agents[0] ? `${r.agents[0]}` : r.aiOff ? "Built-in rules · AI off" : "Built-in rules only"))
      .catch(() => setAgent(undefined));
  }, [projectId, planner]);

  // Scroll to the newest step whenever one arrives.
  useEffect(() => {
    feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" });
  }, [progress]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const instruction = text.trim();
    if (!instruction || working || sending || disabled) return;
    setSending(true);
    setError(undefined);
    try {
      await submit(instruction);
      setText("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function changeAgent(choice: string) {
    setSending(true);
    setError(undefined);
    try {
      await api(`/api/projects/${projectId}/edit`, { method: "PUT", body: JSON.stringify({ planner: choice }) });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-labelledby="edit-chat" className="flex h-full min-h-0 flex-col">
      <h2 id="edit-chat" className="sr-only">Edit assistant</h2>

      <ol ref={feed} className="grid flex-1 content-start gap-4 overflow-y-auto px-4 py-4" aria-live="polite">
        {edits.length ? (
          edits.map((e) => (
            <li key={e.id} className="grid min-w-0 gap-2 wrap-anywhere">
              <p className="ml-8 justify-self-end rounded-[1.1rem] rounded-br-md bg-fg px-3.5 py-2 text-sm text-bg wrap-anywhere">{e.instruction}</p>
              <Steps edit={e} render={renderAfter(e)} />
            </li>
          ))
        ) : (
          <li className="grid gap-3 text-sm text-muted">
            <p>Describe a change to this clip. Use shot numbers from the timeline.</p>
            <div className="flex flex-wrap gap-1.5">
              {EDIT_EXAMPLES.slice(0, 6).map((x) => (
                <button key={x} onClick={() => setText(x)} className="press rounded-md border border-line bg-raised px-3 py-1 text-xs text-fg transition-colors duration-150 hover:border-tally/60">
                  {x}
                </button>
              ))}
            </div>
          </li>
        )}
      </ol>

      <form onSubmit={send} className="grid min-w-0 shrink-0 grid-cols-1 gap-2 border-t border-line p-3">
        {dirty && <p className="text-xs text-muted">Sending saves your timeline first.</p>}
        {error ? <Notice>{error}</Notice> : null}
        <label htmlFor="edit-input" className="sr-only">
          What should change?
        </label>
        <div className="min-w-0 rounded-xl border border-line bg-raised focus-within:border-tally/60">
          <textarea
            id="edit-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) send(e);
            }}
            maxLength={500}
            rows={2}
            placeholder={working ? "Wait for this edit to finish…" : "Describe an edit…"}
            className="block w-full resize-none bg-transparent px-3 py-2 text-sm placeholder:text-muted focus-visible:outline-none"
          />
          <div className="flex items-start justify-between gap-2 p-2 pt-1">
            <AgentPicker compact value={planner} disabled={working || disabled || sending} onChange={changeAgent} />
            <Button type="submit" size="sm" variant="primary" className="shrink-0 rounded-full" loading={sending} disabled={!text.trim() || working || disabled}>
              <CornerDownLeft aria-hidden />
              Send
            </Button>
          </div>
        </div>
        <div className="flex min-w-0 justify-between gap-2 text-xs text-muted">
          {(working || planner === "auto") && <span className="truncate">{working ? "Working on it…" : agent}</span>}
          <span className="num ml-auto shrink-0">{text.length > 400 ? `${text.length}/500` : "Shift+Enter for a new line"}</span>
        </div>
      </form>
    </section>
  );
}
