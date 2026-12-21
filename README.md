# OneClip — open-source AI video clipper and editor

OneClip turns long videos, podcasts and streams into short, captioned MP4s for YouTube Shorts, Instagram Reels and TikTok. It runs on your computer. You can try the editor without an account or connect a scoring provider to find highlights in your own footage.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/editor-dark.png">
  <img src="docs/images/editor.png" alt="OneClip video editor with a six-shot library on the left, vertical preview in the center, caption controls on the right and a multitrack timeline below">
</picture>

## What can OneClip do?

- **Find highlights.** Upload a video, paste a YouTube or Twitch link, or enter a local file path. Describe a moment to look for or let OneClip rank the candidates.
- **Edit on a timeline.** Rearrange shots, add B-roll, adjust framing and correct word-by-word captions.
- **Export locally.** Render with FFmpeg or Remotion in 9:16, 4:5, 1:1, 16:9 or 4:3. Final MP4s go into `clips/`.

## How do I run OneClip?

Install [Git](https://git-scm.com/downloads), [Node.js](https://nodejs.org/) (24 LTS recommended) and [FFmpeg](https://ffmpeg.org/download.html) with FFprobe, libx264 and libass. Use a full FFmpeg build for the demo.

```bash
git clone https://github.com/janmm97/oneclip.git
cd oneclip
npm install -g pnpm@10.34.9
pnpm install --frozen-lockfile
pnpm demo
pnpm dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and select **Into the Mandelbrot set** under **Recent projects**. Drag a shot onto the timeline, change a caption and click **Preview**. The demo generates its video locally and uses sample captions and scores. On later visits, just run `pnpm dev`.

## How do I clip my own video?

The web app uses TypeSafe’s Jev through [One](https://withone.ai) to rank highlights. Provider usage may cost credits. For links and faster transcription, install Python 3.10–3.12 before setup.

Stop the app with Ctrl+C, then run these commands in the OneClip folder.

```bash
npm install -g @withone/cli
one init
one add typesafe
pnpm run setup
pnpm run doctor
pnpm dev
```

In **New project**, add your source, confirm you have permission to edit it and click **Generate and export clips**. The default Reel style creates up to three captioned vertical MP4s. Download the videos and optional SRT files from **Exports**. Turn off **Export HD videos automatically** to review the cuts first.

## What stays on my computer?

Transcription and rendering run locally. Jev receives transcript excerpts, media measurements and your prompt. The built-in editor uses local rules. An optional CLI agent also receives clip text. Frame sharing is off by default for new web projects.

For scoring without One or TypeSafe, use the [local model CLI guide](docs/REFERENCE.md#command-line). OneClip’s code is [MIT licensed](LICENSE). [Remotion](https://www.remotion.dev/license) has separate terms.

[Illustrated setup guide](docs/GETTING-STARTED.md) · [Editor guide](docs/REFERENCE.md#using-the-app) · [Troubleshooting](docs/REFERENCE.md#troubleshooting) · [Privacy and costs](docs/REFERENCE.md#costs-and-external-services) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
