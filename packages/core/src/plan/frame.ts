import { MAX_ZOOM, outputFor, type EditPlan, type Frame, type Ratio } from "./schema.ts";

/** Crop-window position for the old crop modes (0 = left edge, 1 = right edge). */
export const CROP_X = { center: 0.5, "left-third": 0.2, "right-third": 0.8 } as const;
/** Default vertical position of a split half's window: a little above centre, where heads usually are. */
export const SPLIT_Y = 0.4;

/** How far a `close` shot goes in on a crop, when the face leaves room for it. */
const CLOSE_ZOOM = 1.6;

type Cut = EditPlan["cuts"][number];

/** How a cut fills the frame: its own `frame`, else the plan's layout and crop mode. */
export function frameOf(cut: Cut, plan: EditPlan): Required<Pick<Frame, "mode">> & Frame {
  if (cut.frame) return cut.frame;
  if (plan.editing.layout === "blur-background") return { mode: "fit" };
  const x = CROP_X[cut.cropMode ?? plan.editing.cropMode];
  return cut.close ? { mode: "crop", x, y: SPLIT_Y, zoom: plan.editing.captionPreset === "reel" ? 1.14 : CLOSE_ZOOM } : { mode: "crop", x };
}

interface Size {
  width: number;
  height: number;
}

/**
 * A plan made for one frame shape, fitted to another: when the frame is much
 * wider than the source (a phone video in 16:9), cropping would throw most of
 * the picture away, so the clip sits on a blurred copy of itself instead.
 */
export function fitToFrame(plan: EditPlan, source: Partial<Size> | null): EditPlan {
  if (!source?.width || !source.height) return plan;
  const frame = plan.output.width / plan.output.height;
  const src = source.width / source.height;
  return frame > src * 1.3 ? { ...plan, editing: { ...plan.editing, layout: "blur-background" } } : plan;
}

/** The plan as it renders in `ratio`: that frame size, fitted to the source. The editor preview and the renderer both use it. */
export function planForRatio(plan: EditPlan, ratio: Ratio, source: Partial<Size> | null, quality: "final" | "preview" = "final"): EditPlan {
  return fitToFrame({ ...plan, output: outputFor(quality, ratio) }, source);
}

/** Where a box `w`×`h` (output px) must sit, as a window position 0..1, to centre source point `c` (0..1) in it. */
function windowPos(c: number, scaled: number, box: number, anchor = 0.5): number {
  if (scaled - box < 1) return 0.5;
  return Math.round(Math.min(1, Math.max(0, (c * scaled - box * anchor) / (scaled - box))) * 1000) / 1000;
}

/** Share of a frame's (or split half's) height a face should fill, as in hand-made vertical clips. */
export const FACE_SHARE = 0.3;

