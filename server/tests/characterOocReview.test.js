const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { chapterAcceptanceAssessmentPrompt: asset, characterReviewSources } =
  require("../dist/prompting/prompts/novel/chapterAcceptance.prompts");
const { preparePromptExecution } = require("../dist/prompting/core/promptRunner");
const { projectAcceptance } = require("../dist/modules/production/infrastructure/stages/acceptanceProjection");
const { selectCandidate } = require("../dist/modules/production/domain/candidateSelection");
const { hasRepairableRisk, hasBlockingRisk } = require("../dist/modules/production/domain/rules/quality");
const { ChapterPatchRepairService, ChapterPatchRepairFailedError } = require("../dist/services/novel/chapterPatchRepairService");
const { buildKernelPatchPromptRequest, buildKernelAcceptancePromptRequest } =
  require("../dist/modules/production/infrastructure/services/prompts/nativeRequests");
const { prepareChapterRepairExecution } = require("../dist/services/novel/runtime/repair/chapterRepairRuntime");
const runner = require("../dist/prompting/core/promptRunner");
const hash = text => createHash("sha256").update(text).digest("hex");
const quote = "周伯说出了李家昨晚吵架的原因。";
const replacement = "周伯问李家昨晚是不是出了事。";
const content = "陈默关了收音机，没提刚才听来的事。\n" + quote + "\n雨声盖住了门铃。";
const actor = { id: "zhou", name: "周伯", perspective: {
  foundation: { moralLine: "不打听街坊私事" }, emotion: "担心",
  knowledge: { knownFacts: [], misbeliefs: [], information: [
    { holderType: "character", holderRefId: "zhou", fact: "李家争吵的原因", status: "unknown" },
    { holderType: "character", holderRefId: "mo", fact: "收音机说了实情", status: "known" },
  ] },
} };
const contextPackage = { characterPerspectiveEnabled: true, chapterWriteContext: { participants: [actor] } };
const request = { novelTitle: "老街", chapterOrder: 1, chapterTitle: "雨夜", content, contextPackage };
const input = { ...request, characterSources: characterReviewSources(contextPackage) };
const finding = { actor: 1, basis: 3, dimension: "knowledge", quote, verdict: "local_conflict",
  reason: "周伯没有获得消息", correction: "只保留试探" };
function raw(checks, extra = {}) {
  return asset.outputSchema.parse({ status: "accepted", styleReview: null, summary: "核对本章",
    score: { coherence: 85, pacing: 81, repetition: 80, engagement: 83, voice: 83, overall: 84 },
    continuePolicy: "continue", assetSyncRecommendation: { reason: "照常同步" }, characterChecks: checks, ...extra });
}
const validate = (checks, overrides = {}, extra = {}) => asset.postValidate(raw(checks, extra), { ...input, ...overrides }, {});
const runtime = report => ({ context: {}, audit: { openIssues: report.blockingIssues.map(issue => ({ ...issue,
  auditType: "character", id: "audit:" + issue.code })) }, meta: { repairDirectives: report.repairDirectives } });
const patch = (code, extra = {}) => ({ id: "p", targetExcerpt: quote, replacement,
  issueIds: [code], reason: "保留猜测", ...extra });

test("V2 native request scopes the actual review and keeps V1 and empty contexts unchanged", async () => {
  const native = await buildKernelAcceptancePromptRequest(request, async () => ({ blocks: [] }));
  assert.deepEqual(native.promptInput.characterSources, input.characterSources);
  const text = preparePromptExecution(native).messages.map(m => m.content).join("\n");
  assert.match(text, /characterChecks/);
  assert.match(text, /unknown=李家争吵的原因/);
  assert.doesNotMatch(text, /收音机说了实情/);
  assert.equal(characterReviewSources({ ...contextPackage, characterPerspectiveEnabled: false }), undefined);
  assert.equal(characterReviewSources({ characterPerspectiveEnabled: true }), undefined);
  assert.equal(validate(undefined, { characterSources: undefined }).status, "accepted");
  assert.throws(() => validate(undefined), /characterChecks/);
});

