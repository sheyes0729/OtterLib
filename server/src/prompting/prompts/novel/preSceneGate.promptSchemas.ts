import { preSceneGateSchema } from "@ai-novel/shared/types/chapterRuntime";

export const preSceneGateResponseSchema = preSceneGateSchema;
export type PreSceneGateResponse = typeof preSceneGateResponseSchema._output;
