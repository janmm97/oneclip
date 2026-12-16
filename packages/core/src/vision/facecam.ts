import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runProcess } from "../proc.ts";
import type { FaceBox } from "./faces.ts";

/** Small grey frames of one shot, all `w`×`h`. */
export interface GreyFrames {
  w: number;
  h: number;
  frames: Uint8Array[];
}

const WIDTH = 480;
/** Brightness step (0..255) that counts as an edge. */
const STEP = 10;
/** Share of a side that must be an edge for it to be the cam's border. */
const SIDE = 0.6;
/** One side may blend in this much (a dark shirt on a dark game). */
const WEAK_SIDE = 0.25;

/** About `n` evenly spaced grey frames of [start, end]; empty when FFmpeg fails. */
export async function greyFrames(ffmpeg: string, sourcePath: string, start: number, end: number, src: { width: number; height: number }, workDir: string, n = 8): Promise<GreyFrames> {
  const h = Math.round((WIDTH * src.height) / src.width / 2) * 2;
  const raw = join(workDir, "cam-frames.gray");
  const len = Math.max(0.1, end - start);
  const r = await runProcess(
    ffmpeg,
    ["-y", "-v", "error", "-ss", start.toFixed(3), "-t", len.toFixed(3), "-i", sourcePath, "-an", "-vf", `fps=${(n / len).toFixed(4)},scale=${WIDTH}:${h}`, "-pix_fmt", "gray", "-f", "rawvideo", raw],
    { timeoutMs: 60_000 },
  );
  if (r.code !== 0 || !existsSync(raw)) return { w: WIDTH, h, frames: [] };
  const px = readFileSync(raw);
  rmSync(raw, { force: true });
  const size = WIDTH * h;
  return { w: WIDTH, h, frames: Array.from({ length: Math.floor(px.length / size) }, (_, i) => px.subarray(i * size, (i + 1) * size)) };
}

/** Faces that could be a facecam's: small, and in the same place in most samples. The steadiest first. */
export function steadySmallFaces(samples: FaceBox[][], maxHeight = 0.22): FaceBox[] {
  const near = (a: FaceBox, b: FaceBox) => Math.abs(a.x0 + a.x1 - b.x0 - b.x1) / 2 < (a.x1 - a.x0) * 0.9 && Math.abs(a.y0 + a.y1 - b.y0 - b.y1) / 2 < (a.y1 - a.y0) * 0.9;
  let left = samples.flat().filter((f) => f.y1 - f.y0 <= maxHeight);
  const groups: FaceBox[][] = [];
  while (left.length) {
    const biggest = left.map((a) => left.filter((b) => near(a, b))).reduce((a, b) => (b.length > a.length ? b : a));
    if (biggest.length * 2 > samples.length) groups.push(biggest);
    left = left.filter((f) => !biggest.includes(f));
  }
  return groups.map((g) => {
    const mid = (k: keyof FaceBox) => g.map((f) => f[k]).sort((a, b) => a - b)[Math.floor(g.length / 2)]!;
    return { x0: mid("x0"), y0: mid("y0"), x1: mid("x1"), y1: mid("y1") };
  });
}

/** True when `face` sits inside the cam `box`. */
export const inBox = (face: FaceBox, box: FaceBox) => {
  const x = (face.x0 + face.x1) / 2;
  const y = (face.y0 + face.y1) / 2;
  return x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1 && face.y1 - face.y0 < box.y1 - box.y0;
};

/** How much of a straight line is a steady edge (0..1), for lines along columns and rows. */
export interface Edges {
  w: number;
  h: number;
  down: (x: number, y0: number, y1: number) => number;
  along: (y: number, x0: number, x1: number) => number;
}

