import { camAt, closeUp, cropAt, splitAt, visibleWidth } from "../plan/frame.ts";
import type { EditPlan, Frame } from "../plan/schema.ts";
import { runProcess } from "../proc.ts";
import { findCams } from "./facecam.ts";
import { type FaceBox, facesAt } from "./faces.ts";

type Cut = EditPlan["cuts"][number];
interface Size {
  width: number;
  height: number;
}

/** Shot-change times (source seconds) from FFmpeg `showinfo` output of a window that starts at `offset`. */
export function parseShowinfo(stderr: string, offset: number): number[] {
  return [...stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Math.round((offset + Number(m[1])) * 1000) / 1000);
}

/**
 * Hard cuts inside [start, end] of the source, found on a small copy of the picture.
 * 0.15, not FFmpeg's usual 0.3: on a 160 px copy, cuts between similar podcast angles
 * score 0.24–0.29 while a talking shot stays under 0.08.
 */
export async function shotChanges(ffmpeg: string, sourcePath: string, start: number, end: number, threshold = 0.15): Promise<number[]> {
  const r = await runProcess(
    ffmpeg,
    ["-hide_banner", "-nostats", "-ss", start.toFixed(3), "-t", (end - start).toFixed(3), "-i", sourcePath, "-an", "-vf", `scale=160:-2,select='gt(scene,${threshold})',showinfo`, "-f", "null", "-"],
    { timeoutMs: 5 * 60_000 },
  );
  return r.code === 0 ? parseShowinfo(r.stderr, start) : [];
}

/** Cuts split where the shot changes, so each piece shows one shot and can be framed on its own. Pieces shorter than `minPiece` aren't split off. */
export function splitAtShots(cuts: Cut[], changes: number[], minPiece = 0.5, max = 200): Cut[] {
  const out: Cut[] = [];
  for (const c of cuts) {
    let from = c.start;
    for (const t of changes) {
      if (t - from < minPiece || c.end - t < minPiece || out.length >= max - 1) continue;
      out.push({ ...c, start: from, end: t, ...(c.audioFrom !== undefined ? { audioFrom: c.audioFrom + (from - c.start) } : {}) });
      from = t;
    }
    out.push({ ...c, start: from, ...(c.audioFrom !== undefined ? { audioFrom: c.audioFrom + (from - c.start) } : {}) });
  }
  return out;
}

/**
 * The framing for one shot from the faces seen in a few of its frames (source fractions). It always fills the
 * vertical frame (never letterboxes) and keeps faces big:
 * - no faces: `crop` in the centre;
 * - the people fit in one crop: `crop` centred on them, zoomed in when their faces are small;
 * - two people too far apart for one crop: `split`, one on top, one below (a reaction stays in view),
 *   zoomed so each face fills about FACE_SHARE of its half;
 * - a spread-out group (or samples that disagree): `crop` on the biggest face, the likely speaker.
 * A split needs two people in every sample: if the samples disagree, the piece holds a shot
 * change the detector missed, and a split would show the same person twice.
 */
export function chooseFrame(samples: FaceBox[][], src: Size, out: Size): Frame {
  const all = samples.flat();
  if (!all.length) return cropAt(0.5, src, out);
  const height = (f: FaceBox) => f.y1 - f.y0;
  const tallest = Math.max(...all.map(height));
  const seen = samples.map((s) => s.filter((f) => height(f) >= tallest * 0.45).sort((a, b) => a.x0 - b.x0)).filter((s) => s.length);
  const people = seen.flat();
  const x0 = Math.min(...people.map((f) => f.x0));
  const x1 = Math.max(...people.map((f) => f.x1));
  const avg = (fs: FaceBox[], v: (f: FaceBox) => number) => fs.reduce((t, f) => t + v(f), 0) / fs.length;
  const cy = (f: FaceBox) => (f.y0 + f.y1) / 2;
  if (x1 - x0 <= visibleWidth(src, out) * 0.85) return cropAt((x0 + x1) / 2, src, out, { h: tallest, cy: avg(people, cy), span: x1 - x0 });
  if (seen.length === samples.length && seen.every((s) => s.length === 2)) {
    const mid = (i: 0 | 1) => {
      const fs = seen.map((s) => s[i]!);
      return { x: avg(fs, (f) => (f.x0 + f.x1) / 2), y: avg(fs, cy), h: avg(fs, height) };
    };
    return splitAt(mid(0), mid(1), src, out);
  }
  const main = all.reduce((a, b) => (height(b) > height(a) ? b : a));
  return cropAt((main.x0 + main.x1) / 2, src, out, { h: height(main), cy: cy(main), span: main.x1 - main.x0 });
}

