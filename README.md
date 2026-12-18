# OneClip

**Open-source AI video clipper: long videos to short clips, locally.**

OneClip is a free, open-source AI video clipper, an alternative to OpusClip and Ssemble that runs on your computer. Give it a long video, a YouTube link or a podcast and it finds the strongest hooks and turns them into captioned vertical shorts, so long video to shorts takes one app and no per-clip fee from OneClip. It is powered by [One](https://withone.ai), TypeSafe Jev and AI editing agents.

- **Local processing.** Transcription, cutting, compositing and rendering run on this machine. Configure the editing agent and frame analysis before generating clips. See [Privacy](#privacy) for what each provider receives.
- **Hook ranking.** The default pipeline uses Jev. Local and custom servers can score the same six dimensions, context and hook type directly.
- **Real files out.** You get playable 1080×1920, 30 fps MP4s with word-by-word captions, ready to post.

![OneClip's Hook Results screen: three clips ranked by Jev with a live caption preview and per-dimension scores](docs/images/results.png)

> **New to terminals, Claude Code or One?** Follow the [step-by-step getting-started guide](docs/GETTING-STARTED.md): it's illustrated and goes from a new computer to your first clips.

> **Default setup.** OneClip calls TypeSafe’s Jev through the [One CLI](https://withone.ai). Select a local or custom server for a workflow that does not require Jev.

## Contents

[How it works](#how-it-works) · [vs hosted clippers](#oneclip-vs-hosted-ai-clippers) · [Requirements](#requirements) · [Quick start](#quick-start) · [Using the app](#using-the-app) · [Command line](#command-line) · [How Jev ranks hooks](#how-jev-ranks-hooks) · [Editing plans](#how-editing-plans-are-made) · [Rendering](#rendering) · [Costs](#costs-and-external-services) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting) · [Roadmap](#roadmap) · [FAQ](#faq) · [Licence](#licence)

## How it works

```mermaid
flowchart LR
  A[A video or podcast link<br/>or a local video/audio file] --> B[FFprobe + FFmpeg<br/>probe, 16 kHz audio]
  B --> C[Transcribe locally<br/>faster-whisper or ONNX Whisper]
  C --> S[Measure sound and picture<br/>FFmpeg loudness + scene changes]
  S --> D[Candidate clips<br/>spoken passages + sound/picture moments]
  D --> E[Jev via One CLI<br/>6 scores + context + hook type]
  E --> F[Rank, penalise,<br/>de-duplicate, top N]
  F --> G[Edit plan<br/>OpenRouter via One / Claude Code /<br/>OpenCode / template]
  G --> H[Render<br/>Remotion or FFmpeg]
  H --> I[Verify with FFprobe<br/>retry once]
  I --> J[MP4 + thumbnail<br/>in the Export gallery]
```

| Part | Where | What it does |
|---|---|---|
| `apps/web` | Next.js App Router, Tailwind, Remotion Player | The five screens: Setup, Video input, Processing, Hook results, Exports |
| `workers/media` | Node process | Claims jobs from SQLite and runs the pipeline; resumes after a restart |
| `packages/core` | TypeScript | One client, Jev questions and ranking, transcription, segmentation, plans, FFmpeg renderer, SQLite (Drizzle) |
| `packages/remotion` | Remotion | Three templates (`podcast-short`, `educational-short`, `storytelling-short`) with three caption styles |
| `python/transcribe.py` | Python | faster-whisper with word timestamps (optional; there is an ONNX fallback in Node) |
| `datasets/` | JSON | Synthetic hook examples and evaluation cases for `pnpm eval:hooks` |

## OneClip vs hosted AI clippers

If you are looking for an open-source alternative to OpusClip or Ssemble, here is what OneClip does differently. These are OneClip's own traits, all described in this README.

| | OneClip |
|---|---|
| Where it runs | On your computer: transcription, cutting, captions and rendering are local ([Privacy](#privacy)) |
| Licence | Open source, [MIT](LICENSE) for OneClip's own code (dependencies keep their own licences, see [Licence](#licence)) |
| Pricing from OneClip | None: no per-minute or per-clip charge from OneClip |
| Accounts | You bring your own: One, TypeSafe, and optionally OpenRouter. Their usage is billed to you by them ([Costs](#costs-and-external-services)) |
| Hook ranking | Explained: six scored dimensions, a context check and a hook type for every clip ([How Jev ranks hooks](#how-jev-ranks-hooks)) |
| Output | Real MP4 files with word-by-word captions, vertical 1080×1920 at 30 fps by default (4:5, 1:1, 16:9 and 4:3 are also available), saved in your `clips/` folder |

## Requirements

| Need | Version | Notes |
|---|---|---|
| Node.js | 22.13 or newer | Tested on Node 26 |
| pnpm | 10 | `corepack enable` installs the pinned version |
| FFmpeg + FFprobe | 6 or newer, with libass | libass is only needed for the FFmpeg renderer's captions. On Windows, the gyan.dev "full" build has it |
| One CLI | 2.x | `npm i -g @withone/cli`, then a free One account |
| A TypeSafe account | — | Connected in One with `one add typesafe` |
| Python | 3.10 to 3.12 (needed for links) | Installs yt-dlp for YouTube and other links, and faster-whisper. Without it, local files still work and OneClip uses Whisper on ONNX Runtime (CPU) |
| OpenRouter (optional) | — | For AI edit plans with cheap models: `one add open-router`. Claude Code or OpenCode also work. Without any of them, the built-in template planner is used |
| Disk | ~1 GB free | Whisper model, Chrome Headless Shell (~131 MB, downloaded on the first Remotion render), renders |

No GPU is needed. Everything was tested on Windows 11 on CPU; macOS and Linux use the same code paths but haven't been run end to end yet ([help wanted](CONTRIBUTING.md)).

## Quick start

First time? The [getting-started guide](docs/GETTING-STARTED.md) walks through every step below with pictures.

```bash
git clone https://github.com/janmm97/oneclip.git
cd oneclip
corepack enable
pnpm install

# One account + TypeSafe account (once). Jev scoring uses TypeSafe tokens, ~34k per video (see Costs)
npm i -g @withone/cli
one init          # sign up or sign in at https://withone.ai
one add typesafe  # connect your TypeSafe account (create one when it asks you to sign in)
one add open-router  # optional: AI edit plans with cheap models

pnpm run setup    # checks One → TypeSafe → Jev, installs faster-whisper if Python is there, downloads the model
pnpm run doctor   # every check in one list; add --test-jev for one live call (~300 tokens)
pnpm dev          # web app on http://127.0.0.1:3000 plus the media worker
```

Use `pnpm run setup` and `pnpm run doctor`, not `pnpm setup` / `pnpm doctor`: those two names are pnpm's own built-in commands.

**Open it as its own app.** `pnpm app` opens OneClip in its own window, with no tabs or address bar, using the Chrome (or Edge or Chromium) you already have. It starts the server first if it isn't running, so keep that terminal open. The window has its own browser profile in `.oneclip/browser`, so it gets its own taskbar icon and doesn't share your usual tabs, logins or extensions. Set `ONECLIP_BROWSER` to a browser's full path to pick a different one. To install it as an app with a desktop shortcut, open the browser menu while OneClip is showing, then **Cast, save and share → Install page as app** in Chrome or **Apps → Install this site as an app** in Edge.

Want to try it without your own footage? `pnpm sample` makes a synthetic test video with speech, and `pnpm e2e` runs the whole pipeline on it.

## Using the app

1. **Setup** shows the same checks as `pnpm run doctor` and explains how to resolve problems. "Test Jev live" sends one small request.
2. **New project.** Paste a video or podcast link or the full path to a local media file and confirm that you have permission to edit it. Choose an editing agent in the prompt box. Pick a clip length, count and aspect ratios. Open **Editing, captions & AI** to choose the renderer and caption language.

   **What should the AI clip?** Describe a topic, quote, timestamp or event in up to 1,000 characters. For example, “Find the winning play around 12:30 and keep the team’s reaction. Skip the lobby.” OneClip searches the transcript and available scene descriptions, scores candidates against your request and may return fewer clips if few match. Leave the box empty for automatic highlights.

   **Twitch** accepts public channel links (such as `twitch.tv/channel`), past broadcast links and shared clips. For a live channel, choose 5, 10, 15 or 30 minutes (default 5). Recording begins when the worker connects. Analysis starts after recording. Use a VOD or clip for something that already happened.
   - **English (translated when needed)**, the default. For a link, OneClip uses the site's English subtitles when it has them (a K-pop video's official English lyrics, for example); otherwise Whisper translates the audio into English on your machine.
   - **Original language**: captions in the language that's spoken or sung.
   - **No captions**.

   **Content type** is **Auto-detect** by default. OneClip works out what the source is (music video, song, podcast or interview, talk or tutorial, live stream, gameplay, film or sketch, vlog, sports, or footage) from the page's title, tags and category and from the sound and picture. Each type tells Jev what the best clip looks like: the chorus or drop of a song, the payoff of a podcast story, the clutch play in gameplay. In a music video, OneClip finds where the song itself plays and which lyric repeats (the chorus). A spoken skit, intro or outro outside the song isn't picked, and if it is, it scores lower. Openings that are greetings or sponsor reads score lower in every type. If the guess is wrong, pick the type yourself. The project page shows what was detected, for example "Detected: Music video · song 1:08–4:48 · chorus at 1:42, 2:44, 4:17".
3. **Processing** shows each stage live: probe, audio, transcribe, signals, candidates, Jev, plan. Talks, podcasts, songs, music videos, film scenes and silent footage all work: videos with no sound get a silent track and skip transcription. You can close the tab; the worker keeps going and resumes after a restart.
4. **Editor.** Choose a ranked clip from the toolbar or **Clips**. **Why this clip?** shows the original scores and transcript.
   - Search **Shots** by dialogue. Drag a shot or a whole clip from the current project onto the video track. The insertion line shows where it will land. Click a shot or the **+** beside a clip to append it.
   - Drag timeline shots to reorder them. Click the ruler to seek, then use the scissors to split the shot. The arrows move the selected shot. **Frame** controls cropping, split screen and trimming.
   - Drag a visible caption in the preview to position the entire track. **Captions** lets you adjust the style, restore automatic placement or correct individual lines. Press Enter or leave the text field to apply a correction.
   - Use **Undo** and **Redo** before saving. **Save** stores the sequence and queues a preview. Sending an **Assistant** request or exporting also saves any changes first.
   - Try “Move shot 2 before shot 1” or “Move captions to the top”. The configured agent gets the current timeline. Built-in rules handle common requests when no agent is available.
   - **Export** renders the selected clip in the project’s aspect ratios. **Export all** renders all ranked clips. Ratings stay on your machine and feed `pnpm eval:hooks --feedback`.
   - Open **B-roll** in the library. Use **Browse videos** to import MP4, MOV, M4V, WebM or MKV files. Preview the imported copy and click **Add**, or click a project shot to use that instead. Each cutaway starts at the playhead and covers the picture while the main audio and captions continue. Select a B-roll block to change its timeline start, source offset and duration. B-roll uses absolute timeline positions. Trimming adjusts it and removes anything outside the clip. Each import accepts up to 512 MB and retains the first ten minutes. Removing a block keeps the project copy available for reuse.
5. **Exports** plays every finished MP4, with a download link for each and "Download all (zip)".

6. **Delete project.** Click the trash icon next to a project or in the editor and confirm its title. This permanently removes the project’s working folder, B-roll copies, exports, pending jobs, clips, feedback and associated database records. A running job must finish first. Original files outside OneClip and caches shared with other projects remain available.

**Where your clips go.** Every 1080p clip is saved automatically in the `clips/` folder inside your OneClip folder, one subfolder per video: `clips/<video-title>-<id>/01-<clip-title>.mp4`, `02-…`, in rank order. You don't need to pick or create a folder; it's made on first use and git-ignored. Set `ONECLIP_CLIPS_DIR` to save them somewhere else. Quick previews stay in `.oneclip`.

**Edit styles.** OneClip finishes each clip in the style its kind of video is usually posted in. **Edit style** picks one by hand:

| Style | Used by default for | What you get |
|---|---|---|
| Streamer | streams, gameplay | Facecam on top, game below, 1–3 white words at a time where they meet, and the camera goes in about every 3 seconds |
| IRL | vlogs, sports | Long takes with their pauses kept, no captions, a hard punch-in now and then, and a close-up at the end |
| Fast (`general`) | other footage | Wide and close change about every second, with only amounts and key words on screen |
| Classic | podcasts, talks, music, film | Captions for every word, cuts at the pauses and small zooms |

A caption look or template you choose yourself wins over the style's. A translated video always keeps its captions. Punch-ins crop into the picture, so a 1080p source or better looks best.

## Command line

| Command | What it does |
|---|---|
| `pnpm run setup [--skip-python] [--model base]` | First-run setup (see above) |
| `pnpm run doctor [--test-jev]` | Checks Node, FFmpeg, libass, One, TypeSafe, Jev, transcription, editing agent, Remotion |
| `pnpm youtube-login [--sign-out]` | Sign in to YouTube once, for links YouTube won't hand out without a sign-in (see [Troubleshooting](#troubleshooting)). Same as **Sign in to YouTube** on the Setup page |
| `pnpm clip <video> [--preset standard] [--top 5] [--candidates 24] [--planner auto] [--renderer remotion] [--quality final] [--captions english\|original\|off] [--content auto\|music_video\|podcast\|gameplay\|…] [--style auto\|classic\|streamer\|irl\|general] [--no-render]` | The whole pipeline without the UI |
| `pnpm clip <video> --vision agent\|off` | Whether your agent describes the shots (see [Editing with your agent](#editing-with-your-agent)) |
| `pnpm run edit --plan edit.json (--project <id> \| --source video.mp4) [--ratio 9:16,16:9] [--quality preview] [--dry-run]` | Render an edit plan your agent (or you) wrote: shot order, borrowed audio, speed, mutes, audio bed |
| `pnpm eval:hooks [--dry] [--feedback] [--json]` | Runs Jev over `datasets/` and reports precision@K, ranking agreement, strong-hook recall and false-positive rate |
| `pnpm sample` / `pnpm e2e [--renderer remotion]` | Synthetic test video / full run on it |
| `pnpm test` · `pnpm lint` · `pnpm build` | Unit and integration tests · type checks · production build |

Optional settings are in [`.env.example`](.env.example) (data folder, clips folder, Python path, binary paths, Jev model, concurrency, OpenRouter models). None of them is a secret.

## How Jev ranks hooks

### Hooks in any kind of media

Words aren't the only hook. Before picking candidates, OneClip measures every second of the source with FFmpeg (locally, no AI): how loud it is and how much the picture changes (scene cuts, motion). From that it decides what drives the source:

| Source | Example | Candidates |
|---|---|---|
| Speech | Talks, podcasts, interviews | Mostly complete spoken passages, plus about a quarter sound/picture moments |
| Music | Songs, instrumentals, sound-led scenes | Half spoken (lyrics) passages, half moments |
| Visual | Silent footage, b-roll, scenes with little sound | All moments |

A **moment** opens where the sound jumps (a drop, a chorus, a hit), on a loud stretch, or on a cut or fast motion, and ends near the preset length on a cut or a dip, never mid-word. Moments are rendered whole (no silence trimming, so the beat isn't broken). Jev gets each clip's opening summarised in words ("First 3 s: sound jumps 18 dB, louder than the rest of the source; 2 scene cuts; lots of visual change.") and a 0–9 strip per second for loudness and visual change, next to any words. Two hook types cover what words can't: **sonic drop** and **visual spectacle**.

Jev reads text, not the media itself, so it judges sound and picture from these measurements. Songs with lyrics all the way through are usually classed as speech; they still get moments and Jev still sees their sound and picture.

### The questions

For each candidate clip, OneClip sends **one** request to Jev (TypeSafe's "Answer questions using Systemone" action) through `one actions execute`. It asks eight questions about the clip's words, sound and picture:

| Question | Jev answer type | Weight |
|---|---|---|
| Hook strength: does the opening make you keep watching? | Score | 0.25 |
| Standalone clarity: does it make sense without the rest? | Score | 0.20 |
| Narrative payoff: does it deliver what the hook promised? | Score | 0.20 |
| Novelty | Score | 0.15 |
| Emotional engagement | Score | 0.10 |
| Editing suitability | Score | 0.10 |
| Context integrity: is it a complete thought? | Noul (0 to 1) | gate |
| Hook type (curiosity gap, contrarian, storytelling, sonic drop, visual spectacle, …) | Choice | label |

The final score is the weighted sum, then:

- ×0.5 if context integrity is below 0.5 (the clip depends on something outside it);
- ×0.8 if standalone clarity is below 0.35;
- ×0.9 if there's no recognisable hook and hook strength is below 0.5.

Clips that overlap a better clip by more than half, or repeat its text, are dropped, and the top N are kept. Answers are validated with Zod and cached in SQLite, so re-running a project costs nothing.

**Measured on the bundled datasets** (29 live Jev calls, 2026-11-24): precision@2 83%, ranking agreement 100%, strong-hook recall 100%, false-positive rate 0%. The datasets are small and synthetic; treat these as a smoke test, not a benchmark.

## Selecting an agent

On **New project**, choose an **Agent** in the prompt box, then choose a **Model** for that CLI. In **Assistant**, click the agent beside **Send**, choose the new agent and model, then click **Apply**. OneClip saves the selection for future edits. Projects saved without an explicit model keep using the CLI default.

| Installed CLI | Model dropdown |
|---|---|
| Claude Code | Fable, Opus or Sonnet. The selection also applies to scene analysis and export checks when enabled. Access depends on your Claude account. |
| Codex | Astra or Sol. OneClip picks the newest visible version of each family from `codex debug models` and saves its exact ID. Codex uses your CLI account. The separate Astra API option uses the credentials below. |
| OpenCode | The provider/model IDs returned by `opencode models` for your current configuration. Sign in to the provider and click **Refresh** after changing subscriptions. |

The **Agent** dropdown lists supported CLIs whose local `--version` check succeeds. If one is missing, check the PATH used to start OneClip or set `CLAUDE_BIN`, `CODEX_BIN` or `OPENCODE_BIN` to its full path and restart. **Refresh** rescans installed agents, the selected CLI’s models and model servers. Other detected commands are listed for information only. **Other options** includes Automatic, the API providers and Built-in rules. Automatic keeps the existing agent order.

Set credentials in the environment that starts both the web server and worker, then restart OneClip. The variable names are listed in [.env.example](.env.example). Keep tokens out of project settings and source control.

| Choice | Configuration |
|---|---|
| GPT Astra · Latest (`astra`) | Set `OPENAI_API_KEY` for the [OpenAI Responses API](https://developers.openai.com/api/docs/models/gpt-6.3-astra). OneClip checks the model list on each request and selects the highest numbered stable Astra available to that account. Otherwise it uses the [OpenRouter latest alias](https://openrouter.ai/~openai/gpt-astra-latest/) through `OPENROUTER_API_KEY` or the existing One connection. |
| Muse Wonder (`muse`) | Set `META_API_KEY` for [Meta Model API](https://dev.meta.ai/docs/coding-agents). The model ID is `muse-wonder-1.0`. |
| Ollama (`ollama:MODEL`) | Start [Ollama](https://docs.ollama.com/quickstart) on port 11434 and install a chat model. |
| LM Studio (`lmstudio:MODEL`) | Start the [local server](https://lmstudio.ai/docs/developer/openai-compat) on port 1234. If authentication is enabled, set `LM_STUDIO_API_TOKEN`. |
| Custom (`compatible:MODEL`) | Set `ONECLIP_MODEL_URL` to an OpenAI-compatible base URL including `/v1`. Use HTTPS or loopback HTTP. Set `ONECLIP_MODEL_KEY` when authentication is required. Set `ONECLIP_MODEL_ID` for servers without a models endpoint. |

Local and custom models need Chat Completions and reliable JSON output. They also handle ranking. Vision requires image input support. Disable frame analysis for text-only models. The One CLI connection for Astra supports text only. The app never accepts an API endpoint or a secret in an edit request.

## How editing plans are made

The planner turns a ranked clip into an `EditPlan`: template, layout, crop, caption style, emphasis words, title card, transitions. The planner only chooses within fixed options; OneClip fills in the timings and checks the whole plan with Zod before rendering.

| Planner | How |
|---|---|
| `openrouter` | One chat completion per clip through `one actions execute open-router …`, on cheap models with JSON output: `deepseek/deepseek-v4-flash`, then `tencent/hy4-flash`, then `openai/gpt-6-luna` if one is down (change them with `ONECLIP_OPENROUTER_MODELS`). No tools are sent, so the model can only return text |
| `claude-code` | Runs `claude -p` with a JSON schema for the answer, all tools turned off, no MCP servers and no saved session |
| `opencode` | Runs `opencode run` with the clip on stdin, every tool and permission denied and an empty working folder, and reads the first JSON object from the reply |
| `template` | Deterministic rules, no AI, always available |
| `codex` | Runs Codex in an isolated read-only session |
| `auto` (default) | OpenRouter via One, then Claude Code, Codex, OpenCode and finally template |

If an agent's output doesn't validate, OneClip falls back to the template planner and shows why in the results.

### Editing with your agent

OneClip saves what it saw and heard in each project folder (`.oneclip/projects/<id>/`), so Claude Code, OpenCode or any agent can re-cut a clip like an editor would:

- `scenes.json`: every shot with its times and, when your agent described them, what's on screen and what happens;
- `frames/` and `sheets/`: one frame per shot and 4×4 contact sheets;
- `transcript.json`: every word with its time;
- `hooks.live.jsonl`: Jev's hook scores.

Shots are described by the `vision` setting:

| `vision` | Who describes the shots |
|---|---|
| `agent` (default) | Automatic and Claude Code use Claude Code when installed. Direct Astra, Muse Wonder and compatible model servers use their selected endpoint for images. Other text-only routes skip frame descriptions. |
| `off` | Nobody: your agent reads the frames and contact sheets itself when you ask it to edit. |

Projects saved with the old choices (`auto`, `local`, `openrouter`) now read as `agent`.

The skill in [`skills/oneclip-editor/SKILL.md`](skills/oneclip-editor/SKILL.md) teaches your agent pro editing (hooks, cutting on action, J-cuts, replays, reactions, music beds) and **scene mixing**, meaning shots in any order with sound from another moment. The agent then renders with `pnpm run edit`.

The skill in [`skills/oneclip-hooks/SKILL.md`](skills/oneclip-hooks/SKILL.md) teaches it to clip for views: which moments to pick, how to open on the hook in the first 1–3 seconds, the on-screen text hook, length per platform and hook variants to test. It comes with a local scanner that ranks the hook lines in a transcript (`node skills/oneclip-hooks/scripts/find-hooks.mjs .oneclip/projects/<id>`).

The skill in [`skills/oneclip-clipping/SKILL.md`](skills/oneclip-clipping/SKILL.md) is the professional clipper's playbook, distilled from 46 sources: which scenes to use and which to reject, clip arc and length per genre, pacing, silences, J/L cuts, reframing to 9:16, safe zones, captions, loudness, loops, originality and copyright rules per platform, and posting. Every rule is mapped to a OneClip plan field. The full research with sources is in [`references/research.md`](skills/oneclip-clipping/references/research.md).

## Agent skills

Clone OneClip and your agent gets the `oneclip-editor`, `oneclip-hooks` and `oneclip-clipping` skills plus 17 motion-graphics repos (the list in [Claude motion graphics repos 2026](https://trinhstudio.com/inside/claude-motion-graphics-repos-2026)) for captions, titles and animation. OneClip installs every skill those repos ship into `.claude/skills/` and `.agents/skills/`:

- **Claude Code** does it on the first session in the OneClip folder (a `SessionStart` hook in `.claude/settings.json`; Claude Code asks you to trust the folder first). If the skills don't show up in that first session, start a new one.
- **Codex, OpenCode, Cursor and other agents**: [`AGENTS.md`](AGENTS.md) tells them to run `pnpm skills`. `pnpm run setup` runs it too.

| Group | Repos |
|---|---|
| Render engines | HyperFrames (Apache-2.0), Remotion, Remotion skills |
| Video skills | animate, claude-motion, claude-motion-design, product-launch-motion, motion-graphics-skills, claude-remotion-skill, motion-graphics (Barty-Bart), hyperframes-motion-reel-skill |
| Motion taste | LottieFiles motion-design-skill, iart-ai motion-design-skills, awesome-motion-design-agent-skills |
| Web animation | GSAP, Motion, lottie-web |

Repos, links and pinned commits are in [`skills/motion-skills.json`](skills/motion-skills.json). `pnpm skills` installs or updates them, and `pnpm skills --only animate,gsap` installs just some. OneClip fetches each repo at its pinned commit and copies only the folders that have a `SKILL.md`, so libraries without agent skills (such as lottie-web) add nothing. What got installed is listed in `.claude/skills/.oneclip-skills.json`. It needs only Node and git. Set `ONECLIP_SKIP_SKILLS=1` to turn it off. Skills you already have with the same name are never overwritten. If a skill pre-approves tools or adds hooks (`allowed-tools` or `hooks` in its frontmatter), OneClip prints a warning.

These skills are third-party. OneClip doesn't ship them: it fetches them from their own repos on your machine. Each one is pinned to a commit, so a later push upstream doesn't reach your agent until a OneClip PR moves the pin. To move the pins, run `pnpm skills --latest --pin`, review what changed upstream, then open a PR. `pnpm skills --latest` on its own installs each repo's newest commit without pinning it (unreviewed). Read a skill's scripts before you let an agent run them, and check each repo's licence before client work.

## Rendering

- **Remotion** (default): animated word-by-word captions, title card and the three templates, rendered headless with Chrome Headless Shell (downloaded once, ~131 MB). Measured: about 107 s for a 46 s clip at 1080×1920 on CPU. `pnpm install` installs the Remotion packages OneClip needs; Remotion's agent skills come with the [agent skills](#agent-skills). Remotion is free for individuals and companies of up to 3 people; larger companies need a [company licence](https://www.remotion.dev/license).
- **FFmpeg**: faster and lighter. Captions are burned in with ASS/libass. Use it on slower machines or if Chrome can't be downloaded.

**Face-safe captions.** Before each render OneClip looks at three frames of every shot with a small local face detector ([YuNet](https://huggingface.co/opencv/face_detection_yunet), MIT, 233 kB, downloaded once into `.oneclip/models/` and checked by SHA-256) and places each caption page in the lower third, or wherever is clear of the faces in that shot for the chosen frame shape. Measured on a 3-shot podcast clip: about 3–5 s on CPU. If the model can't be downloaded or a frame can't be read, captions keep the default lower-third spot.

Every render is checked with FFprobe (size, duration, H.264 video, an audio track and audio/video drift). If the chosen renderer fails or its output doesn't pass the check, OneClip retries the clip with the FFmpeg renderer.

## Costs and external services

| Service | Used for | Cost |
|---|---|---|
| [One](https://withone.ai) | Runs the TypeSafe and OpenRouter actions and holds your credentials | See One's pricing |
| TypeSafe Jev | Scoring clips | About **1,400 tokens per candidate clip** on your TypeSafe account. The default 24 candidates ≈ 34k tokens per video. `pnpm run doctor --test-jev` ≈ 300 tokens. `pnpm eval:hooks` ≈ 41k tokens. Cached answers are free |
| OpenRouter (optional) | Edit plans | One request per kept clip (about 4k characters in) on your OpenRouter account. Measured with `deepseek/deepseek-v4-flash`: **$0.0001 to $0.0006 per clip** (6 plans, average $0.0003), so about $0.002 for the default 5 clips |
| Claude Code / OpenCode (optional) | Edit plans | One short prompt per clip on your own plan or API key |
| YouTube oEmbed | Title and thumbnail preview | Free, no key |
| yt-dlp | Downloads links from YouTube and other sites | Free, open source; installed with pip on first use |
| Hugging Face | One download of the YuNet face model (233 kB) for face-safe captions | Free, no key |
| Remotion | Rendering | Free for individuals and small companies; larger companies need a [Remotion company licence](https://www.remotion.dev/license) |

## Privacy

- Video files, audio and renders are processed on your machine. When frame analysis is enabled, the vision provider receives sampled source frames and final review frames, including visible B-roll. Use `--vision off` to disable both.
- Candidate text goes to Jev via One for scoring by default. Ollama, LM Studio and custom servers score directly. The selected planner receives clip text and editing instructions. Local servers can themselves be configured to forward requests, so check their settings.
- An optional clip prompt is saved with the project and sent to the scorer and AI editing planner.
- Links are downloaded locally. OneClip does not post videos or collect telemetry.
- If you sign in to YouTube from OneClip, that browser profile (`.oneclip/youtube-browser`) and the youtube.com cookies saved from it (`.oneclip/youtube-cookies.txt`) stay on your machine and are only passed to yt-dlp for YouTube links. They sign yt-dlp in as you: keep them private, and note that a synced folder (OneDrive, Dropbox, iCloud) uploads them too; set `ONECLIP_DATA_DIR` to keep `.oneclip` elsewhere.
- The web app listens on 127.0.0.1 only and rejects requests with another Host or Origin.
- Projects, transcripts and the database live in `./.oneclip`, finished clips in `./clips` (both git-ignored). Delete both folders to delete everything.

Only process videos you own or are authorised to edit.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Scenes are never described on Windows, though Claude Code is installed | An npm-installed Claude Code is `claude.cmd`, which OneClip can't start without a shell. Install the native build (`claude.exe`) or set `CLAUDE_BIN` to a `.exe` |
| A YouTube link fails with "YouTube wants a signed-in viewer" ("Sign in to confirm you're not a bot") | YouTube asks some networks to sign in. On the **Setup** page, click **Sign in to YouTube** (or run `pnpm youtube-login`): a browser window opens on YouTube's sign-in page; sign in, then close it. OneClip saves the sign-in in `.oneclip/youtube-cookies.txt` and uses it for YouTube links only. A spare Google account is safest. **Sign out** (or `pnpm youtube-login --sign-out`) forgets it |
| `pnpm setup` does something unexpected | Use `pnpm run setup`; `setup` and `doctor` are pnpm built-ins |
| "One CLI not found" | `npm i -g @withone/cli`, or set `ONE_BIN` |
| "TypeSafe not connected" | `one add typesafe`; if you have several, set `ONE_TYPESAFE_KEY` |
| faster-whisper won't install or crashes | It needs Python 3.10–3.12. OneClip falls back to ONNX Whisper automatically. On Windows 11 with **Smart App Control** on, unsigned native Python wheels can be blocked; the ONNX fallback still works |
| ONNX transcripts are weaker | The ONNX fallback is a lighter path: it uses Whisper small for every model setting (medium and large-v3 included), transcribes in 30 s windows, and assumes English when the language is auto. Set the language explicitly for other languages, or install faster-whisper for best results |
| FFmpeg captions missing | Your FFmpeg has no libass; install a full build, or use the Remotion renderer |
| English captions of a song are off | Whisper's translation is made for speech and is weak on singing. Use a link that has English subtitles (official music videos usually do), or pick "Original language" |
| A local non-English file gets captions in its own language | The ONNX fallback can't detect the language of a local file. Install faster-whisper (`pnpm run setup`) or set the language, and English captions are translated |
| First Remotion render is slow | It downloads Chrome Headless Shell once (~131 MB) |
| "No complete thoughts fit this clip length" | Pick a shorter preset; very short or music-only videos have few complete sentences |
| A render failed | The results screen shows the error; "Render 1080p" again retries. Try the FFmpeg renderer |

## Roadmap

- Speaker-aware cropping (face tracking) for two-person podcasts
- More caption styles and brand colours per project
- macOS and Linux end-to-end runs in CI
- Batch mode across a folder of videos

Ideas and bugs: [open an issue](https://github.com/janmm97/oneclip/issues).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: `pnpm install`, `pnpm lint && pnpm test`, small PRs with Conventional Commit messages. Security issues: see [SECURITY.md](SECURITY.md).

## FAQ

### Is there a free, open-source alternative to OpusClip?

Yes. OneClip is a free, open-source AI video clipper under the MIT licence that runs on your own computer. The software is free; the services it uses can cost money (see the next question).

### Is OneClip free?

The code is free and has no per-minute or per-clip fee from OneClip. You do need a One account and a TypeSafe account, and Jev scoring uses about 34k TypeSafe tokens per video by default. OpenRouter edit plans are optional and measured at roughly $0.0001 to $0.0006 per clip. The default Remotion renderer is free for individuals and companies of up to three people; larger companies need a [Remotion company licence](https://www.remotion.dev/license) or the FFmpeg renderer. See [Costs](#costs-and-external-services) and One's own pricing.

### Does OneClip add a watermark?

No. OneClip doesn't add a watermark or logo to your clips; renders are plain MP4s with your captions.

### Does it work with YouTube links and podcasts?

Yes. Paste a YouTube link (or any video, audio or podcast link yt-dlp supports), or give it a local video or audio file. Audio-only podcasts are turned into a cover-art video first, and there is a `podcast-short` template. Only use content you own or are authorised to edit.

### Do I need a GPU?

No. Everything was tested on CPU. Rendering takes time: about 107 seconds for a 46-second clip with the default Remotion renderer, and the FFmpeg renderer is faster and lighter.

### What leaves my computer?

Your video, audio and finished clips stay on your machine. Clip text (transcript excerpts) goes to TypeSafe through One for scoring, and by default to an AI planner for edit plans. If Claude Code is installed, one still frame per shot also goes to Anthropic through your Claude Code. Use the `template` planner and `--vision off` to keep everything off AI services except Jev. There is no telemetry ([Privacy](#privacy)).

### Can I use the clips on YouTube Shorts, TikTok and Instagram Reels?

Yes, the clips are standard MP4s, vertical 1080×1920 by default. OneClip does not post for you: you download the files and upload them yourself.

### Does it work on Mac and Linux?

Not confirmed yet. OneClip was tested end to end on Windows 11 only. macOS and Linux use the same code paths but haven't been run end to end, and [help is wanted](CONTRIBUTING.md).

## Licence

OneClip's own code is [MIT](LICENSE). Its dependencies keep their own licences: notably **Remotion**, which is free for individuals and companies of up to three people and needs a paid company licence beyond that (see [remotion.dev/license](https://www.remotion.dev/license)); faster-whisper (MIT); Whisper model weights (MIT, by OpenAI); FFmpeg (LGPL/GPL, installed separately, not bundled). If Remotion's licence doesn't fit you, use the FFmpeg renderer, which has no Remotion dependency at render time.

---

OpusClip and Ssemble are trademarks of their respective owners. OneClip is not affiliated with, endorsed by or sponsored by them.