/** The edges that hold still through most of the frames. */
export function steadyEdges({ w, h, frames }: GreyFrames): Edges | undefined {
  if (!frames.length) return undefined;
  // Running counts of steady edge pixels: `col` down each column (vertical lines), `row` along each row.
  const col = new Uint16Array((h + 1) * w);
  const row = new Uint16Array((w + 1) * h);
  const half = Math.floor(frames.length / 2);
  // Brighter on the same side each time: busy moving footage has strong steps too, but they keep flipping.
  const steady = (a: number, b: number) => {
    let up = 0;
    let down = 0;
    for (const f of frames) {
      const d = f[a]! - f[b]!;
      if (d > STEP) up++;
      else if (d < -STEP) down++;
    }
    return Math.max(up, down) > half ? 1 : 0;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      col[i + w] = col[i]! + (x > 0 && x < w - 1 ? steady(i - 1, i + 1) : 0);
      row[y * (w + 1) + x + 1] = row[y * (w + 1) + x]! + (y > 0 && y < h - 1 ? steady(i - w, i + w) : 0);
    }
  return {
    w,
    h,
    down: (x, y0, y1) => (col[y1 * w + x]! - col[y0 * w + x]!) / (y1 - y0),
    along: (y, x0, x1) => (row[y * (w + 1) + x1]! - row[y * (w + 1) + x0]!) / (x1 - x0),
  };
}

/** How strong each side of a box is; sides on the edge of the picture don't count. */
const sidesOf = ({ w, h, down, along }: Edges, x0: number, y0: number, x1: number, y1: number) =>
  [x0 > 0 && down(x0, y0, y1), x1 < w && down(x1, y0, y1), y0 > 0 && along(y0, x0, x1), y1 < h && along(y1, x0, x1)].filter((s) => s !== false);

/** At least two clear sides, and at most one that blends in. */
const isBordered = (sides: number[]) => {
  const clear = sides.filter((s) => s >= SIDE).length;
  return clear > 1 && clear >= sides.length - 1 && Math.min(...sides) >= WEAK_SIDE;
};

/** True when a box found in another shot still has its border in this one. */
export function boxShows(e: Edges, b: FaceBox): boolean {
  return isBordered(sidesOf(e, Math.round(b.x0 * e.w), Math.round(b.y0 * e.h), Math.round(b.x1 * e.w), Math.round(b.y1 * e.h)));
}

/**
 * The facecam's box around `face` (source fractions): the rectangle whose sides are straight edges that hold
 * still through the shot, or run along the edge of the picture. At least two sides must be clear edges, so a
 * person standing in a wide shot isn't taken for a facecam.
 */
export function camBox(e: Edges, face: FaceBox): FaceBox | undefined {
  const { w, h, down, along } = e;
  const f = { x0: Math.max(0, Math.round(face.x0 * w)), x1: Math.min(w, Math.round(face.x1 * w)), y0: Math.max(0, Math.round(face.y0 * h)), y1: Math.min(h, Math.round(face.y1 * h)) };
  if (f.x1 - f.x0 < 2 || f.y1 - f.y0 < 2) return undefined;
  // The strongest lines on each side of the face, plus the edge of the picture itself.
  const lines = (from: number, to: number, strength: (p: number) => number, border: number) => {
    const ps: number[] = [];
    for (let p = Math.max(1, from); p < to; p++) ps.push(p);
    return [border, ...ps.sort((a, b) => strength(b) - strength(a)).slice(0, 12)];
  };
  const L = lines(0, f.x0, (x) => down(x, f.y0, f.y1), 0);
  const R = lines(f.x1, w - 1, (x) => down(x, f.y0, f.y1), w);
  const T = lines(0, f.y0, (y) => along(y, f.x0, f.x1), 0);
  const B = [h, ...Array.from({ length: Math.max(0, h - 1 - f.y1) }, (_, i) => f.y1 + i)]; // any row: the shirt can hide the border right under the face
  // A side that runs on past a corner: the real corner is further out.
  const tail = Math.round(h * 0.06);
  const runsOn = (x0: number, y0: number, x1: number, y1: number) =>
    Math.max(
      ...[x0, x1].filter((x) => x > 0 && x < w).flatMap((x) => [y1 + tail < h ? down(x, y1, y1 + tail) : 0, y0 > tail ? down(x, y0 - tail, y0) : 0]),
      ...[y0, y1].filter((y) => y > 0 && y < h).flatMap((y) => [x1 + tail < w ? along(y, x1, x1 + tail) : 0, x0 > tail ? along(y, x0 - tail, x0) : 0]),
    );
  let best: { score: number; box: FaceBox } | undefined;
  for (const x0 of L)
    for (const x1 of R)
      for (const y0 of T)
        for (const y1 of B) {
          const [bw, bh] = [x1 - x0, y1 - y0];
          // A cam shows head and shoulders: lines hugging the face are its own outline.
          if (bw < (f.x1 - f.x0) * 1.8 || bh < (f.y1 - f.y0) * 1.5) continue;
          if (bw > w * 0.5 || bh > h * 0.65 || bw / bh < 0.6 || bw / bh > 2.6) continue;
          const sides = sidesOf(e, x0, y0, x1, y1);
          if (!isBordered(sides)) continue;
          // The picture's own edge is half a proof, and most cams are 4:3 to 16:9.
          const score = (sides.reduce((a, b) => a + b, 0) + (4 - sides.length) / 2) / 4 - runsOn(x0, y0, x1, y1) / 3 - (bw / bh < 1.2 || bw / bh > 1.9 ? 0.2 : 0);
          if (!best || score > best.score) best = { score, box: { x0: x0 / w, y0: y0 / h, x1: x1 / w, y1: y1 / h } };
        }
  return best?.box;
}

