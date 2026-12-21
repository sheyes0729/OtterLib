import type { Prisma } from "@prisma/client";
import type { ChapterArtifactDeltaOutput } from "../../../../prompting/prompts/novel/chapterArtifactDelta.prompts";
import { buildChapterArtifactContentHash } from "../../runtime/artifactSync/ChapterArtifactContentVersion";

export function snapshotVersion(content: string, order: number) {
  return { sourceContentHash: buildChapterArtifactContentHash(content), sourceChapterOrder: order };
}

export function snapshotMatches(snapshot: {
  rawStateJson?: string | null; updatedAt: Date;
  sourceChapter?: { order: number; content: string | null; humanEditedAt: Date | null } | null;
}) {
  const chapter = snapshot.sourceChapter;
  if (!chapter?.content?.trim()) return false;
  let saved;
  try {
    saved = snapshot.rawStateJson ? JSON.parse(snapshot.rawStateJson) : null;
  } catch {
    console.warn("[character-state] invalid snapshot metadata", { chapterOrder: chapter.order });
    return false;
  }
  if (!saved?.sourceContentHash) return !chapter.humanEditedAt || chapter.humanEditedAt <= snapshot.updatedAt;
  return saved.sourceChapterOrder === chapter.order && saved.sourceContentHash === buildChapterArtifactContentHash(chapter.content);
}

export async function readVerifiedSnapshotBefore(db: Prisma.TransactionClient, novelId: string, before: number) {
  let limit = before;
  for (;;) {
    const row = await db.storyStateSnapshot.findFirst({
      where: { novelId, sourceChapter: { novelId, order: { lt: limit } } },
      orderBy: [{ sourceChapter: { order: "desc" } }, { createdAt: "desc" }],
      include: {
        characterStates: true, relationStates: true, informationStates: true, foreshadowStates: true,
        sourceChapter: { select: { id: true, order: true, title: true, content: true, humanEditedAt: true } },
      },
    });
    if (!row?.sourceChapter) return null;
    if (snapshotMatches(row)) return row;
    limit = row.sourceChapter.order;
  }
}

// Keep an explicit unknown separate from confirmed facts even when the chapter
// only produced a characterKnowledgeStates entry.
export function characterInformation(output: ChapterArtifactDeltaOutput) {
  const rows = [...output.stateDeltas.informationStates];
  for (const change of output.characterKnowledgeStates) {
    for (const [status, facts] of [["known", change.knownFacts], ["unknown", change.hiddenFacts]] as const) {
      for (const fact of facts) {
        if (rows.some(item => item.holderType === "character" && item.holderRefName === change.characterName && item.fact === fact)) continue;
        rows.push({ holderType: "character", holderRefName: change.characterName, holderRefId: null, fact, status, summary: null });
      }
    }
  }
  return rows;
}
