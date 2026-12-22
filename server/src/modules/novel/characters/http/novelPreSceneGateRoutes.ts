import type { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { validate } from "../../../../middleware/validate";
import { readPreSceneGate } from "../../../../services/novel/runtime/preSceneGate";
import type { ZodTypeAny } from "zod";
import { AppError } from "../../../../middleware/errorHandler";
import { prisma } from "../../../../db/prisma";
import { persistPreSceneGateResolution } from "../../../../services/novel/runtime/preSceneGate";
import { growthDecisionSchema, type GrowthDecision } from "@ai-novel/shared/types/chapterRuntime";
import { decideGrowth, readGrowth } from "../../../../services/novel/characters/growth";
import { withSqliteRetry } from "../../../../db/sqliteRetry";
import { novelEventBus } from "../../../../events/publisher";
import { queueRagUpsert } from "../../../../services/novel/novelCoreSupport";

interface RegisterNovelPreSceneGateRoutesInput {
  router: Router;
  chapterParamsSchema: ZodTypeAny;
  preSceneGateResolutionSchema: ZodTypeAny;
}

export function registerNovelPreSceneGateRoutes(input: RegisterNovelPreSceneGateRoutesInput): void {
  const path = "/:id/chapters/:chapterId/character-growth";
  input.router.get(path, validate({ params: input.chapterParamsSchema }), async (req, res, next) => {
    try {
      const { id, chapterId } = req.params as { id: string; chapterId: string };
      res.json({ success: true, data: await readGrowth(prisma, id, chapterId) });
    } catch (error) { next(error); }
  });
  input.router.post(path, validate({ params: input.chapterParamsSchema, body: growthDecisionSchema }), async (req, res, next) => {
    try {
      const { id, chapterId } = req.params as { id: string; chapterId: string };
      const data = await withSqliteRetry(() => prisma.$transaction(tx =>
        decideGrowth(tx, id, chapterId, req.body as GrowthDecision)), { label: "character.growth" });
      if (data.approved) {
        queueRagUpsert("character", data.characterId);
        await novelEventBus.emit({ type: "character:changed", payload: { novelId: id, characterId: data.characterId } });
      }
      res.json({ success: true, data });
    } catch (error) { next(error); }
  });
  input.router.get(
    "/:id/chapters/:chapterId/pre-scene-gate",
    validate({ params: input.chapterParamsSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as { id: string; chapterId: string };
        const chapter = await prisma.chapter.findFirst({ where: { id: chapterId, novelId: id }, select: { id: true } });
        if (!chapter) throw new AppError("章节不属于当前小说。", 404, { uiMessage: { key: "serviceErrors:chapterDoesNotBelongToCurrentNovel" } });
        const data = await readPreSceneGate(id, chapterId);
        res.status(200).json({ success: true, data, message: "Chapter Pre-Scene Gate loaded." } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );
  input.router.post(
    "/:id/chapters/:chapterId/pre-scene-gate/resolution",
    validate({ params: input.chapterParamsSchema, body: input.preSceneGateResolutionSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as { id: string; chapterId: string };
        const chapter = await prisma.chapter.findFirst({ where: { id: chapterId, novelId: id }, select: { id: true } });
        if (!chapter) throw new AppError("章节不属于当前小说。", 404, { uiMessage: { key: "serviceErrors:chapterDoesNotBelongToCurrentNovel" } });
        const body = req.body as { action: "accept_adjustment" | "keep_conflict"; note?: string | null };
        const data = await persistPreSceneGateResolution({ novelId: id, chapterId, ...body });
        res.status(200).json({ success: true, data, message: "Pre-Scene Gate resolution saved." } satisfies ApiResponse<typeof data>);
      } catch (error) {
        if (error instanceof Error && /章前人物博弈|导演裁决|存储不支持/.test(error.message)) {
          next(new AppError(error.message, 400));
          return;
        }
        next(error);
      }
    },
  );
}
