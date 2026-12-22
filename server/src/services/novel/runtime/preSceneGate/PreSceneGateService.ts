import type { GenerationContextPackage, PreSceneAdjudication, PreSceneGate, PreSceneGateObservability, PreSceneGateResolutionAction, StoredPreSceneGate } from "@ai-novel/shared/types/chapterRuntime";
import { storedPreSceneGateSchema } from "@ai-novel/shared/types/chapterRuntime";
import { createHash } from "node:crypto";
import { createCharacterNameIndex } from "@ai-novel/shared/characters";
import type { LLMProvider } from "@ai-novel/shared/types/llm";
import { runStructuredPrompt } from "../../../../prompting/core/promptRunner";
import { sceneChoicePrompt } from "../../../../prompting/prompts/novel/sceneChoice.prompts";
import { isolateSceneChoice, sceneCandidates } from "./sceneChoice";
import { prisma } from "../../../../db/prisma";
import { PRE_SCENE_GATE_ARTIFACT_TYPE, PRE_SCENE_GATE_RESOLUTION_ARTIFACT_TYPE } from "../../../../modules/director";
import {
  buildPreSceneGateContextBlocks,
  preSceneGatePrompt,
} from "../../../../prompting/prompts/novel/preSceneGate.prompts";
import {
  buildPreSceneAdjudicationContextBlocks,
  preSceneAdjudicationPrompt,
} from "../../../../prompting/prompts/novel/preSceneAdjudication.prompts";

