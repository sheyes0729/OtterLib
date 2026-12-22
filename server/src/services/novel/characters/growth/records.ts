import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { growthEvidenceSchema, type GrowthEvidence } from "@ai-novel/shared/types/chapterRuntime";
import { CHARACTER_GROWTH_ARTIFACT_TYPE as type } from "../../../../modules/director/domain/auxiliaryArtifacts";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const recordSchema = growthEvidenceSchema.extend({
  chapterId: z.string(), chapterOrder: z.number().int(), epoch: z.number().int(), runId: z.string(),
  contentHash: z.string().length(64), effectiveFrom: z.number().int().positive().nullable(),
  status: z.enum(["pending", "breach", "approved", "rejected"]),
  decidedAt: z.string().optional(),
});
export type StoredGrowth = z.infer<typeof recordSchema>;
export const growthType = type;

export function parseRecord(row: {contentHash: string | null; contentRef: string}) {
  if (digest(row.contentRef) !== row.contentHash) throw new Error("Character growth record integrity check failed.");
  return recordSchema.parse(JSON.parse(row.contentRef));
}

// Called only inside the selected manuscript's final transaction, after the source hash and chapter lock.
export async function publishGrowth(tx: Prisma.TransactionClient, input: {
  novelId: string; chapterId: string; order: number; runId: string; content: string;
  evidence: GrowthEvidence[];
}) {
  const { novelId, chapterId, order, runId, content, evidence } = input;
  const book = await tx.novel.findUniqueOrThrow({ where: { id: novelId }, select: { directorEpoch: true } });
  const contentHash = digest(content);
  const previous = await tx.directorNextArtifact.aggregate({
    where: { novelId, type, scope: chapterId }, _max: { version: true },
  });
  let version = previous._max.version ?? 0;
  for (const item of evidence) {
    if (!content.includes(item.quote) || (item.change && !content.includes(item.change.supportingQuote))) {
      throw new Error("Character growth evidence does not match the selected manuscript.");
    }
    const record: StoredGrowth = { ...item, chapterId, chapterOrder: order, runId, epoch: book.directorEpoch,
      contentHash, status: item.change ? "pending" : "breach", effectiveFrom: null };
    const contentRef = JSON.stringify(record);
    const id = digest(JSON.stringify([type, novelId, chapterId, runId, item.characterId, item.field]));
    await tx.directorNextArtifact.upsert({
      where: { id }, update: {},
      create: { id, novelId, type, scope: chapterId, version: ++version, status: "confirmed",
        protectedUserContent: false, contentRef, contentHash: digest(contentRef) },
    });
  }
}

type Dossier = { id: string } & Partial<Record<GrowthEvidence["field"], string | null>>;

// Work backwards from the current dossier. A later direct author edit supersedes this chain.
export async function chapterFoundations<T extends Dossier>(db: Prisma.TransactionClient, novelId: string, order: number, actors: T[]) {
  const history = await db.directorNextArtifact.findMany({
    where: { novelId, type, status: "user_edited" }, select: { contentRef: true, contentHash: true },
  });
  if (!history.length) return actors;
  const previous = history.map(parseRecord).filter(r => r.status === "approved" && r.change && r.effectiveFrom && r.effectiveFrom > order)
    .sort((a, b) => b.effectiveFrom! - a.effectiveFrom! || b.decidedAt!.localeCompare(a.decidedAt!));
  const projected = new Map(actors.map(actor => [actor.id, { ...actor }]));
  for (const event of previous) {
    const actor: Dossier | undefined = projected.get(event.characterId);
    if (actor && actor[event.field] === event.change!.after) actor[event.field] = event.before;
  }
  return Array.from(projected.values());
}
