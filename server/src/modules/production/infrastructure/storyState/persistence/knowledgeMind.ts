import { exactCharacter } from "./ownership";
import type { ConsumerWriter } from "./types";
import { writeChapterMinds } from "../../../../../services/novel/characterMind/ChapterMindSnapshotPolicy";

export const writeKnowledge: ConsumerWriter = async ({ tx, context, output }) => {
  const novelId = context.run.progress.unit.novelId;
  if (await tx.chapter.findFirst({ where: { novelId, order: { gt: context.run.progress.unit.order }, content: { not: "" } } })) {
    return { characterKnowledgeStateCount: 0, unresolvedIdentityCount: 0 };
  }
  const characters = await tx.character.findMany({ where: { novelId }, select: { id: true, name: true, aliasesJson: true, currentState: true } });
  let count = 0; let unresolvedIdentityCount = 0;
  for (const update of output.characterKnowledgeStates) {
    const id = exactCharacter(characters, { name: update.characterName });
    if (!id) { unresolvedIdentityCount++; continue; }
    if (!update.knownFacts.length && !update.hiddenFacts.length) continue;
    const boundary = `【信息边界】已知：${update.knownFacts.join("；") || "无新增"}未知/不应超前知情：${update.hiddenFacts.join("；") || "无"}`.slice(0, 1200);
    const original = characters.find(character => character.id === id)?.currentState ?? "";
    const base = original.replace(/\n?【信息边界】[^\n]*/g, "").trim();
    const currentState = [base.slice(0, Math.max(0, 1199 - boundary.length)).trim(), boundary].filter(Boolean).join("\n");
    if (currentState === original) continue;
    await tx.character.update({ where: { id, novelId, currentState: characters.find(item => item.id === id)?.currentState }, data: { currentState } }); count++;
  }
  return { characterKnowledgeStateCount: count, unresolvedIdentityCount };
};

export const writeMind: ConsumerWriter = async ({ tx, context, output }) => {
  return writeChapterMinds(tx, { ...context.run.progress.unit, content: context.content }, output.characterMindDeltas);
};
