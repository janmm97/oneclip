"use client";

import { STAGE_LABELS, STAGES } from "@oneclip/core/browser";
import { Check, Film, RotateCw } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";
import { Button, ButtonLink, Meter, Notice } from "@/components/ui";
import { useProject } from "@/lib/use-project";
import { api, cn } from "@/lib/utils";
import { Results } from "./results";
import { DeleteProject } from "@/components/delete-project";

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { view, error, refresh, clips } = useProject(id);
  const [retrying, setRetrying] = useState(false);

  if (!view) return error ? <Notice>{error}</Notice> : <div className="glass h-40 animate-pulse rounded-lg" aria-label="Loading project" />;
  const exported = view.renders.filter((r) => r.status === "done").length;

  const analyze = [...view.jobs].reverse().find((j) => j.kind === "analyze");
  const analyzing = view.project.status === "queued" || view.project.status === "running";
  const detected = (view.project.sourceInfo as { content?: { summary: string; reasons: string[] } } | null)?.content;

  async function retry() {
    setRetrying(true);
    await api(`/api/projects/${id}`, { method: "POST" }).catch(() => undefined);
    await refresh();
    setRetrying(false);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg leading-tight font-semibold tracking-[-0.03em]">{view.project.title}</h1>
          {!detected && <p className="truncate text-xs text-muted">{view.project.fileName || view.project.sourceUrl}</p>}
          {detected ? (
            <p className="mt-1 truncate text-xs text-muted" title={detected.reasons.join("; ")}>
              {detected.summary}
            </p>
          ) : null}
        </div>
        <DeleteProject id={id} title={view.project.title} />
        {view.project.status === "ready" ? (
          <ButtonLink size="sm" href={`/projects/${id}/exports`} aria-label={`Exports: ${exported} ${exported === 1 ? "video" : "videos"} saved`}>
            <Film aria-hidden />
            Exports
            <span className="num rounded-full bg-raised px-2 py-0.5 text-xs text-muted">
              {exported}
            </span>
          </ButtonLink>
        ) : null}
      </div>

      {view.project.settings.clipPrompt ? (
        <details className="mb-3 text-sm text-muted">
          <summary className="cursor-pointer font-medium">Clip prompt</summary>
          <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{view.project.settings.clipPrompt}</p>
        </details>
      ) : null}
      {analyzing ? <Processing link={Boolean(view.project.sourceUrl)} stage={analyze?.stage ?? null} progress={analyze?.progress ?? 0} message={analyze?.message ?? "Waiting for the worker"} /> : null}

      {view.project.status === "failed" ? (
        <div className="mt-8 grid max-w-2xl gap-3">
          <Notice>
            <span className="whitespace-pre-wrap">{analyze?.error ?? view.project.error ?? "Something went wrong while making your clips."}</span>
          </Notice>
          <div className="flex gap-2">
            <Button onClick={retry} loading={retrying}>
              <RotateCw aria-hidden />
              Try again
            </Button>
            <ButtonLink href="/setup" variant="ghost">
              Check my computer
            </ButtonLink>
          </div>
        </div>
      ) : null}

      {view.project.status === "ready" ? (
        clips.length ? (
          <Results projectId={id} view={view} clips={clips} refresh={refresh} />
        ) : (
          <p className="glass mt-8 rounded-lg px-4 py-10 text-center text-sm text-muted">
            {view.project.settings.clipPrompt ? "No clips matched your prompt. Try a broader description in " : "No complete thoughts fit this clip length. Try a shorter preset from "}
            <Link href="/" className="text-fg underline underline-offset-4">
              a new project
            </Link>
            .
          </p>
        )
      ) : null}
    </div>
  );
}

function Processing({ link, stage, progress, message }: { link: boolean; stage: string | null; progress: number; message: string }) {
  const steps = STAGES.filter((s) => s !== "render" && (link || s !== "download"));
  const at = stage ? steps.indexOf(stage as (typeof steps)[number]) : -1;
  return (
    <section className="glass mt-8 max-w-2xl rounded-xl p-5" aria-live="polite">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium">{message}</p>
        <span className="num text-sm text-muted">{Math.round(progress * 100)}%</span>
      </div>
      <div className="mt-3">
        <Meter value={progress} tone="tally" label="Analysis progress" showValue={false} />
      </div>
      <ol className="mt-5 grid gap-2.5">
        {steps.map((s, i) => {
          const done = i < at;
          const now = i === at;
          return (
            <li key={s} className={cn("flex items-center gap-3 text-sm", done ? "text-fg" : now ? "text-fg" : "text-muted")}>
              <span className={cn("grid size-5 place-items-center rounded-full border", done ? "border-good bg-good/15 text-good" : now ? "tally-live border-tally bg-tally" : "border-line")}>
                {done ? <Check className="size-3" aria-hidden /> : null}
              </span>
              {STAGE_LABELS[s]}
              {now ? <span className="sr-only">(in progress)</span> : null}
            </li>
          );
        })}
      </ol>
      <p className="mt-5 text-xs text-muted">You can leave this page. The worker keeps going and picks up where it stopped after a restart.</p>
    </section>
  );
}