type GateOptions = {
  canDeepen?: () => Promise<boolean>;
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

function resolutionArtifactId(novelId: string, chapterId: string): string {
  return `${novelId}:${PRE_SCENE_GATE_RESOLUTION_ARTIFACT_TYPE}:${chapterId}`;
}

export async function persistPreSceneGate(input: {
  novelId: string;
  chapterId: string;
  chapterOrder: number;
  gate: PreSceneGate;
  observability?: PreSceneGateObservability | null;
  runId?: string | null;
}): Promise<void> {
  if (typeof prisma.directorNextArtifact?.upsert !== "function") return;
  const existing = input.observability === undefined
    ? await readPreSceneGate(input.novelId, input.chapterId)
    : null;
  const observability = input.observability ?? existing?.observability;
  const payload: StoredPreSceneGate = {
    chapterId: input.chapterId,
    chapterOrder: input.chapterOrder,
    recordedAt: new Date().toISOString(),
    gate: input.gate,
    ...(observability !== undefined ? { observability } : {}),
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
    const parsed = storedPreSceneGateSchema.safeParse(JSON.parse(row.contentRef));
    if (!parsed.success || parsed.data.chapterId !== chapterId) return null;
    const resolution = await readPreSceneGateResolution(novelId, chapterId);
    return resolution && resolution.gateRecordedAt === parsed.data.recordedAt
      ? { ...parsed.data, resolution }
      : { ...parsed.data, resolution: null };
  } catch {
    return null;
  }
}

export async function readPreSceneGateResolution(novelId: string, chapterId: string): Promise<{
  action: PreSceneGateResolutionAction;
  note?: string | null;
  recordedAt: string;
  gateRecordedAt: string;
} | null> {
  if (typeof prisma.directorNextArtifact?.findUnique !== "function") return null;
  const row = await prisma.directorNextArtifact.findUnique({
    where: { id: resolutionArtifactId(novelId, chapterId) },
    select: { contentRef: true },
  });
  if (!row?.contentRef) return null;
  try {
    const parsed = JSON.parse(row.contentRef) as Record<string, unknown>;
    if (parsed.action !== "accept_adjustment" && parsed.action !== "keep_conflict") return null;
    return {
      action: parsed.action,
      note: typeof parsed.note === "string" ? parsed.note : null,
      recordedAt: typeof parsed.recordedAt === "string" ? parsed.recordedAt : "",
      gateRecordedAt: typeof parsed.gateRecordedAt === "string" ? parsed.gateRecordedAt : "",
    };
  } catch {
    return null;
  }
}

export async function persistPreSceneGateResolution(input: {
  novelId: string;
  chapterId: string;
  action: PreSceneGateResolutionAction;
  note?: string | null;
}): Promise<NonNullable<StoredPreSceneGate["resolution"]>> {
  const gate = await readPreSceneGate(input.novelId, input.chapterId);
  if (!gate) throw new Error("当前章节没有可供处理的章前人物博弈记录。");
  const requiresReview = Boolean(
    gate.gate.adjudication?.authorReviewRequired
      || gate.gate.conflicts.some((conflict) => conflict.requiresAuthorReview),
  );
  if (!requiresReview) throw new Error("当前章节没有待作者处理的人物冲突。");
  if (input.action === "accept_adjustment" && (
    gate.gate.adjudication?.status !== "adjusted"
      || gate.gate.adjudication.adjustments.length === 0
      || gate.gate.adjudication.adjustments.some((item) => !item.preservesFoundation)
  )) {
    throw new Error("当前导演裁决没有可直接接受的安全调整。");
  }
  if (typeof prisma.directorNextArtifact?.upsert !== "function") {
    throw new Error("当前存储不支持保存章前人物博弈决策。");
  }
  const resolution = {
    action: input.action,
    note: input.note?.trim() || null,
    recordedAt: new Date().toISOString(),
    gateRecordedAt: gate.recordedAt,
  } as const;
  const contentRef = JSON.stringify(resolution);
  const contentHash = createHash("sha256").update(contentRef).digest("hex").slice(0, 24);
  await prisma.directorNextArtifact.upsert({
    where: { id: resolutionArtifactId(input.novelId, input.chapterId) },
    create: {
      id: resolutionArtifactId(input.novelId, input.chapterId),
      novelId: input.novelId,
      type: PRE_SCENE_GATE_RESOLUTION_ARTIFACT_TYPE,
      scope: input.chapterId,
      version: 1,
      status: "user_edited",
      protectedUserContent: false,
      contentRef,
      contentHash,
      producedByRunId: null,
    },
    update: {
      status: "user_edited",
      contentRef,
      contentHash,
    },
  });
  return resolution;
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
    gate.focus ? "关键场景独立选择=" + JSON.stringify(gate.focus) : "",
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

function contextFingerprint(result: { context: { blocks: Array<{ id: string; group: string; content: string }>; selectedBlockIds: string[] } }): string {
  const selected = result.context.selectedBlockIds
    .map((id) => result.context.blocks.find((block) => block.id === id))
    .filter((block): block is { id: string; group: string; content: string } => Boolean(block))
    .map((block) => ({ id: block.id, group: block.group, content: block.content }));
  return createHash("sha256").update(JSON.stringify(selected)).digest("hex");
}

function toObservability(result: { meta: { tokenUsage?: { promptTokens: number; completionTokens: number; totalTokens: number } | null; latencyMs: number }; context: { blocks: Array<{ id: string; group: string; content: string }>; selectedBlockIds: string[] } }, promptVersion: string): PreSceneGateObservability {
  return {
    contextFingerprint: contextFingerprint(result),
    gatePromptVersion: promptVersion,
    adjudicationPromptVersion: null,
    callCount: 1,
    estimatedInputTokens: result.context.blocks
      .filter((block) => result.context.selectedBlockIds.includes(block.id))
      .reduce((sum, block) => sum + Math.max(0, Math.trunc((block.content.length + 3) / 4)), 0),
    promptTokens: result.meta.tokenUsage?.promptTokens ?? null,
    completionTokens: result.meta.tokenUsage?.completionTokens ?? null,
    totalTokens: result.meta.tokenUsage?.totalTokens ?? null,
    latencyMs: Math.max(0, Math.trunc(result.meta.latencyMs)),
  };
}

function mergeObservability(base: PreSceneGateObservability, result: { meta: { tokenUsage?: { promptTokens: number; completionTokens: number; totalTokens: number } | null; latencyMs: number }; context: { blocks: Array<{ id: string; group: string; content: string }>; selectedBlockIds: string[] } }): PreSceneGateObservability {
  const usage = result.meta.tokenUsage;
  return {
    ...base,
    contextFingerprint: createHash("sha256").update(base.contextFingerprint + contextFingerprint(result)).digest("hex"),
    callCount: base.callCount + 1,
    estimatedInputTokens: base.estimatedInputTokens + result.context.blocks
      .filter((block) => result.context.selectedBlockIds.includes(block.id))
      .reduce((sum, block) => sum + Math.max(0, Math.trunc((block.content.length + 3) / 4)), 0),
    promptTokens: base.promptTokens === null || usage == null ? null : base.promptTokens + usage.promptTokens,
    completionTokens: base.completionTokens === null || usage == null ? null : base.completionTokens + usage.completionTokens,
    totalTokens: base.totalTokens === null || usage == null ? null : base.totalTokens + usage.totalTokens,
    latencyMs: base.latencyMs + Math.max(0, Math.trunc(result.meta.latencyMs)),
  };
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
        gate.focus ? "对应场景：" + JSON.stringify(writeContext.scenePlan?.scenes[gate.focus.sceneIndex - 1]).slice(0, 900) : "",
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
  if (contextPackage.preSceneGateObservability) {
    contextPackage.preSceneGateObservability = { ...mergeObservability(contextPackage.preSceneGateObservability, result),
      adjudicationPromptVersion: preSceneAdjudicationPrompt.version };
  }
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
        writeContext.scenePlan?.scenes.length ? "场景卡（编号从 1 开始）\n" + sceneCandidates(writeContext) : "",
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
  contextPackage.preSceneGateObservability = toObservability(result, preSceneGatePrompt.version);
  const { nomination, ...chapter } = result.output;
  const gate = normalizeGate(chapter, contextPackage);
  if (nomination) {
    const observation = contextPackage.preSceneGateObservability;
    const isolated = isolateSceneChoice(writeContext, gate, nomination);
    if (!isolated) observation.focusStatus = "invalid_target";
    else if (options.canDeepen && !(await options.canDeepen())) observation.focusStatus = "budget_limited";
    else {
      observation.focusPromptVersion = sceneChoicePrompt.version;
      try {
        const choice = await runStructuredPrompt({
          asset: sceneChoicePrompt, promptInput: {}, contextBlocks: [isolated.block],
          options: { provider: options.provider, model: options.model, temperature: 0.25, reasoningEnabled: false,
            maxTokens: 600, novelId: options.novelId, chapterId: contextPackage.chapter.id,
            stage: "chapter_scene_choice", sceneIndex: nomination.sceneIndex, triggerReason: "chapter_initial_draft" },
        });
        contextPackage.preSceneGateObservability = mergeObservability(observation, choice);
        gate.focus = { ...choice.output, ...isolated.identity };
        gate.adjudication = await adjudicateGate(gate, contextPackage, options);
        contextPackage.preSceneGateObservability.focusStatus = "completed";
      } catch (error) {
        delete gate.focus;
        const stats = contextPackage.preSceneGateObservability;
        stats.focusStatus = "unavailable";
        stats.callCount++;
        stats.promptTokens = stats.completionTokens = stats.totalTokens = null;
        console.warn("[scene-choice] keeping chapter decision", contextPackage.chapter.id,
          error instanceof Error ? error.message : String(error));
      }
    }
  }
  if (!gate.adjudication && contextPackage.preSceneGateObservability.callCount < 3
    && (gate.status !== "aligned" || gate.conflicts.length > 0)) {
    gate.adjudication = await adjudicateGate(gate, contextPackage, options);
  }
  contextPackage.preSceneGate = gate;
  if (contextPackage.chapterWriteContext) {
    contextPackage.chapterWriteContext.preSceneGate = gate;
  }
  return gate;
}
