import type { ChapterRuntimePackage } from "@ai-novel/shared/types/chapterRuntime";
import type { ChapterPatchRepairPlan } from "@ai-novel/shared/types/chapterPatchRepair";
import { isLocalOoc, isReviewOoc } from "../../../../prompting/prompts/novel/acceptance";
import { STYLE_REWRITE_WHOLE_CHAPTER_BUDGET } from "../../../styleEngine/rewrite";

export function characterPatchScope(runtime?: ChapterRuntimePackage | null) {
  const targets = (runtime?.audit?.openIssues ?? []).flatMap(issue => {
    if (!issue.code || (!isLocalOoc(issue.code) && !isReviewOoc(issue.code))) return [];
    return [{ code: issue.code, id: issue.id, quote: issue.evidence ?? "", patch: isLocalOoc(issue.code) }];
  });
  return targets.length ? targets : undefined;
}

/** Match offsets against the original, never against a previous replacement. */
export function validateCharacterPatches(content: string, plan: ChapterPatchRepairPlan,
  scope: NonNullable<ReturnType<typeof characterPatchScope>>) {
  const compact = (s: string) => s.replace(/\s/gu, "");
  const original = compact(content);
  // Unlike a pasted selection, even a very short chapter must retain its surrounding prose.
  const touched = plan.patches.reduce((sum, patch) => sum + Array.from(compact(patch.targetExcerpt)).length, 0);
  if (touched > Array.from(original).length * STYLE_REWRITE_WHOLE_CHAPTER_BUDGET.wholeChapterTouchedRatioMax) {
    throw new Error("人物局部修文范围过大，保留原稿。");
  }
  const used = new Set<string>();
  for (const patch of plan.patches) {
    const target = compact(patch.targetExcerpt);
    const start = original.indexOf(target);
    if (!target || start < 0 || start !== original.lastIndexOf(target)) throw new Error("局部修文原句不唯一。");
    for (const item of scope) {
      const quote = compact(item.quote);
      const linked = patch.issueIds.includes(item.code) || patch.issueIds.includes(item.id);
      let offset = quote ? original.indexOf(quote) : -1;
      let overlaps = false;
      while (offset >= 0 && offset < start + target.length) {
        if (offset + quote.length > start) { overlaps = true; break; }
        offset = original.indexOf(quote, offset + 1);
      }
      if (!linked && !overlaps) continue;
      if (!linked || !item.patch || item.quote !== patch.targetExcerpt || !content.includes(item.quote)
        || used.has(item.code) || !patch.replacement.trim() || patch.replacement.length > Math.min(240, item.quote.length + 80)) {
        throw new Error("人物局部修文超出原句或授权范围。");
      }
      used.add(item.code);
    }
  }
}
