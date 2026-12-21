import type { GenerationContextPackage, PreSceneGate } from "@ai-novel/shared/types/chapterRuntime";
import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import {
  buildPreSceneGateContextBlocks,
  preSceneGatePrompt,
} from "../../../../prompting/prompts/novel/preSceneGate.prompts";

type GateOptions = {
  novelId: string;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
};

function compact(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function list(items: unknown[], limit = 5): string {
  return items.map(compact).filter(Boolean).slice(0, limit).join("；");
}

function buildParticipantsText(context: GenerationContextPackage): string {
  const participants = context.chapterWriteContext?.participants ?? [];
  return participants.slice(0, 6).map((character) => {
    const perspective = character.perspective;
    const foundation = perspective?.foundation;
    const knowledge = perspective?.knowledge;
    return [
      `- characterId=${character.id} | name=${character.name} | role=${character.role}`,
      foundation?.personality ? `  personality=${foundation.personality}` : "",
      foundation?.moralLine ? `  moralLine=${foundation.moralLine}` : "",
      character.currentState ? `  currentState=${character.currentState}` : "",
      character.currentGoal ? `  currentGoal=${character.currentGoal}` : "",
      knowledge?.knownFacts?.length ? `  knownFacts=${list(knowledge.knownFacts)}` : "  knownFacts=无",
      knowledge?.misbeliefs?.length ? `  characterMisbeliefs=${list(knowledge.misbeliefs)}` : "",
      knowledge?.information?.length
        ? `  ownedInformation=${knowledge.information.slice(0, 5).map((item) => `${item.fact} [${item.status}]`).join("；")}`
        : "",
    ].filter(Boolean).join("\n");
  }).join("\n");
}

function buildHardFactsText(context: GenerationContextPackage): string {
  const facts = context.chapterWriteContext?.characterHardFacts ?? [];
  return facts.slice(0, 8).map((fact) => [
    `- ${fact.name} (${fact.characterId})`,
    fact.moralLine ? `  moralLine=${fact.moralLine}` : "",
    fact.prohibitions.length ? `  prohibitions=${fact.prohibitions.join("；")}` : "",
    fact.currentState ? `  state=${fact.currentState}` : "",
    fact.currentGoal ? `  goal=${fact.currentGoal}` : "",
  ].filter(Boolean).join("\n")).join("\n");
}

function buildInformationText(context: GenerationContextPackage): string {
  const information = context.canonicalState?.narrative.informationStates ?? [];
  if (information.length === 0) return "";
  return information.slice(0, 12).map((item) => (
    `- holder=${item.holderType}:${item.holderRefId ?? "unknown"} | status=${item.status} | fact=${item.fact}`
  )).join("\n");
}

function buildHistoryText(context: GenerationContextPackage): string {
  const write = context.chapterWriteContext;
  return [
    write?.previousChapterTail ? `上一章尾段：${write.previousChapterTail}` : "",
    ...(write?.recentChapterSummaries ?? []).slice(0, 3).map((item) => `历史摘要：${item}`),
  ].filter(Boolean).join("\n");
}

function normalizeGate(output: PreSceneGate, context: GenerationContextPackage): PreSceneGate {
  const participants = context.chapterWriteContext?.participants ?? [];
  const byId = new Map(participants.map((item) => [item.id, item]));
  const byName = createCharacterNameIndex(participants);
  const decisions = output.decisions.map((decision) => {
    const direct = byId.get(decision.characterId);
    const matched = direct ?? byName.get(compact(decision.characterName).replace(/\s+/g, "").toLowerCase());
    if (!matched) {
      throw new Error(`Pre-Scene Gate 返回了未参与本章的角色：${decision.characterName}`);
    }
    return { ...decision, characterId: matched.id, characterName: matched.name };
  });
  const conflicts = output.conflicts.map((conflict) => {
    const direct = byId.get(conflict.characterId);
    const matched = direct ?? byName.get(compact(conflict.characterName).replace(/\s+/g, "").toLowerCase());
    if (!matched) {
      throw new Error(`Pre-Scene Gate 冲突引用了未参与本章的角色：${conflict.characterName}`);
    }
    return { ...conflict, characterId: matched.id, characterName: matched.name };
  });
  return { ...output, decisions, conflicts };
}

export async function ensurePreSceneGate(
  contextPackage: GenerationContextPackage,
  options: GateOptions,
): Promise<PreSceneGate | null> {
  if (!contextPackage.characterPerspectiveEnabled || contextPackage.preSceneGate) {
    return contextPackage.preSceneGate ?? null;
  }
  const writeContext = contextPackage.chapterWriteContext;
  if (!writeContext || writeContext.participants.length === 0) {
    return null;
  }
  const result = await runStructuredPrompt({
    asset: preSceneGatePrompt,
    promptInput: {
      chapterOrder: contextPackage.chapter.order,
      chapterTitle: contextPackage.chapter.title,
    },
    contextBlocks: buildPreSceneGateContextBlocks({
      mission: [
        `章节标题：${writeContext.chapterMission.title}`,
        `章节目标：${writeContext.chapterMission.objective}`,
        `章节预期：${writeContext.chapterMission.expectation}`,
        writeContext.chapterMission.summary ? `章节概要：${writeContext.chapterMission.summary}` : "",
        writeContext.chapterMission.taskSheet ? `任务单：${writeContext.chapterMission.taskSheet}` : "",
        writeContext.chapterBoundary?.exclusiveEvent ? `本章独有事件：${writeContext.chapterBoundary.exclusiveEvent}` : "",
        writeContext.chapterMission.mustAdvance.length ? `必须推进：${writeContext.chapterMission.mustAdvance.join("；")}` : "",
        writeContext.chapterMission.mustPreserve.length ? `必须保留：${writeContext.chapterMission.mustPreserve.join("；")}` : "",
      ].filter(Boolean).join("\n"),
      participants: buildParticipantsText(contextPackage),
      hardFacts: buildHardFactsText(contextPackage),
      information: buildInformationText(contextPackage),
      history: buildHistoryText(contextPackage),
    }),
    options: {
      provider: options.provider,
      model: options.model,
      temperature: Math.min(options.temperature ?? 0.25, 0.45),
      reasoningEnabled: false,
      novelId: options.novelId,
      chapterId: contextPackage.chapter.id,
      stage: "chapter_pre_scene_gate",
      triggerReason: "chapter_initial_draft",
    },
  });
  const gate = normalizeGate(result.output, contextPackage);
  contextPackage.preSceneGate = gate;
  if (contextPackage.chapterWriteContext) {
    contextPackage.chapterWriteContext.preSceneGate = gate;
  }
  return gate;
}