/** True when the face samples of a piece disagree on how many people are in it (a likely missed shot change). */
export function samplesDisagree(samples: FaceBox[][]): boolean {
  const tallest = Math.max(0, ...samples.flat().map((f) => f.y1 - f.y0));
  const counts = samples.map((s) => s.filter((f) => f.y1 - f.y0 >= tallest * 0.45).length);
  return tallest >= 0.07 && new Set(counts).size > 1;
}

/** Merged source ranges the cuts read, so shot detection runs once per stretch, not once per cut. */
function stretches(cuts: Cut[], bridge = 5): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && c.start - last.end < bridge) last.end = Math.max(last.end, c.end);
    else out.push({ start: c.start, end: c.end });
  }
  return out;
}

/**
 * Smart reframe: splits the cuts at shot changes and frames each shot from the faces in it
 * (follow the subject, zoom in on small faces, or split two people). Only cuts nobody framed yet (an
 * agent's or user's `frame` wins), and only when the source is wider than the frame. A wide source always
 * fills the frame: a `blur-background` layout an agent picked becomes `crop-center`, and if face detection
 * fails the cuts stay centre-cropped (the failure is reported through `onStep`). Returns the faces per cut
 * for caption placement. With `facecam` (streams and gameplay), a shot with a webcam overlay gets the streamer
 * layout instead: the cam on top, the game below (see `camAt`). A `close` cut goes in on its subject.
 */
export async function smartReframe(
  plan: EditPlan,
  o: { ffmpeg: string; sourcePath: string; source: Size | null; workDir: string; modelsDir: string; facecam?: boolean; onStep?: (msg: string) => void },
): Promise<{ plan: EditPlan; faces?: FaceBox[][] }> {
  const src = o.source;
  if (!src?.width || !src.height) return { plan };
  if (src.width / src.height <= (plan.output.width / plan.output.height) * 1.15) return { plan };
  plan = { ...plan, editing: { ...plan.editing, layout: "crop-center" } };
  try {
    const changes: number[] = [];
    for (const s of stretches(plan.cuts)) changes.push(...(await shotChanges(o.ffmpeg, o.sourcePath, s.start, s.end)));
    const sample = async (c: Cut) => {
      const out: FaceBox[][] = [];
      for (const f of [0.2, 0.5, 0.8]) out.push(await facesAt(o.ffmpeg, o.sourcePath, c.start + (c.end - c.start) * f, src, o.workDir, o.modelsDir));
      return out;
    };
    const pieces: { c: Cut; samples: FaceBox[][] }[] = [];
    for (const c of splitAtShots(plan.cuts, changes.sort((a, b) => a - b))) {
      const samples = await sample(c);
      // Faces disagree: look again for a softer cut inside this piece before framing it.
      const more = !c.frame && samplesDisagree(samples) ? await shotChanges(o.ffmpeg, o.sourcePath, c.start, c.end, 0.1) : [];
      const parts = more.length ? splitAtShots([c], more) : [c];
      if (parts.length === 1) pieces.push({ c, samples });
      else for (const p of parts) pieces.push({ c: p, samples: await sample(p) });
    }
    const tall = plan.output.height / plan.output.width >= 1.2; // a cam pane needs a tall frame
    const cams = o.facecam && tall ? await findCams(pieces, { ...o, source: src }) : [];
    const faces: FaceBox[][] = [];
    const framed: Cut[] = [];
    for (const [i, { c, samples }] of pieces.entries()) {
      faces.push(samples.flat());
      const cam = c.frame ? undefined : cams[i];
      const chosen = () => {
        if (cam) return camAt(cam.box, cam.face, src, plan.output, c.close);
        const f = chooseFrame(samples, src, plan.output);
        return c.close ? closeUp(f, samples.flat(), src, plan.output) : f;
      };
      const frame = c.frame ?? chosen();
      o.onStep?.(`Shot ${i + 1}: ${cam ? "facecam on top, game below" : frame.mode === "split" ? "split screen" : frame.mode === "fit" ? "fit the whole shot" : frame.zoom ? "zoom in on the subject" : "follow the subject"}`);
      framed.push({ ...c, frame });
    }
    return { plan: { ...plan, cuts: framed }, faces };
  } catch (e) {
    o.onStep?.(`Face tracking failed, centre crop instead: ${e instanceof Error ? e.message : String(e)}`);
    return { plan };
  }
}
