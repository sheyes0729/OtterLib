const test = require("node:test");
const assert = require("node:assert/strict");

const {
  preSceneGateSchema,
  storedPreSceneGateSchema,
} = require("@ai-novel/shared/types/chapterRuntime");
const {
  buildPreSceneGateContextBlocks,
} = require("../dist/prompting/prompts/novel/preSceneGate.prompts");
const {
  buildPreSceneAdjudicationContextBlocks,
} = require("../dist/prompting/prompts/novel/preSceneAdjudication.prompts");
const {
  buildChapterWriterContextBlocks,
} = require("../dist/prompting/prompts/novel/chapterLayeredContext");
const { ensurePreSceneGate } = require("../dist/services/novel/runtime/preSceneGate");

const gate = {
  version: "v1",
  status: "adjusted",
  summary: "角色先确认风险，再决定是否接触来客。",
  decisions: [{
    characterId: "char-1",
    characterName: "陈默",
    immediateWant: "按时打烊并保持安静。",
    pressure: "门外有人持续求助。",
    knownFacts: ["有人在敲门。"],
    blindSpots: ["不知道来客身份和真实目的。"],
    options: [{
      label: "隔门确认",
      benefit: "降低未知风险。",
      cost: "可能错过离开的时机。",
      foundationFit: "aligned",
    }],
    preferredAction: "先隔门确认，不立即开门。",
    refusalReason: "不愿在不明来历的情况下把麻烦带进店里。",
    emotionalStance: "疲惫而警觉。",
    confidence: 0.82,
  }],
  conflicts: [],
  directorNotes: ["保持角色底线，不强行让角色直接接受委托。"],
  adjudication: {
    status: "adjusted",
    summary: "保留角色先确认风险的倾向，改变事件进入方式。",
    adjustments: [{
      characterId: "char-1",
      characterName: "陈默",
      originalExpectation: "直接开门接待来客。",
      adjustedApproach: "先隔门确认，再决定是否开门。",
      rationale: "符合不问来历和避免麻烦的底色。",
      preservesFoundation: true,
    }],
    conflicts: [],
    authorReviewRequired: false,
  },
};

test("pre-scene gate schema keeps blind spots and safe options structured", () => {
  const parsed = preSceneGateSchema.parse(gate);
  assert.equal(parsed.decisions[0].blindSpots[0], "不知道来客身份和真实目的。");
  assert.equal(parsed.decisions[0].options[0].foundationFit, "aligned");
});

test("stored pre-scene gate keeps observability separate from writer-facing gate", () => {
  const stored = storedPreSceneGateSchema.parse({
    chapterId: "c1",
    chapterOrder: 1,
    recordedAt: "2026-12-21T00:00:00.000Z",
    gate,
    observability: {
      contextFingerprint: "a".repeat(64),
      gatePromptVersion: "v1",
      adjudicationPromptVersion: "v1",
      callCount: 2,
      estimatedInputTokens: 480,
      promptTokens: 420,
      completionTokens: 180,
      totalTokens: 600,
      latencyMs: 1200,
    },
  });
  assert.equal(stored.observability.callCount, 2);
  assert.equal(stored.gate.decisions[0].characterName, "陈默");
});

test("pre-scene gate prompt context stays compact and separated", () => {
  const blocks = buildPreSceneGateContextBlocks({
    mission: "章节目标：处理门外来客。",
    participants: "- characterId=char-1 | name=陈默",
    hardFacts: "- 陈默\n  moralLine=不问来历",
    information: "- holder=character:char-1 | status=known | fact=有人敲门",
  });
  assert.deepEqual(blocks.map((block) => block.group), [
    "pre_scene_mission",
    "pre_scene_participants",
    "pre_scene_hard_facts",
    "pre_scene_information",
  ]);
  assert.ok(blocks.every((block) => block.estimatedTokens <= 900));
});

test("director adjudication keeps the gate and mission in separate blocks", () => {
  const blocks = buildPreSceneAdjudicationContextBlocks({
    mission: "章节目标：处理门外来客。",
    gate: "Gate status=conflict",
    foundation: "- char-1/陈默: moralLine=不问来历",
  });
  assert.deepEqual(blocks.map((block) => block.group), [
    "pre_scene_adjudication_mission",
    "pre_scene_adjudication_gate",
    "pre_scene_adjudication_foundation",
  ]);
});

test("writer context exposes the gate without changing legacy context", () => {
  const context = {
    bookContract: { title: "测试", genre: "悬疑", targetAudience: "成人", sellingPoint: "", first30ChapterPromise: "", narrativePov: "third", pacePreference: "", emotionIntensity: "", toneGuardrails: [], hardConstraints: [], readingPromise: "", protagonistFantasy: "", coreSellingPoint: "", chapter3Payoff: "", chapter10Payoff: "", chapter30Payoff: "", escalationLadder: "", relationshipMainline: "", activeMilestonePayoffs: [], completionMode: "serial_book", promiseScope: "first_30_chapters", targetChapterCount: null, endingRequiredBy: null },
    productionFoundationPrompt: "",
    macroConstraints: null,
    volumeWindow: null,
    narrativeProgressHint: null,
    chapterMission: { chapterId: "c1", chapterOrder: 1, title: "雨夜", objective: "处理来客", expectation: "保留悬念", taskSheet: null, targetWordCount: null, planRole: null, hookTarget: "", mustAdvance: [], mustPreserve: [], riskNotes: [] },
    nextAction: "write_chapter",
    chapterStateGoal: null,
    protectedSecrets: [], payoffDirectives: [], obligationContract: { mustHitNow: [], mustPreserve: [], requiredPayoffTouches: [], requiredCharacterAppearances: [], requiredGoalChanges: [], canDefer: [], forbiddenCrossings: [] },
    chapterBoundary: null, lengthBudget: null, scenePlan: null,
    readerExperience: { readerQuestion: "", promisedReward: "", rewardLevel: "partial", protagonistWant: "", primaryResistance: "", keyTurn: "", emotionalShift: "", informationReveal: "", netChange: "", inheritedHookResponsibilities: [], endingHook: "" },
    participants: [], characterHardFacts: [], characterBehaviorGuides: [], activeRelationStages: [], pendingCandidateGuards: [], localStateSummary: "", openConflictSummaries: [], ledgerPendingItems: [], ledgerUrgentItems: [], ledgerOverdueItems: [], ledgerSummary: null, timelineContext: null, characterResourceContext: null, recentChapterSummaries: [], previousChapterContent: null, previousChapterTail: null, openingAntiRepeatHint: "", styleContract: null, styleConstraints: [], continuationConstraints: [], adaptationCarryoverGuidance: null, ragFacts: [], completedMilestones: [], recentScenePatterns: [], preSceneGate: gate,
  };
  const groups = buildChapterWriterContextBlocks(context).map((block) => block.group);
  assert.ok(groups.includes("character_pre_scene_gate"));
});

test("V1 context skips the gate without invoking a model", async () => {
  const contextPackage = { characterPerspectiveEnabled: false, preSceneGate: null, chapter: { id: "c1", title: "测试", order: 1 }, chapterWriteContext: { participants: [] } };
  assert.equal(await ensurePreSceneGate(contextPackage, { novelId: "n1" }), null);
});