test("negation, a guess, an earned change and no related action carry no repair authority", () => {
  for (const [verdict, line] of [["consistent", "周伯并不知道他们为什么吵架。"],
    ["uncertain", "周伯猜他们是吵架了吧。"], ["consistent", "李大爷当面说了原委，周伯才明白。"]]) {
    const report = validate([{ ...finding, quote: line, verdict, correction: null }], { content: line });
    assert.deepEqual(report.blockingIssues, []);
    assert.deepEqual(report.repairDirectives, []);
  }
  assert.equal(validate([]).status, "accepted");
});

test("an earned reversal can preserve emotional inertia without a monologue or an automatic edit", () => {
  const mind = { characterId: actor.id, privateIntent: "想赶在关门前回家", emotionalStance: "仍在生气",
    decisionTrigger: "有人受伤时先救人" };
  const sources = characterId => characterReviewSources({ ...contextPackage, chapterWriteContext: {
    participants: [{ ...actor, perspective: { ...actor.perspective, mind: { ...mind, characterId } } }],
  } });
  const characterSources = sources(actor.id);
  const basis = characterSources[0].basis;
  assert.ok(basis.includes("私下诉求=想赶在关门前回家"));
  assert.ok(!sources("mo")[0].basis.includes("私下诉求=想赶在关门前回家"));
  const quote = "周伯见他袖口渗血，板着脸折回来，把伞塞到他手里。";
  const report = validate([
    { actor: 1, basis: basis.indexOf("改变选择的条件=有人受伤时先救人") + 1, dimension: "motivation",
      quote, verdict: "consistent", reason: "见人受伤才放弃赶路" },
    { actor: 1, basis: basis.indexOf("余情=仍在生气") + 1, dimension: "emotion",
      quote, verdict: "consistent", reason: "帮忙时仍板着脸" },
  ], { characterSources, content: quote });
  assert.deepEqual(report.repairDirectives, []);
  assert.deepEqual(report.blockingIssues, []);
});

test("invalid sources, stale or ambiguous quotes and duplicate checks cannot authorize repair or recovery", () => {
  for (const item of [{ actor: 2 }, { basis: 9 }, { quote: "正文没有这句。" }, { correction: null }]) {
    const checks = [{ ...finding, ...item }];
    assert.throws(() => validate(checks), /人物一致性/);
    assert.throws(() => asset.postValidateFailureRecovery({ rawOutput: raw(checks), promptInput: input }), /人物一致性/);
  }
  assert.throws(() => validate([finding], { content: content + quote }), /唯一/);
  assert.throws(() => validate([finding, finding]), /重复/);
  assert.throws(() => validate([], {}, { blockingIssues: validate([finding]).blockingIssues }), /保留编号/);
});

test("manual review remains debt even alongside an unrelated authorized repair", async t => {
  const report = validate([{ ...finding, verdict: "review" }], {}, { status: "needs_manual_review", continuePolicy: "pause" });
  const verdict = projectAcceptance({ content, stage: "accept", assessment: report });
  assert.equal(hasRepairableRisk(verdict), false);
  assert.equal(hasBlockingRisk(verdict), false);
  assert.equal(verdict.replan, "none");
  assert.equal(report.continuePolicy, "continue");
  const pkg = runtime(report);
  pkg.audit.openIssues.push({ id: "other", code: "other" });
  t.mock.method(runner, "runStructuredPrompt", async () => ({ output: { summary: "越界", patches: [patch("other")] } }));
  await assert.rejects(new ChapterPatchRepairService().repair({ ...request, issues: [], runtimePackage: pkg }),
    ChapterPatchRepairFailedError);
});

