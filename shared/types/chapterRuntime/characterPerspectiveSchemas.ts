import { z } from "zod";

const text = z.string().nullable().optional();
const list = z.array(z.string()).default([]);

export const runtimeInformationStateSchema = z.object({
  holderType: z.string(),
  holderRefId: text,
  fact: z.string(),
  status: z.string(),
  summary: text,
});

export const runtimeCharacterMindStateSchema = z.object({
  characterId: z.string(),
  currentInterpretation: z.string(),
  privateIntent: text,
  activePlan: text,
  emotionalStance: text,
  actionTendency: text,
  decisionTrigger: text,
  beliefs: list,
  misbeliefs: list,
  evidence: list,
  verifiedVoiceQuotes: z.array(z.string()).optional(),
  confidence: z.number().nullable().optional(),
  sourceChapterId: text,
  sourceChapterOrder: z.number().int().nonnegative().nullable().optional(),
  sourceContentHash: text,
});

// A secret in the author's dossier does not imply that its subject knows it.
export const characterFoundationSchema = z.object({
  personality: text,
  background: text,
  outerGoal: text,
  innerNeed: text,
  fear: text,
  wound: text,
  moralLine: text,
  misbelief: text,
});

export const characterPerspectiveSchema = z.object({
  foundation: characterFoundationSchema,
  emotion: text,
  pressure: text,
  mind: runtimeCharacterMindStateSchema.optional(),
  knowledge: z.object({
    knownFacts: list,
    misbeliefs: list,
    information: z.array(runtimeInformationStateSchema),
  }),
});

export type CharacterFoundation = z.infer<typeof characterFoundationSchema>;
export type CharacterPerspective = z.infer<typeof characterPerspectiveSchema>;
