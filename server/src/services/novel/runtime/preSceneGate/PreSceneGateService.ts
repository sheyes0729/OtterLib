import type { GenerationContextPackage, PreSceneAdjudication, PreSceneGate } from "@ai-novel/shared/types/chapterRuntime";
import { createHash } from "node:crypto";
import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { prisma } from "../../../../db/prisma";
import { PRE_SCENE_GATE_ARTIFACT_TYPE } from "../../../../modules/director";
import {
  buildPreSceneGateContextBlocks,
  preSceneGatePrompt,
} from "../../../../prompting/prompts/novel/preSceneGate.prompts";
import {
  buildPreSceneAdjudicationContextBlocks,
  preSceneAdjudicationPrompt,
} from "../../../../prompting/prompts/novel/preSceneAdjudication.prompts";

type GateOptions = {
  novelId: string;
  provider?: LLMProvider;
  model?: string;
  temperature?: number;
};

function compact(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function artifactId(novelId: string, chapterId: string): string {
  return `${novelId}:${PRE_SCENE_GATE_ARTIFACT_TYPE}:${chapterId}`;
}

export interface StoredPreSceneGate {
  chapterId: string;
  chapterOrder: number;
  recordedAt: string;
  gate: PreSceneGate;
}

export async function persistPreSceneGate(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  gate: PreSceneGate;
  runId?: string | null;
}): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") return;
  const payload: StoredPreSceneGate = {
    chapterId: input.chapterId,
    chapterOrder: input.chapterOrder,
    recordedAt: new Date().toISOString(),
    gate: input.gate,
  };
  const contentRef = JSON.stringify(payload);
  const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
  await prisma.directorNextArtifact.upsert({
    where: { id: artifactId(input.novelId, input.chapterId) },
    create: {
      id: artifactId(input.novelId, input.chapterId),
      novelId: input.novelId,
      type: PRE_SCENE_GATE_ARTIFACT_TYPE,
      scope: input.chapterId,
      version: 1,
      status: "confirmed",
      protectedUserContent: false,
      contentRef,
      contentHash,
      producedByRunId: input.runId ?? null,
    },
    update: {
      status: "confirmed",
      contentRef,
      contentHash,
      ...(input.runId ? { producedByRunId: input.runId } : {}),
    },
  });
}

export async function readPreSceneGate(novelId: string, chapterId: string): Promise<StoredPreSceneGate | null> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") return null;
  const row = await prisma.directorNextArtifact.findUnique({
    where: { id: artifactId(novelId, chapterId) },
    select: { contentRef: true },
  });
  if (!row?.contentRef) return null;
  try {
    const parsed = JSON.parse(row.contentRef) as Partial<StoredPreSceneGate>;
    if (parsed.chapterId !== chapterId || !parsed.gate) return null;
    return {
      chapterId,
      chapterOrder: Number.isInteger(parsed.chapterOrder) ? parsed.chapterOrder as number : 0,
      recordedAt: typeof parsed.recordedAt === "string" ? parsed.recordedAt : "",
      gate: parsed.gate,
    };
  } catch {
    return null;
  }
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

function formatGateForAdjudication(gate: PreSceneGate): string {
  return [
    `Gate status=${gate.status}`,
    `Gate summary=${gate.summary}`,
    ...gate.decisions.map((decision) => [
      `- ${decision.characterId} / ${decision.characterName}`,
      `  immediateWant=${decision.immediateWant}`,
      `  pressure=${decision.pressure}`,
      `  preferredAction=${decision.preferredAction}`,
      decision.refusalReason ? `  refusalReason=${decision.refusalReason}` : "",
      `  options=${decision.options.map((option) => `${option.label} [${option.foundationFit}; benefit=${option.benefit}; cost=${option.cost}]`).join(" / ")}`,
    ].filter(Boolean).join("\n")),
    ...gate.conflicts.map((conflict) => `conflict=${conflict.characterId}/${conflict.characterName}: ${conflict.reason}; requested=${conflict.requestedEvent}; safe=${conflict.safeAlternative || "none"}`),
  ].join("\n");
}

async function adjudicateGate(
  gate: PreSceneGate,
  contextPackage: GenerationContextPackage,
  options: GateOptions,
): Promise<PreSceneAdjudication> {
  const writeContext = contextPackage.chapterWriteContext!;
  const result = await runStructuredPrompt({
    asset: preSceneAdjudicationPrompt,
    promptInput: {
      chapterOrder: contextPackage.chapter.order,
      chapterTitle: contextPackage.chapter.title,
    },
    contextBlocks: buildPreSceneAdjudicationContextBlocks({
      mission: [
        `章节目标：${writeContext.chapterMission.objective}`,
        `章节预期：${writeContext.chapterMission.expectation}`,
        writeContext.chapterMission.summary ? `章节概要：${writeContext.chapterMission.summary}` : "",
        writeContext.chapterMission.taskSheet ? `任务单：${writeContext.chapterMission.taskSheet}` : "",
        writeContext.chapterBoundary?.exclusiveEvent ? `本章独有事件：${writeContext.chapterBoundary.exclusiveEvent}` : "",
      ].filter(Boolean).join("\n"),
      gate: formatGateForAdjudication(gate),
      foundation: writeContext.characterHardFacts.slice(0, 8).map((fact) => (
        `- ${fact.characterId}/${fact.name}: moralLine=${fact.moralLine || "未登记"}; prohibitions=${fact.prohibitions.join("；") || "无"}`
      )).join("\n"),
    }),
    options: {
      provider: options.provider,
      model: options.model,
      temperature: Math.min(options.temperature ?? 0.2, 0.35),
      reasoningEnabled: false,
      novelId: options.novelId,
      chapterId: contextPackage.chapter.id,
      stage: "chapter_pre_scene_adjudication",
      triggerReason: "chapter_initial_draft",
    },
  });
  const participants = writeContext.participants;
  const byId = new Map(participants.map((item) => [item.id, item]));
  const byName = createCharacterNameIndex(participants);
  const resolveCharacter = (id: string, name: string) => (
    byId.get(id) ?? byName.get(compact(name).replace(/\s+/g, "").toLowerCase())
  );
  const adjustments = result.output.adjustments.map((item) => {
    const character = resolveCharacter(item.characterId, item.characterName);
    if (!character) throw new Error(`导演裁决引用了未参与本章的角色：${item.characterName}`);
    return { ...item, characterId: character.id, characterName: character.name };
  });
  const conflicts = result.output.conflicts.map((item) => {
    const character = resolveCharacter(item.characterId, item.characterName);
    if (!character) throw new Error(`导演裁决冲突引用了未参与本章的角色：${item.characterName}`);
    return { ...item, characterId: character.id, characterName: character.name };
  });
  return { ...result.output, adjustments, conflicts };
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
  if (gate.status !== "aligned" || gate.conflicts.length > 0) {
    gate.adjudication = await adjudicateGate(gate, contextPackage, options);
  }
  contextPackage.preSceneGate = gate;
  if (contextPackage.chapterWriteContext) {
    contextPackage.chapterWriteContext.preSceneGate = gate;
  }
  return gate;
}
