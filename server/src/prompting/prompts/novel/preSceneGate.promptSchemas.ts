import { preSceneGateSchema } from "@ai-novel/shared/types/chapterRuntime";

import { z } from "zod";

// The planner may nominate a scene. It cannot supply the actor's independent choice or the director's verdict.
export const preSceneGateResponseSchema = preSceneGateSchema.omit({ focus: true, adjudication: true }).extend({
  nomination: z.object({
    sceneIndex: z.number().int().positive(),
    characterId: z.string().trim().min(1),
    pressure: z.enum(["boundary", "trust", "sacrifice", "disclosure"]),
  }).nullable().optional(),
});
export type PreSceneGateResponse = typeof preSceneGateResponseSchema._output;
