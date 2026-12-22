import { createContextBlock } from "../../../../prompting/core/contextBudget";
import { resolvePromptContextBlocksForAsset } from "../../../../prompting/context/promptContextResolution";
import { buildChapterWriterContextBlocks, sanitizeWriterContextBlocks } from "../../../../prompting/prompts/novel/chapterLayeredContext";
import { chapterWriterPrompt } from "../../../../prompting/prompts/novel/chapterWriter.prompts";
import { normalizeWritingLanguage } from "@ai-novel/shared/types/novel";
import type { WritingPlatformSnapshot } from "@ai-novel/shared/types/writingPlatform";
import type { RegisteredChapterWriterDependencies } from "../../../../modules/production";
import { formatActiveSteeringDirectivesForPrompt, readBookSteeringDirectives } from "../../../../services/novel/steering/bookSteeringDirectives";
import { ensurePreSceneGate, persistPreSceneGate } from "../../../../services/novel/runtime/preSceneGate";
import type { NativeStageDependencies } from "./types";

/** Same platform contract, sanitization and broker as the native chapter writer. */
export function nativeWriterContext({ db, budget }: NativeStageDependencies): RegisteredChapterWriterDependencies["resolveContext"] {
  return async (run, prepared) => {
    const chapterWriteContext = prepared.contextPackage.chapterWriteContext;
    if (!chapterWriteContext) throw new Error("Chapter runtime context is required before chapter generation.");
    // The optional gate runs during description, before the kernel reserves the writer call.
    // Leave top-ups, blocking and resume to the existing writer budget check.
    const draftBudget = run.snapshots.profile.outputBudgets.draft;
    const canPlan = draftBudget && prepared.contextPackage.characterPerspectiveEnabled && !prepared.contextPackage.preSceneGate
      && chapterWriteContext.participants.length > 0
      && (await budget.read(run.progress.unit)).remaining >= draftBudget;
    try {
      const gate = canPlan ? await ensurePreSceneGate(prepared.contextPackage, {
        novelId: run.progress.unit.novelId,
        provider: run.snapshots.model.provider,
        model: run.snapshots.model.model,
        temperature: 0.25,
        canDeepen: async () => (await budget.read(run.progress.unit)).remaining >= draftBudget + 600 + 1800,
      }) : prepared.contextPackage.preSceneGate;
      if (gate) {
        await persistPreSceneGate({
          novelId: run.progress.unit.novelId,
          chapterId: run.progress.unit.chapterId,
          chapterOrder: run.progress.unit.order,
          gate,
          observability: prepared.contextPackage.preSceneGateObservability,
        });
      }
    } catch (error) {
      console.warn("[pre-scene-gate] skipped after structured call failure", {
        novelId: run.progress.unit.novelId,
        chapterId: run.progress.unit.chapterId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const [novel, directives] = await Promise.all([
      db.novel.findUniqueOrThrow({ where: { id: run.progress.unit.novelId }, select: { writingPlatformSnapshotJson: true, writingLanguage: true } }),
      readBookSteeringDirectives(run.progress.unit.novelId),
    ]);
    let content = "沿用通用中文商业网文写法，保持情节推进、人物主动、因果清晰和章节回报。";
    if (novel.writingPlatformSnapshotJson) {
      try { const snapshot = JSON.parse(novel.writingPlatformSnapshotJson) as WritingPlatformSnapshot;
        content = `${snapshot.label}（配置版本 ${snapshot.profileVersion}）：${snapshot.guidance.drafting}`;
      } catch { /* Native compatibility for pre-snapshot books. */ }
    }
    const steeringBlock = formatActiveSteeringDirectivesForPrompt(directives, normalizeWritingLanguage(novel.writingLanguage));
    if (steeringBlock) {
      content = `${content}\n\n${steeringBlock}`;
    }
    const sanitized = sanitizeWriterContextBlocks([createContextBlock({ id: "writing_platform", group: "writing_platform",
      priority: 105, required: true, content }), ...buildChapterWriterContextBlocks(chapterWriteContext)]);
    return (await resolvePromptContextBlocksForAsset({ asset: chapterWriterPrompt, executionContext: {
      entrypoint: "chapter_pipeline", novelId: run.progress.unit.novelId, chapterId: run.progress.unit.chapterId,
      metadata: { chapterWriteContext, chapterBlockMode: "full", ragContext: prepared.contextPackage.ragContext } },
      fallbackBlocks: sanitized.allowedBlocks })).blocks;
  };
}
