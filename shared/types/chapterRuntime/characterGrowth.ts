import { z } from "zod";

export const growthFieldSchema = z.enum(["moralLine", "innerNeed", "fear", "misbelief"]);
export type GrowthField = z.infer<typeof growthFieldSchema>;

const sentence = z.string().trim().min(1).max(180);
export const growthEvidenceSchema = z.object({
  characterId: z.string().min(1),
  characterName: z.string().min(1),
  field: growthFieldSchema,
  before: z.string().min(1),
  quote: sentence,
  reason: sentence,
  consequence: sentence,
  change: z.object({ after: sentence, supportingQuote: sentence }).nullable(),
});
export type GrowthEvidence = z.infer<typeof growthEvidenceSchema>;
export const growthDecisionSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(["approve", "reject"]),
}).strict();
export type GrowthDecision = z.infer<typeof growthDecisionSchema>;
export type GrowthRecord = GrowthEvidence & {
  id: string;
  fingerprint: string;
  status: "breach" | "pending" | "approved" | "rejected" | "stale";
  effectiveFrom: number | null;
};
