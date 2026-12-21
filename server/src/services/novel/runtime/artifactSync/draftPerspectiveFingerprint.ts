import { createHash } from "node:crypto";
import type { GenerationContextPackage } from "@ai-novel/shared/types/chapterRuntime";
import { chapterWriterPrompt } from "../../../../prompting/prompts/novel/chapterWriter.prompts";

export function draftPerspectiveFingerprint(context?: GenerationContextPackage): string | undefined {
  const write = context?.chapterWriteContext;
  if (!write?.participants?.some(actor => actor.perspective)) return undefined;
  const ids = new Set(write.participants.map(actor => actor.id));
  const relevant = (item: { characterId: string }) => ids.has(item.characterId);
  return createHash("sha256").update(JSON.stringify({
    writer: [chapterWriterPrompt.id, chapterWriterPrompt.version],
    actors: write.participants,
    facts: write.characterHardFacts?.filter(relevant),
    dialogue: context?.characterDialogueGuidances?.filter(relevant),
    guides: write.characterBehaviorGuides,
    mission: write.chapterMission,
    contract: write.obligationContract,
    previous: write.previousChapterContent ?? write.previousChapterTail,
  })).digest("hex");
}
