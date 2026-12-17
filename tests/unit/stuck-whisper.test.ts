import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { OnnxWhisperProvider } from "../../packages/core/src/transcription/providers.ts";

const dir = mkdtempSync(join(tmpdir(), "oneclip-stuck-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A silent 16 kHz mono WAV. */
function wav(seconds: number): string {
  const data = seconds * 32_000;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  const path = join(dir, `${seconds}.wav`);
  writeFileSync(path, b);
  return path;
}

type Chunk = { text: string; timestamp: [number, number | null] };
/** Runs the provider with a stand-in for Whisper, which is told the window's length in seconds. */
async function run(seconds: number, asr: (length: number, call: number) => Chunk[]) {
  const calls: number[] = [];
  const p = new OnnxWhisperProvider();
  Object.assign(p, { load: async () => async (a: Float32Array) => ({ chunks: asr(a.length / 16_000, calls.push(a.length / 16_000)) }) });
  const heard: string[] = [];
  const t = await p.transcribe(wav(seconds), { model: "small", onWords: (w) => heard.push(...w.map((x) => x.word)) });
  return { calls, heard, words: t.words };
}

describe("a Whisper window stuck on one sound", () => {
  it("is transcribed again in halves, timed from the start of the recording", async () => {
    const r = await run(60, (len, call) => (call === 2 ? [{ text: ` N${"o".repeat(1773)}`, timestamp: [0.8, 0] }] : [{ text: ` w${call}`, timestamp: [1, 2] }]));
    expect(r.calls).toEqual([30, 30, 15, 15]);
    expect(r.words).toEqual([
      { word: "w1", start: 1, end: 2 },
      { word: "w3", start: 31, end: 32 },
      { word: "w4", start: 46, end: 47 },
    ]);
    expect(r.heard).toEqual(["w1", "w3", "w4"]);
  });

  it("drops the endless word when a half is stuck too", async () => {
    const r = await run(30, (len) => [{ text: "haha".repeat(60), timestamp: [0, 1] }, { text: "ok", timestamp: [2, 3] }]);
    expect(r.words.map((w) => w.word)).toEqual(["ok", "ok"]);
  });

  it("leaves a long real word and a drawn-out one alone", async () => {
    const r = await run(30, () => [{ text: "Donaudampfschifffahrtselektrizitätenhauptbetriebswerk", timestamp: [0, 1] }, { text: "Nooooooo!", timestamp: [1, 2] }]);
    expect(r.calls).toEqual([30]);
    expect(r.words).toHaveLength(2);
  });

  it("keeps word times inside the window and never backwards", async () => {
    const r = await run(15, () => [{ text: "boom", timestamp: [29.1, null] }, { text: "no", timestamp: [5, 4] }]);
    expect(r.words).toEqual([{ word: "boom", start: 15, end: 15 }, { word: "no", start: 5, end: 5 }]);
  });
});
