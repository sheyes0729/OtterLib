import type { Router } from "express";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { validate } from "../../../../middleware/validate";
import { readPreSceneGate } from "../../../../services/novel/runtime/preSceneGate";
import type { ZodTypeAny } from "zod";

interface RegisterNovelPreSceneGateRoutesInput {
  router: Router;
  chapterParamsSchema: ZodTypeAny;
}

export function registerNovelPreSceneGateRoutes(input: RegisterNovelPreSceneGateRoutesInput): void {
  input.router.get(
    "/:id/chapters/:chapterId/pre-scene-gate",
    validate({ params: input.chapterParamsSchema }),
    async (req, res, next) => {
      try {
        const { id, chapterId } = req.params as { id: string; chapterId: string };
        const data = await readPreSceneGate(id, chapterId);
        res.status(200).json({ success: true, data, message: "Chapter Pre-Scene Gate loaded." } satisfies ApiResponse<typeof data>);
      } catch (error) {
        next(error);
      }
    },
  );
}
