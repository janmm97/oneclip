import type { Config } from "../config.ts";
import type { Db } from "../db/index.ts";
import { JevHookEvaluator } from "../jev/evaluator.ts";
import { isModel, ModelClient } from "../plan/models.ts";
import { modelEvaluator, modelVision } from "./model-tasks.ts";
import { OneClient } from "../one/client.ts";
import { editPlanners, pickPlanner } from "../plan/planners.ts";
import { FfmpegRenderer } from "../render/ffmpeg-renderer.ts";
import { ClaudeCodeRenderReviewer } from "../render/qa.ts";
import type { VideoRenderer } from "../render/types.ts";
import { pickTranscriber } from "../transcription/providers.ts";
import { ClaudeCodeVisionDescriber, pickDescriber } from "../vision/scenes.ts";
import type { PipelineDeps } from "./pipeline.ts";
import { cliSelection } from "./settings.ts";

/** Real dependencies. Pass extra renderers (Remotion lives in its own package). */
export function createDeps(db: Db, cfg: Config, extra: { remotion?: VideoRenderer; one?: OneClient } = {}): PipelineDeps {
  const one = extra.one ?? new OneClient({ typesafeKey: cfg.typesafeKey, openrouterKey: cfg.openrouterKey });
  return {
    db,
    cfg,
    transcriber: (s) => pickTranscriber(s.transcriber, cfg.python),
    evaluator: (cache, s) => s && /^(ollama|lmstudio|compatible):/.test(s.planner)
      ? modelEvaluator(new ModelClient(s.planner, one), cache, s.clipPrompt)
      : new JevHookEvaluator(one, { model: cfg.jevModel, concurrency: cfg.jevConcurrency, cache, clipPrompt: s?.clipPrompt }),
    planner: (s) => pickPlanner(s.planner, cfg, one),
    editPlanners: (s) => editPlanners(s.planner, cfg, one),
    describer: async (s) => {
      if (s.vision === "off") return;
      if (isModel(s.planner)) return modelVision(new ModelClient(s.planner, one));
      const cli = cliSelection(s.planner);
      if (s.planner === "auto" || cli?.id === "claude-code") return pickDescriber(s.vision, { claudeBin: cfg.claudeBin, model: cli?.model });
    },
    reviewer: async (s) => {
      if (s.qa === "off" || s.vision === "off") return;
      if (isModel(s.planner)) return modelVision(new ModelClient(s.planner, one));
      const cli = cliSelection(s.planner);
      if ((s.planner === "auto" || cli?.id === "claude-code") && await new ClaudeCodeVisionDescriber(cfg.claudeBin).available())
        return new ClaudeCodeRenderReviewer(cfg.claudeBin, { model: cli?.model });
    },
    renderers: { ffmpeg: new FfmpegRenderer(cfg.ffmpeg), remotion: extra.remotion },
  };
}
