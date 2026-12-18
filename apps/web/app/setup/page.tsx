"use client";

import { CircleAlert, CircleCheck, CircleX, LogIn, LogOut, RefreshCw, Zap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Notice } from "@/components/ui";
import { api, cn } from "@/lib/utils";

interface Check {
  id: string;
  label: string;
  ok: boolean;
  required: boolean;
  detail: string;
  fix?: string;
}

export default function Setup() {
  const [checks, setChecks] = useState<Check[]>();
  const [busy, setBusy] = useState<"get" | "jev">();
  const [error, setError] = useState<string>();

  const run = useCallback(async (testJev: boolean) => {
    setBusy(testJev ? "jev" : "get");
    setError(undefined);
    try {
      setChecks((await api<{ checks: Check[] }>("/api/doctor", { method: testJev ? "POST" : "GET" })).checks);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  }, []);

  useEffect(() => void run(false), [run]);

  const blocking = checks?.filter((c) => c.required && !c.ok).length ?? 0;

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[clamp(1.9rem,1rem+2vw,3.25rem)] leading-tight font-bold tracking-[-0.03em]">Check my computer</h1>
          <p className="mt-1 text-sm text-muted">
            One and TypeSafe are needed for Jev scoring. Ollama, LM Studio and custom model servers can rank clips directly.
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => run(false)} loading={busy === "get"} disabled={!!busy}>
            <RefreshCw aria-hidden />
            Check again
          </Button>
          <Button onClick={() => run(true)} loading={busy === "jev"} disabled={!!busy}>
            <Zap aria-hidden />
            Test the clip judge (uses a tiny bit of credit)
          </Button>
        </div>
      </div>

      {error ? <div className="mt-6"><Notice>{error}</Notice></div> : null}

      {checks ? (
        <>
          <p className={cn("mt-6 text-sm font-medium", blocking ? "text-bad" : "text-good")}>
            {blocking ? `${blocking} checks need attention for the default workflow` : "Ready to make clips"}
          </p>
          <ul className="mt-3 divide-y divide-line glass rounded-xl">
            {checks.map((c) => {
              const Icon = c.ok ? CircleCheck : c.required ? CircleX : CircleAlert;
              return (
                <li key={c.id} className="flex gap-3 px-4 py-3">
                  <Icon className={cn("mt-0.5 size-4 shrink-0", c.ok ? "text-good" : c.required ? "text-bad" : "text-warn")} aria-label={c.ok ? "passes" : "fails"} />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="flex items-center gap-2 font-medium">
                      {c.label}
                      {!c.required ? <Badge>Nice to have</Badge> : null}
                    </p>
                    <p className="mt-0.5 break-words text-muted">{c.detail}</p>
                    {c.id === "youtube-login" ? (
                      <YouTubeSignIn signedIn={c.ok} onChange={() => run(false)} />
                    ) : !c.ok && c.fix ? (
                      <p className="mt-1 font-mono text-xs text-fg">{c.fix}</p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : !error ? (
        <ul className="glass mt-6 grid gap-px overflow-hidden rounded-xl" aria-label="Running checks">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="h-14 animate-pulse bg-panel" />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

interface YouTubeLogin {
  signedIn: boolean;
  state: "idle" | "waiting";
  error?: string;
}

/**
 * Sign in to YouTube once: OneClip opens YouTube's sign-in page in its own browser window,
 * and when you close it, saves the sign-in for downloading YouTube links.
 */
function YouTubeSignIn({ signedIn, onChange }: { signedIn: boolean; onChange: () => void }) {
  const [login, setLogin] = useState<YouTubeLogin>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  // The parent passes a new callback on every render; a ref keeps polling from restarting.
  const changed = useRef(onChange);
  changed.current = onChange;

  const stopPolling = useCallback(() => {
    clearInterval(timer.current);
    timer.current = undefined;
  }, []);

  const poll = useCallback(() => {
    stopPolling();
    timer.current = setInterval(async () => {
      try {
        const s = await api<YouTubeLogin>("/api/youtube-login");
        setLogin(s);
        if (s.state !== "waiting") {
          stopPolling();
          changed.current();
        }
      } catch (e) {
        stopPolling();
        setError((e as Error).message);
      }
    }, 2000);
  }, [stopPolling]);

  // Pick up a sign-in window that is already open (the page was reloaded while waiting).
  useEffect(() => {
    api<YouTubeLogin>("/api/youtube-login")
      .then((s) => {
        setLogin(s);
        if (s.state === "waiting") poll();
      })
      .catch(() => undefined);
    return stopPolling;
  }, [poll, stopPolling]);

  const act = async (action: "sign-in" | "sign-out") => {
    setBusy(true);
    setError(undefined);
    try {
      const s = await api<YouTubeLogin>("/api/youtube-login", { method: "POST", body: JSON.stringify({ action }) });
      setLogin(s);
      if (s.state === "waiting") poll();
      else changed.current();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const waiting = login?.state === "waiting";
  const problem = error ?? (!waiting ? login?.error : undefined);
  return (
    <div className="mt-2 grid gap-2">
      {waiting ? (
        <p className="text-fg">
          A browser window opened on YouTube&apos;s sign-in page. Sign in there (a spare Google account is safest), then <strong>close that window</strong>. OneClip saves the sign-in when it closes.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {signedIn ? (
          <>
            <Button size="sm" onClick={() => act("sign-in")} loading={busy || waiting} disabled={busy || waiting}>
              <LogIn aria-hidden />
              Sign in again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => act("sign-out")} disabled={busy || waiting}>
              <LogOut aria-hidden />
              Sign out
            </Button>
          </>
        ) : (
          <Button size="sm" variant="primary" onClick={() => act("sign-in")} loading={busy || waiting} disabled={busy || waiting}>
            <LogIn aria-hidden />
            {waiting ? "Waiting for the sign-in window to close…" : "Sign in to YouTube"}
          </Button>
        )}
      </div>
      {problem ? <Notice tone="warn">{problem}</Notice> : null}
    </div>
  );
}
