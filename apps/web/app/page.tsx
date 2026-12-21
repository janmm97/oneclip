import { schema } from "@oneclip/core";
import { desc } from "drizzle-orm";
import { ChevronRight, Film, CircleCheck, CircleAlert, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui";
import { DeleteProject } from "@/components/delete-project";
import { app } from "@/lib/server";
import { NewProject } from "./new-project";

export const dynamic = "force-dynamic";

const TONE = { ready: "good", failed: "bad", queued: "neutral" } as const;
const STATUS: Record<string, string> = { ready: "Ready", failed: "Failed", queued: "Waiting" };

export default async function Home() {
  const { id, title, createdAt, status } = schema.projects;
  const projects = await app().db.select({ id, title, createdAt, status }).from(schema.projects).orderBy(desc(schema.projects.createdAt)).all();
  return (
    <div className="mx-auto grid max-w-[78rem] items-start gap-8 lg:grid-cols-[minmax(0,1.6fr)_minmax(19rem,1fr)] lg:gap-12 lg:pt-4">
      <section className="min-w-0">
        <h1 className="text-4xl font-semibold tracking-tight">New project</h1>
        <p className="mt-2 text-sm text-muted">Find highlights, arrange shots and fine-tune captions in the editor.</p>
        <NewProject />
      </section>
      <aside id="projects" aria-labelledby="recent" className="lg:sticky min-w-0 lg:top-6 lg:self-start">
        <div className="glass rounded-xl p-2">
          <h2 id="recent" className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">
            Recent projects
          </h2>
          {projects.length ? (
            <ul className="grid max-h-[72dvh] divide-y divide-line overflow-auto">
              {projects.map((p) => (
                <li key={p.id} className="flex min-w-0 items-center">
                  <Link href={`/projects/${p.id}`} className="press flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2.5 hover:bg-raised">
                    <span className="grid size-10 shrink-0 place-items-center rounded-md bg-raised text-muted">
                      {p.status === "ready" ? <Film className="size-5" /> : p.status === "failed" ? <CircleAlert className="size-4" /> : <LoaderCircle className="size-4 animate-spin" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.title}</span>
                      <span className="num text-xs text-muted">{new Date(p.createdAt).toLocaleString()}</span>
                    </span>
                    <Badge tone={TONE[p.status as keyof typeof TONE] ?? "info"}>{p.status === "ready" && <CircleCheck className="size-3" />}{STATUS[p.status] ?? "Working…"}</Badge>
                    <ChevronRight className="size-4 text-muted" aria-hidden />
                  </Link>
                  <DeleteProject id={p.id} title={p.title} home />
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-1 rounded-md border border-dashed border-line px-3 py-6 text-center text-sm text-muted">No projects yet. Run <code>pnpm demo</code> in the OneClip folder to try the editor without an account.</p>
          )}
        </div>
      </aside>
    </div>
  );
}
