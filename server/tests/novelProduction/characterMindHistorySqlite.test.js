const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { initializeTemporarySqliteDatabase } = require("../testInfrastructure/tempSqliteDatabase.cjs");

process.env.DATABASE_URL = initializeTemporarySqliteDatabase(mkdtempSync(path.join(tmpdir(), "mind-history-")), "fixture.db");
process.env.RAG_ENABLED = "false";
const { prisma } = require("../../dist/db/prisma");
const { readChapterMinds } = require("../../dist/services/novel/characterMind/ChapterMindSnapshotReader");
const { buildChapterArtifactContentHash: hash } = require("../../dist/services/novel/runtime/artifactSync/ChapterArtifactContentVersion");
const { canonicalStateService, buildRuntimeStateSnapshotFromCanonical } = require("../../dist/services/novel/state/CanonicalStateService");
const { stateService } = require("../../dist/services/state/StateService");
const { withPayoffLedgerReadScope } = require("../../dist/services/payoff/readScope");
const { GenerationContextAssembler } = require("../../dist/services/novel/runtime/GenerationContextAssembler");
const novelId = "history";

test.before(async () => {
  await prisma.novel.create({ data: { id: novelId, title: "山门", directorVersion: "v2" } });
  await prisma.character.createMany({ data: ["a", "b"].map(id => ({
    id, novelId, name: id, role: "主角", moralLine: "不杀无辜", currentState: "未来消息",
  })) });
  await prisma.chapter.createMany({ data: [1, 6, 8, 9, 10, 25].map(order => ({
    id: String(order), order, novelId, title: "山门", content: "原稿" + order,
  })) });
  await prisma.characterMindSnapshot.createMany({ data: [6, 8, 9, 25].map(order => ({
    novelId, characterId: "a", sourceChapterId: String(order), sourceChapterOrder: order, sourceType: "artifact_delta",
    currentInterpretation: "心智" + order, sourceContentHash: hash(order === 9 ? "已改稿" : "原稿" + order), isCurrent: order === 25,
  })) });
  await prisma.characterMindSnapshot.create({ data: {
    novelId, characterId: "b", sourceType: "manual_refresh", currentInterpretation: "无来源",
  } });
  for (const order of [8, 6]) {
    await prisma.storyStateSnapshot.create({ data: {
      novelId, sourceChapterId: String(order), createdAt: new Date(2026, 1, 10 - order),
      characterStates: { create: [{ characterId: order === 6 ? "b" : "a", emotion: "余怒" + order,
        knownFactsJson: '["门锁已坏"]', misbeliefsJson: '["师父在闭关"]' }] },
      informationStates: { create: [
        { holderType: "reader", fact: "师父已死", status: "known" },
        { holderType: "character", holderRefId: "b", fact: "师父已死", status: "suspected" },
        { holderType: "character", fact: "无归属", status: "known" },
      ] },
    } });
  }
});
test.after(() => prisma.$disconnect());

test("replay preserves newer minds, old evidence and the previous valid state on an empty revision", async () => {
  const { writeChapterMinds } = require("../../dist/services/novel/characterMind/ChapterMindSnapshotPolicy");
  const current = () => prisma.characterMindSnapshot.findMany({ where: { characterId: "a", isCurrent: true } });
  const apply = (order, content, deltas) => prisma.$transaction(tx =>
    writeChapterMinds(tx, { novelId, order, chapterId: String(order), content }, deltas));
  const delta = { characterName: "a", currentInterpretation: "疑虑", evidence: ["原稿1"], beliefs: [], misbeliefs: [] };
  await apply(1, "原稿1", [delta]);
  await apply(1, "原稿1", [delta]);
  assert.equal(await prisma.characterMindSnapshot.count({ where: { sourceChapterId: "1" } }), 1);
  assert.deepEqual((await current()).map(item => item.sourceChapterOrder), [25]);
  await prisma.chapter.update({ where: { id: "25" }, data: { content: "改稿" } });
  await assert.rejects(apply(25, "原稿25", []), /正文已更改/);
  assert.deepEqual((await current()).map(item => item.sourceChapterOrder), [25]);
  await apply(25, "改稿", []);
  assert.deepEqual((await current()).map(item => item.sourceChapterOrder), [8]);
  assert.equal(await prisma.characterMindSnapshot.count({ where: { sourceChapterId: "25" } }), 1);
  await prisma.chapter.update({ where: { id: "25" }, data: { content: "原稿25" } });
  await apply(25, "原稿25", [{ ...delta, evidence: ["原稿25"] }]);
});

