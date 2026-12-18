"use client";

import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Notice } from "@/components/ui";
import { api } from "@/lib/utils";

export function DeleteProject({ id, title, home = false }: { id: string; title: string; home?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await api("/api/projects/" + id, { method: "DELETE", headers: { "x-oneclip-delete": id } });
      dialog.current?.close();
      if (!home) router.replace("/");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="icon" variant="ghost" className="shrink-0" title="Delete project" aria-label={"Delete project " + title}
        onClick={() => { setError(""); dialog.current?.showModal(); }}><Trash2 /></Button>
      <dialog ref={dialog} aria-label="Delete project" onCancel={(e) => { if (busy) e.preventDefault(); }}
        className="glass fixed m-auto w-[min(90vw,27rem)] rounded-xl p-6 text-fg backdrop:bg-black/75">
        <h2 className="text-lg font-semibold">Delete project?</h2>
        <p className="my-3 wrap-anywhere text-sm font-medium">{title}</p>
        <p className="mb-4 text-sm text-muted">Permanently remove the project, downloads, transcripts, B-roll copies, edits and exported videos. Original files outside OneClip stay on disk. This cannot be undone.</p>
        {error && <Notice>{error}</Notice>}
        <div className="mt-5 flex justify-end gap-2">
          <Button autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button variant="primary" onClick={remove} loading={busy}>Delete project</Button>
        </div>
      </dialog>
    </>
  );
}