test("V2 local repair replaces only the authorized quote, verifies facts, and selects only an improved draft", async t => {
  const report = validate([finding]);
  const [issue] = report.blockingIssues;
  assert.equal(issue.category, "character");
  assert.equal(issue.evidence, quote);
  assert.match(issue.fixSuggestion, /周伯/);
  const original = projectAcceptance({ content, stage: "accept", assessment: report });
  assert.equal(hasRepairableRisk(original), true);
  assert.equal(hasBlockingRisk(original), false);
  const pkg = runtime(report);
  const native = buildKernelPatchPromptRequest({ ...request, issues: [], runtimePackage: pkg });
  t.mock.method(runner, "runStructuredPrompt", async call => {
    assert.deepEqual(call.promptInput.characterTargets, native.promptInput.characterTargets);
    assert.match(preparePromptExecution(call).messages.at(-1).content, /只替换这一句/);
    return { output: { summary: "改为试探", patches: [patch(issue.code)] } };
  });
  const result = await prepareChapterRepairExecution({ ...request, issues: [], runtimePackage: pkg, options: { repairMode: "heavy_repair" } });
  assert.equal(result.kind, "patched");
  assert.equal(result.content, content.replace(quote, replacement));
  assert.deepEqual(result.styleRewriteBaseline.allowedCorrectionIssueIds, [issue.code]);
  const verify = { content: result.content, repairReviewBaseline: report, styleRewriteBaseline: result.styleRewriteBaseline };
  const check = { ...finding, verdict: "consistent", quote: replacement, reason: "只是在试探", correction: null };
  const repairVerification = { contentHash: hash(result.content), checks: [
    { kind: "issue", key: issue.code, status: "resolved", currentEvidence: replacement, reason: "没有断言" }],
    factPreservation: { sourceContentHash: hash(content), status: "authorized_correction", correctionIssueIds: [issue.code],
      currentEvidence: replacement, reason: "只修改该角色的越界断言" } };
  const assessment = validate([check], verify, { repairVerification });
  const candidate = projectAcceptance({ content: result.content, stage: "verify", assessment,
    originalContentHash: hash(content), allowedCorrectionIssueIds: [issue.code] });
  assert.equal(selectCandidate(original, candidate).selected, "candidate");
  assert.equal(selectCandidate(original, { ...candidate, gateAvailable: false }).selected, "original");
  assert.equal(selectCandidate(original, { ...candidate, issues: original.issues }).selected, "original");
  assert.throws(() => validate([], verify, { repairVerification }), /同一人物/);
  assert.throws(() => validate(undefined, { ...verify, characterSources: undefined }, { repairVerification }), /缺少原人物依据/);
  assert.throws(() => validate([{ ...check, verdict: "uncertain" }], verify, { repairVerification }), /同一人物/);
  assert.throws(() => validate([check], verify, { repairVerification: { ...repairVerification, contentHash: "old" } }), /身份/);
});

test("wrong target, unknown permission, deletion, expansion and disabled repair leave the original intact", async t => {
  const report = validate([finding]);
  const code = report.blockingIssues[0].code;
  const service = new ChapterPatchRepairService();
  const req = { ...request, issues: [], runtimePackage: runtime(report) };
  let operation;
  const invoke = t.mock.method(runner, "runStructuredPrompt", async () => ({ output: { summary: "纠正", patches: [operation] } }));
  await assert.rejects(service.repair({ ...req, repairMode: "detect_only" }), ChapterPatchRepairFailedError);
  assert.equal(invoke.mock.callCount(), 0);
  operation = patch(code);
  await assert.rejects(service.repair({ ...req, content: quote }), ChapterPatchRepairFailedError);
  const second = { ...finding, dimension: "emotion", basis: 2, quote: "周伯立刻高兴起来。" };
  const mixedContent = content.replace("雨声盖住了门铃。", second.quote);
  const mixed = runtime(validate([finding, second], { content: mixedContent }));
  invoke.mock.mockImplementationOnce(async () => ({ output: { summary: "改两处", patches: [
    patch(code), patch(mixed.audit.openIssues[1].code, { id: "p2", targetExcerpt: second.quote, replacement: "周伯叹了口气。" }),
  ] } }));
  await assert.rejects(service.repair({ ...req, content: mixedContent, runtimePackage: mixed }), ChapterPatchRepairFailedError);
  for (const extra of [{ targetExcerpt: "雨声盖住了门铃。" }, { issueIds: ["fake"] }, { issueIds: [] },
    { replacement: "" }, { replacement: "解释".repeat(80) }, { targetExcerpt: content }]) {
    operation = patch(code, extra);
    await assert.rejects(service.repair(req), ChapterPatchRepairFailedError);
    assert.equal(req.content, content);
  }
});