test("chapter reads exclude future, same-chapter, unanchored and stale revisions", async () => {
  const read = order => readChapterMinds(prisma, novelId, order, ["a", "b"]);
  assert.deepEqual(await read(1), []);
  assert.equal((await read(8))[0].sourceChapterOrder, 6);
  assert.deepEqual((await read(10)).map(row => row.currentInterpretation), ["心智8"]);
  assert.equal((await read(26))[0].currentInterpretation, "心智25");
  assert.equal((await read(undefined)).length, 2);
});

test("as-of view preserves holders, misbeliefs and a returning actor's last emotion", async () => {
  const snap = await canonicalStateService.getSnapshot(novelId, { chapterOrder: 10, usePerspectives: true });
  assert.equal((await stateService.getLatestSnapshotBeforeChapter(novelId, 10)).sourceChapterId, "8");
  assert.equal(snap.characters.find(item => item.characterId === "b").emotion, "余怒6");
  assert.deepEqual(buildRuntimeStateSnapshotFromCanonical(snap).informationStates.map(item => item.holderRefId).sort(), ["b", null]);
  const { contextPackage: ctx } = await withPayoffLedgerReadScope(() => new GenerationContextAssembler().assemble(novelId, "10", {}));
  assert.ok(!ctx.canonicalState.narrative.hiddenKnowledge.includes("无归属"));
  const actor = ctx.characterRoster.find(item => item.id === "a");
  assert.equal(actor.currentState, null);
  assert.equal(actor.perspective.mind.currentInterpretation, "心智8");
  assert.equal(actor.perspective.emotion, "余怒8");
  assert.deepEqual(actor.perspective.knowledge.information, []);
  assert.deepEqual(actor.perspective.knowledge.misbeliefs, ["师父在闭关"]);
  assert.equal(ctx.characterRoster.find(item => item.id === "b").perspective.knowledge.information[0].status, "suspected");
  const { buildChapterWriterContextBlocks, buildChapterReviewContextBlocks, buildChapterRepairContextBlocks,
    buildChapterRepairContext } = require("../../dist/prompting/prompts/novel/chapterLayeredContext");
  const write = ctx.chapterWriteContext;
  const repair = buildChapterRepairContext({ writeContext: write, contextPackage: ctx, issues: [] });
  for (const [blocks, rule] of [
    [buildChapterWriterContextBlocks(write), "不强加独白"],
    [buildChapterReviewContextBlocks(ctx.chapterReviewContext), "局部问题优先建议小修"],
    [buildChapterRepairContextBlocks(repair), "不用未来真相填补动机"],
  ]) {
    const facts = blocks.find(b => b.group === "character_hard_facts");
    assert.ok(facts.required && !facts.allowSummary);
    assert.ok(facts.content.includes(rule));
    assert.match(facts.content, /道德底线=不杀无辜/);
    assert.match(facts.content, /a：.*误判=师父在闭关.*情绪=余怒8.*心智8/);
    assert.match(facts.content, /b：.*\[suspected\]师父已死/);
    assert.doesNotMatch(facts.content, /a：.*师父已死|未来消息|无归属|心智25/);
  }
});

test("prepared work detects edits outside the worker and the next assembly sees current dossiers", async () => {
  const { participantSourcesMatch } = require("../../dist/services/novel/characters/perspective");
  const assemble = () => withPayoffLedgerReadScope(() => new GenerationContextAssembler().assemble(novelId, "10", {}));
  const { contextPackage: ctx } = await assemble();
  const matches = () => participantSourcesMatch(prisma, novelId, 10, ctx);
  assert.ok(ctx.participantSourceFingerprint);
  assert.ok(await matches());
  await prisma.character.create({ data: { id: "other", novelId, name: "未登场", role: "配角" } });
  assert.ok(await matches());
  await prisma.character.update({ where: { id: "a" }, data: { moralLine: "不动刀" } });
  assert.equal(await matches(), false);
  const next = (await assemble()).contextPackage;
  assert.equal(next.characterRoster.find(row => row.id === "a").perspective.foundation.moralLine, "不动刀");
  assert.ok(await participantSourcesMatch(prisma, novelId, 10, next));
  await prisma.chapter.update({ where: { id: "8" }, data: { content: "变更来源", humanEditedAt: new Date(Date.now() + 1000) } });
  assert.equal(await participantSourcesMatch(prisma, novelId, 10, next), false);
  assert.ok(await participantSourcesMatch(prisma, novelId, 10, {}));
  const previous = await stateService.getLatestSnapshotBeforeChapter(novelId, 10, true);
  assert.deepEqual(previous.sourceChapter, { order: 6 });
  const canonical = await canonicalStateService.getSnapshot(novelId, { chapterOrder: 10, usePerspectives: true });
  assert.equal(canonical.sourceSnapshotId, previous.id);
});