const overlap = (a: FaceBox, b: FaceBox) => {
  const area = (w: number, h: number) => Math.max(0, w) * Math.max(0, h);
  const both = area(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  return both / (area(a.x1 - a.x0, a.y1 - a.y0) + area(b.x1 - b.x0, b.y1 - b.y0) - both);
};

/** A box found in a shot of `len` seconds. */
interface Found {
  face: FaceBox;
  box: FaceBox;
  len: number;
}

/** How long the clip shows a cam at this box: every shot's box counts by how much it overlaps. */
const votes = (box: FaceBox, all: Found[]) => all.reduce((t, o) => t + overlap(box, o.box) * o.len, 0);

/**
 * The cam of one shot out of its candidates: the one the clip shows longest (a face in a thumbnail or a video he
 * reacts to comes and goes, the cam stays), with the box its other shots agree on most.
 */
export function agreedCam(candidates: Found[], all: Found[]): { face: FaceBox; box: FaceBox } | undefined {
  if (!candidates.length) return undefined;
  const most = (a: Found, b: Found) => (votes(b.box, all) > votes(a.box, all) ? b : a);
  const one = candidates.reduce(most);
  return { face: one.face, box: all.filter((c) => overlap(c.box, one.box) > 0.3).reduce(most, one).box };
}

/**
 * The facecam in each shot, if it has one. One shot can mislead (a border that blends in, a face leaning out of
 * the cam), so a box found in one shot also serves the shots where its border or a face in it shows.
 */
export async function findCams(
  shots: { c: { start: number; end: number }; samples: FaceBox[][] }[],
  o: { ffmpeg: string; sourcePath: string; source: { width: number; height: number }; workDir: string },
): Promise<({ face: FaceBox; box: FaceBox } | undefined)[]> {
  const found: { small: FaceBox[]; edges: Edges | undefined; own: Found[] }[] = [];
  for (const { c, samples } of shots) {
    const small = steadySmallFaces(samples);
    const edges = steadyEdges(await greyFrames(o.ffmpeg, o.sourcePath, c.start, Math.min(c.end, c.start + 12), o.source, o.workDir));
    const own = small.flatMap((face) => {
      const box = edges && camBox(edges, face);
      return box ? [{ face, box, len: c.end - c.start }] : [];
    });
    found.push({ small, edges, own });
  }
  const all = found.flatMap((f) => f.own);
  return found.map(({ small, edges, own }) => {
    const known = all.flatMap((c) => {
      const face = small.find((f) => inBox(f, c.box));
      return face || (edges && boxShows(edges, c.box)) ? [{ ...c, face: face ?? c.face }] : [];
    });
    return agreedCam([...own, ...known], all);
  });
}
