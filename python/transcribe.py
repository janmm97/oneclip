"""OneClip transcription worker: faster-whisper, word timestamps, JSON on stdout.

Usage: python transcribe.py --input audio.wav --model small [--device auto|cpu|cuda] [--language en] [--task transcribe|translate]
Progress lines go to stderr as "PROGRESS <0..1>", each segment's words as
"WORDS <json array>" as soon as they are ready. Everything runs locally.
"""

import argparse
import json
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--model", default="small")
    ap.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"])
    ap.add_argument("--language", default=None)
    ap.add_argument("--task", default="transcribe", choices=["transcribe", "translate"])
    ap.add_argument("--check", action="store_true", help="only check that faster-whisper imports")
    args = ap.parse_args()

    add_cuda_dlls()
    try:
        from faster_whisper import WhisperModel
    except Exception as e:  # noqa: BLE001 - report any import failure to the caller
        print(json.dumps({"error": f"faster-whisper unavailable: {e}"}))
        return 3
    if args.check:
        import faster_whisper

        print(json.dumps({"ok": True, "version": faster_whisper.__version__}))
        return 0

    on_cpu = args.device == "cpu"
    try:
        model = WhisperModel(args.model, device=args.device, compute_type="default")
    except Exception:  # CUDA libraries missing or out of memory: fall back to CPU
        model, on_cpu = cpu_model(args.model), True

    words = []
    try:
        info = run(model, args, words)
    except RuntimeError as e:
        # A GPU with a driver but without the CUDA libraries (cuBLAS, cuDNN) loads the
        # model fine and only fails at the first encode. Start over on CPU, unless
        # words already went out: a second pass would send them twice.
        if on_cpu or words:
            raise
        print(f"GPU transcription failed ({e}); using the CPU instead.", file=sys.stderr, flush=True)
        info = run(cpu_model(args.model), args, words)

    json.dump(
        {"engine": "faster-whisper", "model": args.model, "language": info.language, "duration": info.duration, "words": words},
        sys.stdout,
    )
    return 0


def add_cuda_dlls() -> None:
    """On Windows, lets CTranslate2 find CUDA DLLs pip installed (pip install nvidia-cublas-cu12).

    Those land in site-packages/nvidia/<lib>/bin, which Windows doesn't search. CTranslate2
    loads cuBLAS lazily, so the folders go on PATH as well as the DLL search path.
    """
    if sys.platform != "win32":
        return
    try:
        import nvidia  # namespace package shared by the nvidia-*-cu12 wheels
    except ImportError:
        return
    import glob
    import os

    for base in list(nvidia.__path__):
        for bin_dir in glob.glob(os.path.join(base, "*", "bin")):
            try:
                os.add_dll_directory(bin_dir)
            except OSError:
                continue
            os.environ["PATH"] = bin_dir + os.pathsep + os.environ.get("PATH", "")


def cpu_model(name: str):
    from faster_whisper import WhisperModel

    return WhisperModel(name, device="cpu", compute_type="int8")


def run(model, args, words: list):
    """Transcribes into `words`, streaming each segment's words and the progress to stderr."""
    segments, info = model.transcribe(args.input, word_timestamps=True, vad_filter=True, language=args.language, task=args.task)
    for seg in segments:
        new = [{"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3), "probability": round(w.probability, 3)} for w in seg.words or []]
        words.extend(new)
        # Live words, so OneClip can start reading for hooks before the transcript is done.
        if new:
            print("WORDS " + json.dumps(new, ensure_ascii=True), file=sys.stderr, flush=True)
        if info.duration:
            print(f"PROGRESS {min(1.0, seg.end / info.duration):.3f}", file=sys.stderr, flush=True)
    return info


if __name__ == "__main__":
    sys.exit(main())
