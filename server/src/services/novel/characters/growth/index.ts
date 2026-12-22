import type { Prisma } from "@prisma/client";
import type { GrowthDecision, GrowthRecord } from "@ai-novel/shared/types/chapterRuntime";
import { AppError } from "../../../../middleware/errorHandler";
import { assertNovelDirectorVersion } from "../../../../modules/novel/director-routing/ownership";
import { lockNovelForCharacterEdit, readCharacterEditBoundary } from "../characterEditBoundary";
import { digest, growthType, parseRecord } from "./records";

function stale(): never {
  throw new AppError("创作进度或角色资料有变化，请重新预览后保存。", 409, {
    uiMessage: { key: "serviceErrors:writingProgressOrCharacterDetailsChangedPreviewAgainBeforeSaving" },
  });
}

async function load(db: Prisma.TransactionClient, novelId: string, chapterId: string, id?: string) {
  const identity = await assertNovelDirectorVersion(novelId, "v2", undefined, db);
  const chapter = await db.chapter.findFirst({ where: { id: chapterId, novelId },
    select: { content: true, order: true, updatedAt: true, riskFlags: true } });
  if (!chapter) throw new AppError("章节不属于当前小说。", 404, {
    uiMessage: { key: "serviceErrors:chapterDoesNotBelongToCurrentNovel" },
  });
  const rows = await db.directorNextArtifact.findMany({
    where: { id, novelId, type: growthType, scope: chapterId, status: { in: ["confirmed", "user_edited"] } },
    orderBy: { version: "desc" },
  });
  if (!rows.length) return [];
  const records = rows.map(parseRecord);
  const actors = await db.character.findMany({
    where: { novelId, id: { in: records.map(r => r.characterId) } },
    select: { id: true, updatedAt: true, moralLine: true, innerNeed: true, fear: true, misbelief: true },
  });
  const last = await db.chapter.aggregate({ where: { novelId, content: { not: "" } }, _max: { order: true } });
  const effectiveFrom = Math.max(chapter.order, last._max.order ?? 0) + 1;
  const hash = digest(chapter.content ?? "");
  const source = chapter.riskFlags && JSON.parse(chapter.riskFlags)?.productionKernel;
  return rows.flatMap((row, index) => {
    const record = records[index]!;
    const actor = actors.find(a => a.id === record.characterId);
    const decided = record.status === "approved" || record.status === "rejected";
    if (record.chapterId !== chapterId || (!decided && record.runId !== source?.runId)) return [];
    const valid = actor && actor[record.field]?.trim() === record.before && identity.epoch === record.epoch
      && record.contentHash === hash && source?.contentHash === hash && chapter.order === record.chapterOrder;
    const fingerprint = digest(JSON.stringify([row.contentHash, chapter.updatedAt, actor?.updatedAt, effectiveFrom, identity.epoch]));
    const view: GrowthRecord = {
      id: row.id, fingerprint, characterId: record.characterId, characterName: record.characterName,
      field: record.field, before: record.before, quote: record.quote, reason: record.reason,
      consequence: record.consequence, change: record.change,
      status: decided || valid ? record.status : "stale",
      effectiveFrom: record.status === "pending" && valid ? effectiveFrom : record.effectiveFrom,
    };
    return [{ row, record, view, actor, chapter }];
  });
}

export async function readGrowth(db: Prisma.TransactionClient, novelId: string, chapterId: string) {
  return (await load(db, novelId, chapterId)).map(item => item.view);
}

// The author supplies only a decision on a server-built proposal. No writeable field or value comes from HTTP.
export async function decideGrowth(tx: Prisma.TransactionClient, novelId: string, chapterId: string, input: GrowthDecision) {
  await lockNovelForCharacterEdit(tx, novelId);
  const [item] = await load(tx, novelId, chapterId, input.id);
  if (!item || item.view.status !== "pending" || item.view.fingerprint !== input.fingerprint) stale();
  const { view, row, record, actor, chapter } = item;
  if (!actor || !record.change || !view.effectiveFrom) stale();
  const approve = input.action === "approve";
  if (approve) {
    const boundary = await readCharacterEditBoundary(tx, novelId, true);
    if (boundary.reason) throw new AppError(boundary.reason, 409);
  }
  const locked = await tx.chapter.updateMany({
    where: { id: chapterId, novelId, order: chapter.order, updatedAt: chapter.updatedAt, content: chapter.content },
    data: { updatedAt: chapter.updatedAt },
  });
  if (locked.count !== 1) stale();
  const now = new Date();
  if (approve) {
    const updated = await tx.character.updateMany({
      where: { id: actor.id, novelId, updatedAt: actor.updatedAt, [record.field]: actor[record.field] },
      data: { [record.field]: record.change.after, lastEvolvedAt: now },
    });
    if (updated.count !== 1) stale();
    await tx.characterTimeline.create({ data: { novelId, characterId: actor.id, chapterOrder: view.effectiveFrom,
      title: "作者确认人物成长", content: record.before + " → " + record.change.after, source: "author_adjust" } });
  }
  const contentRef = JSON.stringify({ ...record, status: approve ? "approved" : "rejected",
    effectiveFrom: approve ? view.effectiveFrom : null, decidedAt: now.toISOString() });
  const saved = await tx.directorNextArtifact.updateMany({
    where: { id: row.id, novelId, type: growthType, scope: chapterId, contentHash: row.contentHash, status: "confirmed" },
    data: { contentRef, contentHash: digest(contentRef), status: "user_edited", protectedUserContent: true },
  });
  if (saved.count !== 1) stale();
  return { characterId: actor.id, approved: approve };
}