/** Zoom (1..`max`) that makes a face `h` (fraction of source height) fill FACE_SHARE of a box `boxH` px tall at scale `k`. */
function faceZoom(h: number | undefined, srcH: number, k: number, boxH: number, max = 3): number {
  if (!h) return 1;
  return Math.min(max, Math.max(1, (FACE_SHARE * boxH) / (h * srcH * k)));
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Crop window that centres source point `cx` (0..1) in an output frame `out`. With a face height `h` (fraction of
 * the source height) and its centre `cy`, a small face is zoomed in on (up to 2×, and never so far that people
 * `span` of the source width apart leave the frame) and kept in the upper part of the frame.
 */
export function cropAt(cx: number, src: Size, out: Size, face?: { h: number; cy: number; span?: number }): Frame {
  const k = Math.max(out.width / src.width, out.height / src.height);
  const room = face?.span ? (visibleWidth(src, out) * 0.9) / face.span : 2;
  const zoom = r2(Math.max(1, Math.min(room, faceZoom(face?.h, src.height, k, out.height * 0.6, 2))));
  if (zoom <= 1.05 || !face) return { mode: "crop", x: windowPos(cx, src.width * k, out.width) };
  return { mode: "crop", zoom, x: windowPos(cx, src.width * k * zoom, out.width), y: windowPos(face.cy, src.height * k * zoom, out.height, 0.35) };
}

/**
 * A punch-in on a crop: closer on the biggest face (or the middle of the shot), but a face never fills more than
 * about 45% of the height unless it already did. Splits and fitted shots stay as they are.
 */
export function closeUp(frame: Frame, faces: Box[], src: Size, out: Size): Frame {
  if (frame.mode !== "crop") return frame;
  const was = frame.zoom ?? 1;
  const k = Math.max(out.width / src.width, out.height / src.height);
  const height = (f: Box) => f.y1 - f.y0;
  const face = faces.length ? faces.reduce((a, b) => (height(b) > height(a) ? b : a)) : undefined;
  const grow = face ? Math.min(CLOSE_ZOOM, Math.max(1.2, (0.45 * out.height) / (height(face) * src.height * k * was))) : CLOSE_ZOOM;
  const zoom = r2(Math.min(MAX_ZOOM, was * grow));
  const mid = (pos: number | undefined, size: number, box: number) => ((size * k * was - box) * (pos ?? 0.5) + box / 2) / (size * k * was);
  const cx = face ? (face.x0 + face.x1) / 2 : mid(frame.x, src.width, out.width);
  const cy = face ? (face.y0 + face.y1) / 2 : mid(frame.y, src.height, out.height);
  return { mode: "crop", zoom, x: windowPos(cx, src.width * k * zoom, out.width), y: windowPos(cy, src.height * k * zoom, out.height, face ? 0.38 : 0.5) };
}

/** Fraction of the source width a cover crop shows in `out`. */
export function visibleWidth(src: Size, out: Size): number {
  const k = Math.max(out.width / src.width, out.height / src.height);
  return Math.min(1, out.width / (src.width * k));
}

/**
 * Split screen: subject A (source centre ax, ay) on the top half, B on the bottom, zoomed so each half shows
 * one subject: at most their distance apart (at least 30% of the width), and with face heights `h`, close enough
 * that the bigger face fills FACE_SHARE of its half.
 */
export function splitAt(a: { x: number; y: number; h?: number }, b: { x: number; y: number; h?: number }, src: Size, out: Size): Frame {
  const half = { width: out.width, height: out.height / 2 };
  const k = Math.max(half.width / src.width, half.height / src.height);
  const vis = Math.min(1, half.width / (src.width * k));
  const target = Math.min(vis, Math.max(0.3, Math.abs(a.x - b.x) * 0.9));
  const h = Math.max(a.h ?? 0, b.h ?? 0) || undefined;
  const zoom = r2(Math.min(3, Math.max(1, vis / target, faceZoom(h, src.height, k, half.height))));
  const sw = src.width * k * zoom;
  const sh = src.height * k * zoom;
  return {
    mode: "split",
    zoom,
    x: windowPos(a.x, sw, half.width),
    y: windowPos(a.y, sh, half.height, 0.45),
    x2: windowPos(b.x, sw, half.width),
    y2: windowPos(b.y, sh, half.height, 0.45),
  };
}

/** Height share of the facecam pane in a streamer layout: cam on top, game below, caption on the seam. */
export const CAM_SEAM = 0.36;

/**
 * Streamer layout: the facecam `box` (source fractions) fills the top pane, the rest of the picture the bottom one.
 * `face` keeps the streamer's face in the pane when the box is wider or taller than the pane. `close` goes in on the
 * face and gives the cam more room. The bottom pane moves sideways a little when the cam would show in it again.
 */
export function camAt(box: Box, face: Box, src: Size, out: Size, close = false): Frame {
  const seam = close ? 0.46 : CAM_SEAM;
  const top = { width: out.width, height: Math.round(out.height * seam) };
  const k = Math.max(top.width / src.width, top.height / src.height);
  // Cover the pane with the box, never past its edges, plus 2% so its border stays out.
  const cover = Math.max(top.width / ((box.x1 - box.x0) * src.width * k), top.height / ((box.y1 - box.y0) * src.height * k)) * 1.02;
  const zoom = r2(Math.min(MAX_ZOOM, Math.max(1, close ? cover * 1.25 : cover)));
  const centre = (lo: number, hi: number, at: number, pane: number, size: number) => {
    const half = pane / (size * k * zoom) / 2;
    return hi - lo <= half * 2 ? (lo + hi) / 2 : Math.min(hi - half, Math.max(lo + half, at));
  };
  const cx = centre(box.x0, box.x1, (face.x0 + face.x1) / 2, top.width, src.width);
  const cy = centre(box.y0, box.y1, (face.y0 + face.y1) / 2, top.height, src.height);
  const low = { width: out.width, height: out.height - top.height };
  const half = visibleWidth(src, low) / 2;
  const x2 = (box.x0 + box.x1) / 2 < 0.5 ? Math.max(0.5, Math.min(0.62, box.x1 + half)) : Math.min(0.5, Math.max(0.38, box.x0 - half));
  const lowWidth = src.width * Math.max(low.width / src.width, low.height / src.height);
  return { mode: "split", seam, zoom, x: windowPos(cx, src.width * k * zoom, top.width), y: windowPos(cy, src.height * k * zoom, top.height), zoom2: 1, x2: windowPos(x2, lowWidth, low.width), y2: 0.5 };
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Where a source box (fractions) lands in the output (fractions) for a frame. A split shows the source twice,
 * so a box can land in both halves: every half it overlaps gives a box, clipped to that half.
 */
export function boxesOf(b: Box, src: Size, out: Size, f: Frame): Box[] {
  const { width: W, height: H } = out;
  const map = (k: number, ox: number, oy: number, bw: number, bh: number) => ({
    x0: (b.x0 * src.width * k - ox) / bw,
    x1: (b.x1 * src.width * k - ox) / bw,
    y0: (b.y0 * src.height * k - oy) / bh,
    y1: (b.y1 * src.height * k - oy) / bh,
  });
  if (f.mode === "fit") {
    const k = Math.min(W / src.width, H / src.height);
    return [map(k, -(W - src.width * k) / 2, -(H - src.height * k) / 2, W, H)];
  }
  if (f.mode === "crop") {
    const k = Math.max(W / src.width, H / src.height) * (f.zoom ?? 1);
    return [map(k, (src.width * k - W) * (f.x ?? 0.5), (src.height * k - H) * (f.y ?? 0.5), W, H)];
  }
  return panesOf(f, out)
    .map(({ top, height, zoom, x, y }) => {
      const k = Math.max(W / src.width, height / src.height) * zoom;
      const r = map(k, (src.width * k - W) * x, (src.height * k - height) * y, W, height);
      return { r, top: top / H, share: height / H };
    })
    .filter(({ r }) => r.y1 > 0 && r.y0 < 1)
    .map(({ r, top, share }) => ({ x0: r.x0, x1: r.x1, y0: top + Math.max(0, r.y0) * share, y1: top + Math.min(1, r.y1) * share }));
}

/** The two panes of a split, in output pixels: where each starts, how tall it is, and its window. Both renderers draw these. */
export function panesOf(f: Frame, out: Size): { top: number; height: number; zoom: number; x: number; y: number }[] {
  const seam = Math.round((out.height * (f.seam ?? 0.5)) / 2) * 2;
  return [
    { top: 0, height: seam, zoom: f.zoom ?? 1, x: f.x ?? 0.5, y: f.y ?? SPLIT_Y },
    { top: seam, height: out.height - seam, zoom: f.zoom2 ?? f.zoom ?? 1, x: f.x2 ?? 0.5, y: f.y2 ?? SPLIT_Y },
  ];
}
