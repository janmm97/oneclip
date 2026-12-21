"use client";

import type { ClipCandidate, EditPlan, HookEvaluation } from "@oneclip/core/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectView } from "./server";
import { api } from "./utils";

export type View = ProjectView;
export type ClipRow = View["clips"][number] & { candidate: ClipCandidate; evaluation: HookEvaluation; plan: EditPlan | null };

/** Polls the project every 1.5s while anything is queued or running, then stops. */
export function useProject(id: string) {
  const [view, setView] = useState<View>();
  const [error, setError] = useState<string>();
  const request = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const data = await api<View>(`/api/projects/${id}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setView(data);
      setError(undefined);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (request.current === controller) request.current = undefined;
    }
  }, [id]);
  const active = !view || view.jobs.some((j) => j.status === "queued" || j.status === "running");
  useEffect(() => {
    setView(undefined);
    setError(undefined);
    void refresh();
    return () => request.current?.abort();
  }, [refresh]);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => {
      if (!request.current) void refresh();
    }, 1500);
    return () => clearInterval(t);
  }, [refresh, active]);
  return { view, error, refresh, clips: (view?.clips ?? []) as ClipRow[] };
}
