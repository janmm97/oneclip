import { describe, expect, it } from "vitest";
import { agreedCam, boxShows, boxesOf, buildFilterGraph, camAt, camBox, FrameSchema, panesOf, steadyEdges, steadySmallFaces, type EditPlan, type GreyFrames } from "@oneclip/core";

const src = { width: 1920, height: 1080 };
const out = { width: 1080, height: 1920 };
const [w, h] = [480, 270];

/** Moving noise (the game) with steady bright rectangles on it (px: x0, y0, x1, y1). */
function frames(...boxes: [number, number, number, number][]): GreyFrames {
  let seed = 1;
  const noise = () => (seed = (seed * 16807) % 2147483647) % 90;
  return {
    w,
    h,
    frames: Array.from({ length: 8 }, () => {
      const px = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = boxes.some(([x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1) ? 200 : noise();
      return px;
    }),
  };
}
const face = { x0: 0.1, y0: 0.66, x1: 0.15, y1: 0.78 };
const cam = { x0: 24 / w, y0: 160 / h, x1: 144 / w, y1: 240 / h };

describe("camBox", () => {
  it("finds the cam around the face, away from the picture's edge or in its corner", () => {
    const mid = camBox(steadyEdges(frames([24, 160, 144, 240]))!, face)!;
    for (const k of ["x0", "y0", "x1", "y1"] as const) expect(mid[k]).toBeCloseTo(cam[k], 1);
    const corner = camBox(steadyEdges(frames([0, 190, 120, 270]))!, { x0: 0.09, y0: 0.78, x1: 0.14, y1: 0.9 })!;
    expect(corner.x0).toBe(0);
    expect(corner.y1).toBe(1);
    expect(corner.x1).toBeCloseTo(0.25, 1);
  });

  it("finds nothing around a person standing in the picture", () => {
    expect(camBox(steadyEdges(frames())!, face)).toBeUndefined();
  });

  it("has nothing to look at when FFmpeg gave no frames", () => {
    expect(steadyEdges({ w, h, frames: [] })).toBeUndefined();
  });

  it("boxShows tells whether a box from another shot is still there", () => {
    expect(boxShows(steadyEdges(frames([24, 160, 144, 240]))!, cam)).toBe(true);
    expect(boxShows(steadyEdges(frames([300, 20, 420, 100]))!, cam)).toBe(false);
  });
});

describe("which face is the cam", () => {
  const at = (x: number, y: number, size = 0.1) => ({ x0: x, y0: y, x1: x + size / 2, y1: y + size });

  it("steadySmallFaces drops big faces and ones seen only once", () => {
    const samples = [[at(0.1, 0.7), at(0.5, 0.2, 0.4)], [at(0.11, 0.7), at(0.5, 0.2, 0.4), at(0.8, 0.1)], [at(0.1, 0.71), at(0.5, 0.2, 0.4)]];
    expect(steadySmallFaces(samples)).toEqual([at(0.1, 0.7)].map((f) => expect.objectContaining({ x0: f.x0 })));
  });

  // Stream at 125 s: a still thumbnail in a video list was steadier than the streamer, and took the cam pane.
  it("picks the cam the clip shows longest over a face in a thumbnail", () => {
    const thumb = { face: at(0.3, 0.1), box: { x0: 0.25, y0: 0.05, x1: 0.4, y1: 0.25 }, len: 2 };
    const real = { face: at(0.1, 0.1), box: { x0: 0, y0: 0, x1: 0.23, y1: 0.31 }, len: 2 };
    const earlier = { ...real, len: 4 };
    expect(agreedCam([thumb, real], [thumb, real, earlier])!.box).toEqual(real.box);
  });

  it("uses the box its other shots agree on", () => {
    const good = { face: at(0.1, 0.1), box: { x0: 0, y0: 0, x1: 0.23, y1: 0.31 }, len: 5 };
    const tight = { face: at(0.15, 0.1), box: { x0: 0.08, y0: 0, x1: 0.23, y1: 0.31 }, len: 1 };
    expect(agreedCam([tight], [tight, good, good])).toEqual({ face: tight.face, box: good.box });
    expect(agreedCam([], [good])).toBeUndefined();
  });
});

describe("streamer layout", () => {
  it("fills the top pane with the cam and nothing past its border", () => {
    const f = camAt(cam, face, src, out);
    expect(FrameSchema.parse(f)).toEqual(f);
    expect(f.seam).toBe(0.36);
    const [top] = boxesOf(cam, src, out, f);
    expect(top!.x0).toBeLessThan(0.005);
    expect(top!.x1).toBeGreaterThan(0.995);
    expect(top!.y0).toBeCloseTo(0, 2);
    expect(top!.y1).toBeCloseTo(0.36, 2);
    const close = camAt(cam, face, src, out, true);
    expect(close.seam).toBeGreaterThan(0.36);
    expect(close.zoom).toBeGreaterThan(f.zoom!);
  });

  it("panesOf: an old split keeps equal halves and one zoom", () => {
    expect(panesOf({ mode: "split", zoom: 2, x: 0.1, x2: 0.9 }, out)).toEqual([
      { top: 0, height: 960, zoom: 2, x: 0.1, y: 0.4 },
      { top: 960, height: 960, zoom: 2, x: 0.9, y: 0.4 },
    ]);
  });

  it("the FFmpeg graph draws two panes that add up to the frame", () => {
    const plan = { output: { ...out, fps: 30 }, cuts: [{ start: 0, end: 2, frame: camAt(cam, face, src, out) }], captions: [], zoomEvents: [], audio: { normalize: false }, editing: { layout: "crop-center", cropMode: "center", transitionPreset: "none" } } as unknown as EditPlan;
    const graph = buildFilterGraph(plan, [{ start: 0, end: 2 }]);
    expect(graph).toContain("1080:692");
    expect(graph).toContain("1080:1228");
    expect(graph).toContain("vstack");
  });
});
