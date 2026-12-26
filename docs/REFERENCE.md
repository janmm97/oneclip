# OneClip reference

[Setup and demo](../README.md) · [Editor](#using-the-app) · [Command line](#command-line) · [Models](#selecting-an-agent) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting)

## Using the app

1. **Setup** shows the same checks as `pnpm run doctor` and explains how to resolve problems. “Test the clip judge” sends one small request.
2. **New project.** Paste a video or podcast link, enter a full local file path, or upload an MP4, MOV, M4V, WebM, MKV or AVI up to 8 GiB. OneClip saves uploads in the local project folder. Confirm that you have permission to edit the source. Use the built-in editor or choose **CLI agent** and a model.

   The web defaults select up to three 20–40 second highlights and queue 9:16 HD exports after editing. Short sources and edits with pauses removed can produce shorter clips. Turn off **Export HD videos automatically** to review the cuts first. Open **Editing, captions & AI** to change the style, renderer and caption language.

   Reel mode adapts the [video-use workflow](https://github.com/browser-use/video-use/tree/43cfc566833548093455c9d4a46bd69913b7e552) to OneClip's local Whisper transcription and validated edit plans. The optional CLI editor receives timed phrases, available scene descriptions, and audio and motion measurements. Automatic speech edits keep complete phrases, leave padding around words and shorten long pauses. Reel captions highlight one to three words at a time and can show a separate opening headline.

   **What should the AI clip?** Describe a topic, quote, timestamp or event in up to 1,000 characters. For example, “Find the winning play around 12:30 and keep the team’s reaction. Skip the lobby.” OneClip searches the transcript and available scene descriptions, scores candidates against your request and may return fewer clips if few match. Leave the box empty for automatic highlights.

   **Twitch** accepts public channel links (such as `twitch.tv/channel`), past broadcast links and shared clips. For a live channel, choose 5, 10, 15 or 30 minutes (default 5). Recording begins when the worker connects. Analysis starts after recording. Use a VOD or clip for something that already happened.

   Under **Subtitles**, choose a caption language.

   - **English**, the default. For a link, OneClip uses the site's English subtitles when it has them (a K-pop video's official English lyrics, for example); otherwise Whisper translates the audio into English on your machine.
   - **Same language as the video**: captions in the language that's spoken or sung.
   - **No subtitles**.

   The default under **What kind of video is it?** is **Let OneClip guess**. OneClip works out what the source is (music video, song, podcast or interview, talk or tutorial, live stream, gameplay, film or sketch, vlog, sports, or footage) from the page's title, tags and category and from the sound and picture. Each type tells Jev what the best clip looks like: the chorus or drop of a song, the payoff of a podcast story, the clutch play in gameplay. In a music video, OneClip finds where the song itself plays and which lyric repeats (the chorus). A spoken skit, intro or outro outside the song isn't picked, and if it is, it scores lower. Openings that are greetings or sponsor reads score lower in every type. If the guess is wrong, pick the type yourself. The project page shows what was detected, for example "Detected: Music video · song 1:08–4:48 · chorus at 1:42, 2:44, 4:17".
3. **Processing** shows each stage live: probe, audio, transcribe, signals, candidates, Jev, plan. Talks, podcasts, songs, music videos, film scenes and silent footage all work: videos with no sound get a silent track and skip transcription. You can close the tab; the worker keeps going and resumes after a restart.
4. **Editor.** Choose a ranked clip from the toolbar or **Clips**. **Why this clip?** shows the original scores and transcript.
   - Search **Shots** by dialogue. Drag a shot or a whole clip from the current project onto the video track. The insertion line shows where it will land. Click a shot or the **+** beside a clip to append it.
   - Drag timeline shots to reorder them. Click the ruler to seek, then use the scissors to split the shot. The arrows move the selected shot. **Frame** controls cropping, split screen and trimming.
   - Drag a visible caption in the preview to position the entire track. **Captions** lets you adjust the style, restore automatic placement or correct individual lines. Press Enter or leave the text field to apply a correction.
   - Use **Undo** and **Redo** before saving. **Save** stores the sequence and queues a preview. Sending an **Assistant** request or exporting also saves any changes first.
   - Try “Move shot 2 before shot 1” or “Move captions to the top”. The configured agent gets the current timeline. Built-in rules handle common requests when no agent is available.
   - **Export** renders the selected clip in the project’s aspect ratios. **Export all** renders all ranked clips. Ratings stay on your machine and feed `pnpm eval:hooks --feedback`.
   - Open **B-roll** in the library. Use **Browse videos** to import MP4, MOV, M4V, WebM or MKV files. Preview the imported copy and click **Add**, or click a project shot to use that instead. Each cutaway starts at the playhead and covers the picture while the main audio and captions continue. Select a B-roll block to change its timeline start, source offset and duration. B-roll uses absolute timeline positions. Trimming adjusts it and removes anything outside the clip. Each import accepts up to 512 MB and retains the first ten minutes. Removing a block keeps the project copy available for reuse.
5. **Exports** plays every finished MP4. Review any **Needs a look** warnings before posting. Download MP4 and optional SRT files individually or together with **Download all**. The SRT follows the final timeline.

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

Run commands from the repository root. To rank clips and plan edits with a local model, start Ollama, install a chat model with JSON support and replace MODEL with its ID. No One or TypeSafe connection is needed for this route.

```bash
pnpm clip "video.mp4" --planner ollama:MODEL --vision off --renderer ffmpeg
```

Use only media you have permission to edit. The CLI defaults to automatic agent selection and enables supported vision providers. Pass `--vision off` to keep frames out of model requests.

| Command | What it does |
|---|---|
| `pnpm run setup [--skip-python] [--model small]` | Set up the One and TypeSafe workflow |
| `pnpm run doctor [--test-jev]` | Checks Node, FFmpeg, libass, One, TypeSafe, Jev, transcription, editing agent, Remotion |
| `pnpm youtube-login [--sign-out]` | Sign in to YouTube once, for links YouTube won't hand out without a sign-in (see [Troubleshooting](#troubleshooting)). Same as **Sign in to YouTube** on the Setup page |
| `pnpm clip <video> [--preset standard] [--top 5] [--candidates 24] [--planner auto] [--renderer remotion] [--quality final] [--captions english\|original\|off] [--content auto\|music_video\|podcast\|gameplay\|…] [--style auto\|classic\|streamer\|irl\|general] [--no-render]` | The whole pipeline without the UI |
| `pnpm clip <video> --vision agent\|off` | Whether your agent describes the shots (see [Editing with your agent](#editing-with-your-agent)) |
| `pnpm run edit --plan edit.json (--project <id> \| --source video.mp4) [--ratio 9:16,16:9] [--quality preview] [--dry-run]` | Render an edit plan your agent (or you) wrote: shot order, borrowed audio, speed, mutes, audio bed |
| `pnpm eval:hooks [--dry] [--feedback] [--json]` | Runs Jev over `datasets/` and reports precision@K, ranking agreement, strong-hook recall and false-positive rate |
| `pnpm sample` / `pnpm e2e [--renderer remotion]` | Synthetic test video / full run on it |
| `pnpm test` · `pnpm lint` · `pnpm build` | Unit and integration tests · type checks · production build |

Optional settings are in [`.env.example`](../.env.example) (data folder, clips folder, Python path, binary paths, Jev model, concurrency, OpenRouter models). Keep API keys and tokens private.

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

Clips that overlap a better clip by more than half, or repeat its text, are dropped, and the top N are kept. Answers are validated with Zod and cached in SQLite, so identical cached requests can reuse their scores.

**Measured on the bundled datasets** (29 live Jev calls, 2026-11-24): precision@2 83%, ranking agreement 100%, strong-hook recall 100%, false-positive rate 0%. The datasets are small and synthetic; treat these as a smoke test, not a benchmark.

## Selecting an agent

On **New project**, keep **Built-in editor** for local template edits or select **CLI agent**. For the latter, choose an **Agent** in the prompt box, then choose a **Model** for that CLI. In **Assistant**, click the agent beside **Send**, choose the new agent and model, then click **Apply**. OneClip saves the selection for future edits. Projects saved without an explicit model keep using the CLI default.

| Installed CLI | Model dropdown |
|---|---|
| Claude Code | Fable, Opus or Sonnet. The selection also applies to scene analysis and export checks when enabled. Access depends on your Claude account. |
| Codex | Astra or Sol. OneClip picks the newest visible version of each family from `codex debug models` and saves its exact ID. Codex uses your CLI account. |
| OpenCode | The provider/model IDs returned by `opencode models` for your current configuration. Sign in to the provider and click **Refresh** after changing subscriptions. |

The **Agent** dropdown lists only supported CLIs whose local `--version` check succeeds. If one is missing, check the PATH used to start OneClip or set `CLAUDE_BIN`, `CODEX_BIN` or `OPENCODE_BIN` to its full path and restart. **Refresh** rescans installed agents and the selected CLI’s models. Existing projects keep their saved settings until you apply a new selection.

### Additional providers for existing projects and command-line use

Set credentials in the environment that starts both the web server and worker, then restart OneClip. The variable names are listed in [.env.example](../.env.example). Keep tokens out of project settings and source control.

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
| `opencode` | Runs `opencode run` (with `--standalone` on OpenCode 2.x, because its background service ignores OneClip’s settings) with the clip on stdin, every tool and permission denied and an empty working folder, and reads the first JSON object from the reply |
| `template` | Deterministic rules, no AI, always available |
| `codex` | Runs Codex in an isolated read-only session |
| `auto` (CLI default) | OpenRouter via One, then Claude Code, Codex, OpenCode and finally template |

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
| `agent` (CLI default) | Automatic and Claude Code use Claude Code when installed. Direct Astra, Muse Wonder and compatible model servers use their selected endpoint for images. Other text-only routes skip frame descriptions. |
| `off` | OneClip skips vision requests. This is the default for new web projects. |

Projects saved with the old choices (`auto`, `local`, `openrouter`) now read as `agent`.

The skill in [`skills/oneclip-editor/SKILL.md`](../skills/oneclip-editor/SKILL.md) teaches your agent pro editing (hooks, cutting on action, J-cuts, replays, reactions, music beds) and **scene mixing**, meaning shots in any order with sound from another moment. The agent then renders with `pnpm run edit`.

The skill in [`skills/oneclip-hooks/SKILL.md`](../skills/oneclip-hooks/SKILL.md) teaches it to clip for views: which moments to pick, how to open on the hook in the first 1–3 seconds, the on-screen text hook, length per platform and hook variants to test. It comes with a local scanner that ranks the hook lines in a transcript (`node skills/oneclip-hooks/scripts/find-hooks.mjs .oneclip/projects/<id>`).

The skill in [`skills/oneclip-clipping/SKILL.md`](../skills/oneclip-clipping/SKILL.md) is the professional clipper's playbook, distilled from 46 sources: which scenes to use and which to reject, clip arc and length per genre, pacing, silences, J/L cuts, reframing to 9:16, safe zones, captions, loudness, loops, originality and copyright rules per platform, and posting. Every rule is mapped to a OneClip plan field. The full research with sources is in [`references/research.md`](../skills/oneclip-clipping/references/research.md).

## Agent skills

Run `pnpm skills` to install OneClip’s three built-in skills and any pinned third-party sources in [the manifest](../skills/motion-skills.json). Unpinned sources are skipped. Check `.claude/skills/.oneclip-skills.json` for the installation report. Read third-party scripts and licence terms before use.

Setup and the Claude Code session hook also run the installer. Set `ONECLIP_SKIP_SKILLS=1` in the environment to skip it.

## Rendering

- **Remotion** is the CLI default. It offers animated word-by-word captions, a title card and three templates. It uses Chrome Headless Shell (downloaded once, ~131 MB). Remotion is free for individuals and companies of up to three people. Larger companies need a [company licence](https://www.remotion.dev/license).
- **FFmpeg**: faster and lighter. Captions are burned in with ASS/libass. Use it on slower machines or if Chrome can't be downloaded.

**Face-safe captions.** Before each render OneClip looks at three frames of every shot with a small local face detector ([YuNet](https://huggingface.co/opencv/face_detection_yunet), MIT, 233 kB, downloaded once into `.oneclip/models/` and checked by SHA-256) and places each caption page in the lower third, or wherever is clear of the faces in that shot for the chosen frame shape. Measured on a 3-shot podcast clip: about 3–5 s on CPU. If the model can't be downloaded or a frame can't be read, captions keep the default lower-third spot.

Every render is checked with FFprobe (size, duration, H.264 video, an audio track and audio/video drift). If the chosen renderer fails or its output doesn't pass the check, OneClip retries the clip with the FFmpeg renderer.

## Costs and external services

| Service | Used for | Cost |
|---|---|---|
| [One](https://withone.ai) | Runs the TypeSafe and OpenRouter actions and holds your credentials | See One's pricing |
| TypeSafe Jev | Scoring clips | About **1,400 tokens per candidate clip** on your TypeSafe account. Up to 24 candidates by default ≈ 34k tokens per video. `pnpm run doctor --test-jev` ≈ 300 tokens. `pnpm eval:hooks` ≈ 41k tokens. Cached answers are free |
| OpenRouter (optional) | Edit plans | One request per kept clip (about 4k characters in) on your OpenRouter account. Measured with `deepseek/deepseek-v4-flash`: **$0.0001 to $0.0006 per clip** (6 plans, average $0.0003), so about $0.002 for the default 5 clips |
| Claude Code / Codex / OpenCode (optional) | Edit plans | One short prompt per clip on your own plan or API key |
| YouTube oEmbed | Title and thumbnail preview | Free, no key |
| yt-dlp | Downloads links from YouTube and other sites | Free, open source; installed with pip on first use |
| Hugging Face | One download of the YuNet face model (233 kB) for face-safe captions | Free, no key |
| Remotion | Rendering | Free for individuals and small companies; larger companies need a [Remotion company licence](https://www.remotion.dev/license) |

## Privacy

- Video files, audio and renders are processed on your machine. When frame analysis is enabled, the vision provider receives sampled source frames and final review frames, including visible B-roll. Use `--vision off` to disable both.
- Candidate text goes to Jev via One for scoring by default. Ollama, LM Studio and custom servers score directly. The selected planner receives clip text and editing instructions. Local servers can themselves be configured to forward requests, so check their settings.
- An optional clip prompt is saved with the project and sent to the scorer and AI editing planner.
- Links are downloaded locally. OneClip does not post videos. See [Next.js telemetry](https://nextjs.org/telemetry) for framework usage data and how to opt out.
- If you sign in to YouTube from OneClip, that browser profile (`.oneclip/youtube-browser`) and the youtube.com cookies saved from it (`.oneclip/youtube-cookies.txt`) stay on your machine and are only passed to yt-dlp for YouTube links. They sign yt-dlp in as you: keep them private, and note that a synced folder (OneDrive, Dropbox, iCloud) uploads them too; set `ONECLIP_DATA_DIR` to keep `.oneclip` elsewhere.
- The web app listens on 127.0.0.1 only and rejects requests with another Host or Origin.
- Projects, transcripts and the database live in `./.oneclip`, finished clips in `./clips` (both git-ignored). Delete both folders to delete everything.

Only process videos you own or are authorised to edit.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Scenes are never described on Windows, though Claude Code is installed | Choose a Claude Code model and enable frame sharing under **Editing, captions & AI**. If discovery fails, set `CLAUDE_BIN` to the native executable and restart. |
| A YouTube link fails with "YouTube wants a signed-in viewer" ("Sign in to confirm you're not a bot") | YouTube asks some networks to sign in. On the **Setup** page, click **Sign in to YouTube** (or run `pnpm youtube-login`): a browser window opens on YouTube's sign-in page; sign in, then close it. OneClip saves the sign-in in `.oneclip/youtube-cookies.txt` and uses it for YouTube links only. A spare Google account is safest. **Sign out** (or `pnpm youtube-login --sign-out`) forgets it |
| `pnpm setup` does something unexpected | Use `pnpm run setup`; `setup` and `doctor` are pnpm built-ins |
| "One CLI not found" | `npm i -g @withone/cli`, or set `ONE_BIN` |
| "TypeSafe not connected" | `one add typesafe`; if you have several, set `ONE_TYPESAFE_KEY` |
| faster-whisper won't install or crashes | It needs Python 3.10–3.12. OneClip falls back to ONNX Whisper automatically. On Windows 11 with **Smart App Control** on, unsigned native Python wheels can be blocked; the ONNX fallback still works |
| ONNX transcripts are weaker | The ONNX fallback is a lighter path: it uses Whisper small for small, medium and large-v3, transcribes in 30 s windows, and assumes English when the language is auto. Set the language explicitly for other languages, or install faster-whisper for best results |
| FFmpeg captions missing | Your FFmpeg has no libass; install a full build, or use the Remotion renderer |
| English captions of a song are off | Whisper's translation is made for speech and is weak on singing. Use a link that has English subtitles (official music videos usually do), or pick "Original language" |
| A local non-English file gets captions in its own language | The ONNX fallback can't detect the language of a local file. Install faster-whisper (`pnpm run setup`) or set the language, and English captions are translated |
| First Remotion render is slow | It downloads Chrome Headless Shell once (~131 MB) |
| "No complete thoughts fit this clip length" | Pick a shorter preset; very short or music-only videos have few complete sentences |
| A render failed | The results screen shows the error; click **Export** again to retry. Try the FFmpeg renderer |

## Licence

OneClip's own code is [MIT](../LICENSE). Its dependencies keep their own licences: notably **Remotion**, which is free for individuals and companies of up to three people and needs a paid company licence beyond that (see [remotion.dev/license](https://www.remotion.dev/license)); faster-whisper (MIT); Whisper model weights (MIT, by OpenAI); FFmpeg (LGPL/GPL, installed separately, not bundled). If Remotion's licence doesn't fit you, use the FFmpeg renderer, which has no Remotion dependency at render time.
