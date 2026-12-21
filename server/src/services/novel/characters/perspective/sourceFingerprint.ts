import { createHash } from "node:crypto";
import type { GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import type { Prisma } from "@prisma/client";
import { readChapterMinds, type MindRow } from "../../characterMind/ChapterMindSnapshotReader";

type Revision = { id: string; updatedAt: Date };

// Keep the receipt opaque. Never put source prose or the entire cast in the checkpoint key.
export function participantSourceFingerprint(ids: string[], roster: Revision[],
  minds: Pick<MindRow, "id" | "updatedAt" | "characterId" | "sourceContentHash" | "sourceChapterOrder">[]): string {
  const actors = new Map(roster.map(row => [row.id, row]));
  const byActor = new Map(minds.map(row => [row.characterId, row]));
  return createHash("sha256").update(JSON.stringify(ids.map(id => {
    const mind = byActor.get(id);
    return [id, actors.get(id)?.updatedAt, mind?.id, mind?.updatedAt, mind?.sourceChapterOrder, mind?.sourceContentHash];
  }))).digest("hex");
}

export async function participantSourcesMatch(tx: Prisma.TransactionClient, novelId: string, order: number,
  context: GenerationContextPackage): Promise<boolean> {
  if (!context.participantSourceFingerprint) return true;
  const ids = context.chapterWriteContext?.participants.map(actor => actor.id) ?? [];
  const actors = await tx.character.findMany({
    where: { novelId, id: { in: ids } }, select: { id: true, updatedAt: true },
  });
  const minds = await readChapterMinds(tx, novelId, order, ids);
  return participantSourceFingerprint(ids, actors, minds) === context.participantSourceFingerprint;
}
