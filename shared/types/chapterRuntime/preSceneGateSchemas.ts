import { z } from "zod";

const shortText = z.string().trim().min(1).max(360);
const optionalText = z.string().trim().max(260).nullable().optional();

export const preSceneGateObservabilitySchema = z.object({
  contextFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  gatePromptVersion: z.string().trim().min(1),
  focusPromptVersion: z.string().optional(),
  focusStatus: z.enum(["completed", "unavailable", "budget_limited", "invalid_target"]).optional(),
  adjudicationPromptVersion: z.string().trim().nullable().optional(),
  callCount: z.number().int().nonnegative(),
  estimatedInputTokens: z.number().int().nonnegative(),
  promptTokens: z.number().int().nonnegative().nullable(),
  completionTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
  latencyMs: z.number().int().nonnegative(),
});

export const preSceneGateOptionSchema = z.object({
  label: shortText,
  benefit: shortText,
  cost: shortText,
  foundationFit: z.enum(["aligned", "tension", "violates"]),
});

export const preSceneGateDecisionSchema = z.object({
  characterId: shortText,
  characterName: shortText,
  immediateWant: shortText,
  pressure: shortText,
  knownFacts: z.array(shortText).max(5).default([]),
  blindSpots: z.array(shortText).max(5).default([]),
  options: z.array(preSceneGateOptionSchema).min(1).max(3),
  preferredAction: shortText,
  refusalReason: optionalText,
  emotionalStance: optionalText,
  confidence: z.number().min(0).max(1),
});

export const preSceneGateConflictSchema = z.object({
  characterId: shortText,
  characterName: shortText,
  reason: shortText,
  requestedEvent: shortText,
  safeAlternative: optionalText,
  requiresAuthorReview: z.boolean().default(false),
});

export const preSceneAdjudicationSchema = z.object({
  status: z.enum(["accepted", "adjusted", "conflict"]),
  summary: shortText,
  adjustments: z.array(z.object({
    characterId: shortText,
    characterName: shortText,
    originalExpectation: shortText,
    adjustedApproach: shortText,
    rationale: shortText,
    preservesFoundation: z.boolean(),
  })).max(6).default([]),
  conflicts: z.array(preSceneGateConflictSchema).max(6).default([]),
  authorReviewRequired: z.boolean().default(false),
});

export const sceneChoiceSchema = z.object({
  inclination: z.enum(["act", "hesitate", "refuse"]),
  action: z.string().trim().min(1).max(120),
  benefit: z.string().trim().min(1).max(100),
  cost: z.string().trim().min(1).max(100),
  condition: z.string().trim().min(1).max(120),
});

export const preSceneGateSchema = z.object({
  focus: sceneChoiceSchema.extend({
    sceneIndex: z.number().int().positive(),
    sceneKey: z.string().min(1),
    title: z.string().min(1),
    characterId: shortText,
    characterName: shortText,
  }).optional(),
  version: z.literal("v1"),
  status: z.enum(["aligned", "adjusted", "conflict"]),
  summary: shortText,
  decisions: z.array(preSceneGateDecisionSchema).min(1).max(6),
  conflicts: z.array(preSceneGateConflictSchema).max(6).default([]),
  directorNotes: z.array(shortText).max(4).default([]),
  adjudication: preSceneAdjudicationSchema.nullable().optional(),
});

export const storedPreSceneGateSchema = z.object({
  chapterId: z.string(),
  chapterOrder: z.number().int().nonnegative(),
  recordedAt: z.string(),
  gate: preSceneGateSchema,
  observability: preSceneGateObservabilitySchema.nullable().optional(),
  resolution: z.object({
    action: z.enum(["accept_adjustment", "keep_conflict"]),
    note: optionalText,
    recordedAt: z.string(),
    gateRecordedAt: z.string(),
  }).nullable().optional(),
});

export type PreSceneGate = z.infer<typeof preSceneGateSchema>;
export type PreSceneGateDecision = z.infer<typeof preSceneGateDecisionSchema>;
export type PreSceneAdjudication = z.infer<typeof preSceneAdjudicationSchema>;
export type StoredPreSceneGate = z.infer<typeof storedPreSceneGateSchema>;
export type PreSceneGateObservability = z.infer<typeof preSceneGateObservabilitySchema>;
export type PreSceneGateResolutionAction = "accept_adjustment" | "keep_conflict";
