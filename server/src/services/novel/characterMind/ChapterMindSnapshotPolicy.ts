import type { Prisma } from "@prisma/client";
import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import type { CharacterMindDelta } from "../../../prompting/prompts/novel/characterMind.promptSchemas";
import { mergeVerifiedVoiceEvidence } from "../characterDialogue/voiceContext";
import { buildChapterArtifactContentHash } from "../runtime/artifactSync/ChapterArtifactContentVersion";
import { ChapterArtifactContentVersionError } from "../runtime/artifactSync/contracts";
import { readChapterMinds } from "./ChapterMindSnapshotReader";

type Source = { novelId: string; chapterId: string; order: number; content: string };

// Called under the owning book/production lock. Only a successful extraction, including
// an explicit empty delta, can retire the previous revision's current projection.
export async function writeChapterMinds(tx: Prisma.TransactionClient, source: Source, deltas: CharacterMindDelta[]) {
  const { novelId, chapterId, order, content } = source;
  const chapter = await tx.chapter.findFirst({
    where: { id: chapterId, novelId, order, content }, select: { updatedAt: true },
  });
  if (!chapter || (await tx.chapter.updateMany({
    where: { id: chapterId, novelId, order, content, updatedAt: chapter.updatedAt },
    data: { updatedAt: chapter.updatedAt },
  })).count !== 1) throw new ChapterArtifactContentVersionError("正文已更改，已停止回写角色心智。");

  const hash = buildChapterArtifactContentHash(content);
  const index = createCharacterNameIndex(await tx.character.findMany({
    where: { novelId }, select: { id: true, name: true, aliasesJson: true },
  }));
  const previous = await tx.characterMindSnapshot.findMany({
    where: { novelId, sourceChapterId: chapterId, sourceType: "artifact_delta" },
    select: { characterId: true, sourceChapterOrder: true, sourceContentHash: true, isCurrent: true },
  });
  const affected = new Set(previous.filter(row => row.isCurrent).map(row => row.characterId));
  const seen = new Set<string>();
  let unresolvedIdentityCount = 0;
  for (const delta of deltas) {
    const match = index.resolve({ name: delta.characterName });
    if (!match.character || match.ambiguous) { unresolvedIdentityCount++; continue; }
    const characterId = match.character.id;
    if (seen.has(characterId)) continue;
    const evidence = delta.evidence.filter(value => value.trim() && content.includes(value.trim()));
    if (!evidence.length) {
      console.warn("[character-mind] skipped unverified delta", { novelId, chapterId, characterId });
      continue;
    }
    seen.add(characterId);
    affected.add(characterId);
    if (previous.some(row => row.characterId === characterId && row.sourceChapterOrder === order && row.sourceContentHash === hash)) continue;
    await tx.characterMindSnapshot.create({ data: {
      novelId, characterId, sourceType: "artifact_delta", sourceChapterId: chapterId, sourceChapterOrder: order,
      sourceContentHash: hash, isCurrent: false, currentInterpretation: delta.currentInterpretation,
      privateIntent: delta.privateIntent, activePlan: delta.activePlan, emotionalStance: delta.emotionalStance,
      actionTendency: delta.actionTendency, decisionTrigger: delta.decisionTrigger, confidence: delta.confidence,
      beliefsJson: JSON.stringify(delta.beliefs), misbeliefsJson: JSON.stringify(delta.misbeliefs),
      evidenceJson: JSON.stringify(mergeVerifiedVoiceEvidence(evidence, delta.spokenQuotes, content)),
    } });
  }
  if (affected.size) {
    const ids = [...affected];
    const latest = await readChapterMinds(tx, novelId, 2147483647, ids);
    const winners = latest.map(row => row.id);
    // Preserve current legacy/refresh records from later chapters until their own
    // source is reconciled. Historical writes must never take their place.
    const protectedRows = await tx.characterMindSnapshot.findMany({
      where: { novelId, characterId: { in: ids }, isCurrent: true, sourceChapterOrder: null,
        sourceChapter: { order: { gt: order } } }, select: { characterId: true },
    });
    const safeIds = ids.filter(id => !protectedRows.some(row => row.characterId === id));
    await tx.characterMindSnapshot.updateMany({
      where: { novelId, characterId: { in: safeIds }, isCurrent: true, id: { notIn: winners } }, data: { isCurrent: false },
    });
    await tx.characterMindSnapshot.updateMany({
      where: { novelId, characterId: { in: safeIds }, id: { in: winners }, isCurrent: false }, data: { isCurrent: true },
    });
  }
  return { characterMindSnapshotCount: seen.size, unresolvedIdentityCount };
}
