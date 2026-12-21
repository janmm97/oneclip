import { runProcess } from "../proc.ts";

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec: string;
  hdrTransfer?: "smpte2084" | "arib-std-b67";
  audioCodec?: string;
  videoDuration?: number;
  audioDuration?: number;
}

export const ALLOWED_EXTENSIONS = [
  ...[".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi", ".wmv", ".flv", ".ts", ".mts", ".m2ts", ".mpg", ".mpeg", ".3gp", ".ogv"],
  ...[".mp3", ".m4a", ".wav", ".aac", ".flac", ".ogg", ".opus", ".wma"],
] as const;

function fpsOf(rate: string | undefined): number {
  const [n, d] = (rate ?? "0/1").split("/").map(Number);
  return n && d ? n / d : 0;
}

interface ProbeJson {
  format?: { duration?: string };
  streams?: { codec_type?: string; codec_name?: string; color_transfer?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string; side_data_list?: { rotation?: number }[]; disposition?: { attached_pic?: number } }[];
}

export function parseProbe(j: ProbeJson): MediaInfo {
  const v = j.streams?.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = j.streams?.find((s) => s.codec_type === "audio");
  if (!v) throw new Error("No video stream found");
  const rot = Math.abs(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  const swap = rot === 90 || rot === 270;
  return {
    duration: Number(j.format?.duration ?? v.duration ?? 0),
    width: (swap ? v.height : v.width) ?? 0,
    height: (swap ? v.width : v.height) ?? 0,
    fps: fpsOf(v.avg_frame_rate) || fpsOf(v.r_frame_rate),
    hasAudio: Boolean(a),
    videoCodec: v.codec_name ?? "unknown",
    ...(v.color_transfer === "smpte2084" || v.color_transfer === "arib-std-b67" ? { hdrTransfer: v.color_transfer } : {}),
    audioCodec: a?.codec_name,
    videoDuration: v.duration ? Number(v.duration) : undefined,
    audioDuration: a?.duration ? Number(a.duration) : undefined,
  };
}

export async function probe(ffprobe: string, path: string, uploaded = false): Promise<MediaInfo> {
  const limits = uploaded ? ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi"] : [];
  const r = await runProcess(ffprobe, ["-v", "error", ...limits, "-print_format", "json", "-show_format", "-show_streams", path], { timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error(`FFprobe could not read the file: ${r.stderr.trim().slice(-300)}`);
  return parseProbe(JSON.parse(r.stdout) as ProbeJson);
}

/** 16 kHz mono 16-bit WAV, what both transcription engines read. */
export async function extractAudio(ffmpeg: string, input: string, out: string): Promise<void> {
  const r = await runProcess(ffmpeg, ["-y", "-v", "error", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out], { timeoutMs: 60 * 60_000 });
  if (r.code !== 0) throw new Error(`Audio extraction failed: ${r.stderr.trim().slice(-300)}`);
}

export async function thumbnail(ffmpeg: string, input: string, at: number, out: string, width = 540): Promise<void> {
  const r = await runProcess(ffmpeg, ["-y", "-v", "error", "-ss", at.toFixed(3), "-i", input, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "3", out], {
    timeoutMs: 60_000,
  });
  if (r.code !== 0) throw new Error(`Thumbnail failed: ${r.stderr.trim().slice(-300)}`);
}

export interface VerifyResult {
  ok: boolean;
  problems: string[];
  info?: MediaInfo;
}

/** Output checks: file readable, right size, duration as planned, audio and video in sync. */
export async function verifyRender(ffprobe: string, path: string, expect: { width: number; height: number; duration: number }): Promise<VerifyResult> {
  let info: MediaInfo;
  try {
    info = await probe(ffprobe, path);
  } catch (e) {
    return { ok: false, problems: [(e as Error).message] };
  }
  const problems: string[] = [];
  if (info.width !== expect.width || info.height !== expect.height) problems.push(`size ${info.width}×${info.height}, expected ${expect.width}×${expect.height}`);
  if (Math.abs(info.duration - expect.duration) > Math.max(0.5, expect.duration * 0.03))
    problems.push(`duration ${info.duration.toFixed(2)}s, expected ${expect.duration.toFixed(2)}s`);
  if (!info.hasAudio) problems.push("no audio stream");
  if (info.videoDuration !== undefined && info.audioDuration !== undefined && Math.abs(info.videoDuration - info.audioDuration) > 0.2)
    problems.push(`audio/video drift ${Math.abs(info.videoDuration - info.audioDuration).toFixed(2)}s`);
  if (info.videoCodec !== "h264") problems.push(`video codec ${info.videoCodec}, expected h264`);
  return { ok: problems.length === 0, problems, info };
}
