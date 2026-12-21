import type { Prisma } from "@prisma/client";
import { buildChapterArtifactContentHash } from "../runtime/artifactSync/ChapterArtifactContentVersion";

const fields = {
  id: true,
  characterId: true, currentInterpretation: true, privateIntent: true, activePlan: true,
  emotionalStance: true, actionTendency: true, decisionTrigger: true, beliefsJson: true,
  misbeliefsJson: true, evidenceJson: true, confidence: true, sourceChapterId: true, updatedAt: true,
  sourceChapterOrder: true, sourceContentHash: true, sourceType: true,
  sourceChapter: { select: { order: true, content: true, humanEditedAt: true } },
} satisfies Prisma.CharacterMindSnapshotSelect;

export type MindRow = Prisma.CharacterMindSnapshotGetPayload<{ select: typeof fields }>;

export function validMindSource(row: Pick<MindRow, "sourceChapterId" | "sourceChapterOrder" | "sourceContentHash" | "sourceChapter" | "sourceType">) {
  if (row.sourceChapterOrder === 0) {
    return !row.sourceChapterId && !row.sourceContentHash && row.sourceType !== "artifact_delta";
  }
  return !!row.sourceChapter && row.sourceChapter.order === row.sourceChapterOrder
    && !!row.sourceChapter.content?.trim() && row.sourceContentHash === buildChapterArtifactContentHash(row.sourceChapter.content);
}

// Read the newest valid source for each actor, even when a later chapter owns isCurrent.
// Bounded pages avoid loading the entire book's prose for a long-running serial.
export async function readChapterMinds(db: Prisma.TransactionClient, novelId: string,
  beforeOrder: number | undefined, characterIds: string[]): Promise<MindRow[]> {
  if (beforeOrder === undefined) {
    return db.characterMindSnapshot.findMany({ where: { novelId, isCurrent: true }, select: fields, orderBy: { updatedAt: "desc" } });
  }
  const remaining = new Set(characterIds);
  const results: MindRow[] = [];
  let before: { order: number; createdAt: Date; id: string } | undefined;
  while (remaining.size) {
    const rows: (MindRow & { id: string; createdAt: Date })[] = await db.characterMindSnapshot.findMany({
      where: {
        novelId, characterId: { in: [...remaining] }, sourceChapterOrder: { gte: 0, lt: beforeOrder },
        OR: [{ sourceChapterOrder: 0 }, { sourceChapter: { novelId, order: { lt: beforeOrder } } }],
        ...(before ? { AND: [{ OR: [
          { sourceChapterOrder: { lt: before.order } },
          { sourceChapterOrder: before.order, createdAt: { lt: before.createdAt } },
          { sourceChapterOrder: before.order, createdAt: before.createdAt, id: { lt: before.id } },
        ] }] } : {}),
      },
      orderBy: [{ sourceChapterOrder: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { ...fields, id: true, createdAt: true }, take: 48,
    });
    if (!rows.length) break;
    for (const row of rows) {
      if (remaining.has(row.characterId) && validMindSource(row)) {
        remaining.delete(row.characterId);
        results.push(row);
      }
    }
    if (rows.length < 48) break;
    const last = rows[rows.length - 1];
    before = { order: last.sourceChapterOrder!, createdAt: last.createdAt, id: last.id };
  }
  return results;
}
