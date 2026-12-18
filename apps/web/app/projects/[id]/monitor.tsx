"use client";

import { type CaptionPosition, type EditPlan } from "@oneclip/core/browser";
import { Clip, planVideoConfig } from "@oneclip/remotion/compositions";
import { Player, type PlayerRef } from "@remotion/player";
import { Maximize, Pause, Play, StepBack, StepForward, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Button } from "@/components/ui";
import { fmtTime } from "@/lib/utils";

interface Props {
  plan: EditPlan;
  player: RefObject<PlayerRef | null>;
  projectId: string;
  disabled: boolean;
  at: number;
  onTime: (time: number) => void;
  onPosition: (pos: CaptionPosition) => void;
}

const clock = (s: number) => fmtTime(s) + "." + Math.floor((s % 1) * 10);
const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(value * 1000) / 1000));

export function Monitor({ plan, player, projectId, at, onTime, onPosition, disabled }: Props) {
  const { width, height, fps, durationInFrames } = planVideoConfig(plan);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [position, setPosition] = useState<CaptionPosition>();
  const drag = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const inputProps = useMemo(() => ({
    plan: position ? { ...plan, editing: { ...plan.editing, captionPosition: position } } : plan,
    src: "/api/media/source/" + projectId,
    brollUrls: Object.fromEntries((plan.broll ?? []).map((b) => [b.asset, "/api/projects/" + projectId + "/broll?asset=" + b.asset])),
  }), [plan, projectId, position]);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    onTime(p.getCurrentFrame() / fps);
    const update = (e: { detail: { frame: number } }) => onTime(e.detail.frame / fps);
    const play = () => setPlaying(true);
    const pause = () => setPlaying(false);
    p.addEventListener("frameupdate", update);
    p.addEventListener("play", play);
    p.addEventListener("pause", pause);
    return () => {
      p.removeEventListener("frameupdate", update);
      p.removeEventListener("play", play);
      p.removeEventListener("pause", pause);
    };
  }, [player, fps, onTime]);

  function start(e: PointerEvent<HTMLDivElement>) {
    const label = (e.target as Element).closest("[data-oneclip-caption]");
    if (disabled || !label || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    player.current?.pause();
    e.currentTarget.setPointerCapture(e.pointerId);
    const canvas = e.currentTarget.getBoundingClientRect();
    const box = label.getBoundingClientRect();
    drag.current = { x: e.clientX - box.left - box.width / 2 + canvas.left, y: e.clientY - box.top - box.height / 2 + canvas.top, width: canvas.width, height: canvas.height };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const x = (e.clientX - d.x) / d.width;
    setPosition({ x: Math.abs(x - 0.5) < 0.035 ? 0.5 : limit(x, 0.3, 0.7), y: limit((e.clientY - d.y) / d.height, 0.12, 0.88) });
  }

  function release(save: boolean) {
    if (drag.current && save && position) onPosition(position);
    drag.current = null;
    setPosition(undefined);
  }

  return (
    <section aria-label="Preview" className="glass flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg">
      <div className="grid min-h-0 flex-1 place-items-center bg-[radial-gradient(var(--color-line)_0.7px,transparent_0.7px)] bg-size-[14px_14px] p-3 [container-type:size]">
        <div className="relative overflow-hidden rounded-sm bg-black shadow-lg select-none [&_[data-oneclip-caption]]:touch-none [&_[data-oneclip-caption]]:cursor-move [&_[data-oneclip-caption]:hover]:outline-4 [&_[data-oneclip-caption]:hover]:outline-white/80"
          style={{ width: `min(100cqw, calc(100cqh * ${width / height}))`, aspectRatio: `${width} / ${height}` }}
          onPointerDownCapture={start} onPointerMove={move} onPointerUp={() => release(true)} onPointerCancel={() => release(false)}>
          <Player ref={player} component={Clip} inputProps={inputProps} compositionWidth={width} compositionHeight={height}
            initialFrame={plan.template === "storytelling-short" || plan.editing.transitionPreset === "fade" ? Math.min(durationInFrames - 1, Math.ceil(0.35 * fps)) : 0}
            fps={fps} durationInFrames={durationInFrames} acknowledgeRemotionLicense controls={false} clickToPlay={false}
            style={{ width: "100%", height: "100%" }} />
          {position && <div className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-white/60" />}
        </div>
      </div>
      <div className="flex items-center justify-between gap-1 border-t border-line px-2 py-1.5">
        <span className="num text-xs">{clock(at)} <span className="text-muted">/ {clock(plan.outputDuration)}</span></span>
        <div className="flex items-center">
          <Button size="icon" variant="ghost" aria-label="Previous frame" onClick={() => player.current?.seekTo(Math.max(0, Math.round(at * fps) - 1))}><StepBack /></Button>
          <Button size="icon" variant="primary" className="rounded-full" aria-label={playing ? "Pause" : "Play"} onClick={() => player.current?.toggle()}>
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <Button size="icon" variant="ghost" aria-label="Next frame" onClick={() => player.current?.seekTo(Math.min(durationInFrames - 1, Math.round(at * fps) + 1))}><StepForward /></Button>
        </div>
        <div className="flex">
          <Button size="icon" variant="ghost" aria-label={muted ? "Unmute" : "Mute"} onClick={() => {
            if (muted) player.current?.unmute();
            else player.current?.mute();
            setMuted(!muted);
          }}>{muted ? <VolumeX /> : <Volume2 />}</Button>
          <Button size="icon" variant="ghost" aria-label="Full screen" onClick={() => player.current?.requestFullscreen()}><Maximize /></Button>
        </div>
      </div>
    </section>
  );
}
