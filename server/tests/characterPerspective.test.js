const test = require("node:test");
const assert = require("node:assert/strict");
const { runtimeCharacterSchema, runtimeCharacterMindStateSchema } = require("@ai-novel/shared/types/chapterRuntime");
const { buildCharacterPerspective } = require("../dist/services/novel/characters/perspective");
const { buildRuntimeCharacterHardFactsList } = require("../dist/services/novel/characters/characterHardFacts");

const role = { id: "a", name: "阿青", role: "主角" };
test("draft and offline review identities follow relevant participant revisions only", () => {
  const { draftPerspectiveFingerprint } = require("../dist/services/novel/runtime/artifactSync/draftPerspectiveFingerprint");
  const { buildInitialAcceptanceContextFingerprint } = require("../dist/services/novel/runtime/acceptance/initialAcceptanceFingerprint");
  const context = { chapterWriteContext: { participants: [role] } };
  assert.equal(draftPerspectiveFingerprint(context), undefined);
  context.chapterWriteContext.participants = [{ ...role, perspective: buildCharacterPerspective(role, undefined,
    { characterId: "a", sourceContentHash: "v1" }, []) }];
  const identities = ctx => [draftPerspectiveFingerprint(ctx), buildInitialAcceptanceContextFingerprint({ contextPackage: ctx })];
  const baseline = identities(context);
  context.characterRoster = [{ id: "other", currentState: "受伤" }];
  assert.deepEqual(identities(context), baseline);
  for (const change of [
    actor => actor.perspective.foundation.moralLine = "不背叛",
    actor => actor.currentGoal = "保护同伴",
    actor => actor.perspective.knowledge.knownFacts.push("门开了"),
    actor => actor.perspective.mind.sourceContentHash = "v2",
  ]) {
    const next = structuredClone(context);
    change(next.chapterWriteContext.participants[0]);
    identities(next).forEach((value, index) => assert.notEqual(value, baseline[index]));
  }
});
test("revision mismatch invalidates stored knowledge and hidden facts never turn into known facts", () => {
  const { snapshotMatches, snapshotVersion, characterInformation } = require("../dist/services/novel/characters/perspective");
  const sourceChapter = { order: 4, content: "没有告诉他" };
  assert.equal(snapshotMatches({ sourceChapter, rawStateJson: JSON.stringify(snapshotVersion("告诉他", 4)) }), false);
  const rows = characterInformation({ stateDeltas: { informationStates: [] },
    characterKnowledgeStates: [{ characterName: "阿青", knownFacts: ["门已开"], hiddenFacts: ["是谁开的门"] }] });
  assert.deepEqual(rows.map(row => row.status), ["known", "unknown"]);
});
test("automatic changes can record guilt but cannot replace convictions or long-term plans", () => {
  const { dynamicCharacterUpdate } = require("../dist/services/novel/characters/perspective");
  assert.deepEqual(dynamicCharacterUpdate({ personality: "冷酷", background: "虚构", development: "放弃信念",
    fear: "无", moralLine: "", currentState: "后悔", currentGoal: "补偿" }), { currentState: "后悔", currentGoal: "补偿" });
});
test("legacy runtime characters require no perspective and acquire no new hard facts", () => {
  const legacy = runtimeCharacterSchema.parse(role);
  assert.equal(legacy.perspective, undefined);
  assert.deepEqual(buildRuntimeCharacterHardFactsList([legacy]), []);
  const perspective = buildCharacterPerspective({ ...role, moralLine: "  " }, undefined, undefined, []);
  assert.deepEqual(buildRuntimeCharacterHardFactsList([{ ...legacy, perspective }]), []);
});

test("a private motive and a mistaken belief survive parsing without granting knowledge or changing the red line", () => {
  const mind = runtimeCharacterMindStateSchema.parse({
    characterId: "a", currentInterpretation: "此人可疑", privateIntent: "试探", emotionalStance: "警惕",
    decisionTrigger: "看到真凭实据", sourceChapterOrder: 7, sourceContentHash: "h7",
  });
  const perspective = buildCharacterPerspective({ ...role, moralLine: "不伤及孩子", secret: "真实身世" },
    { characterId: "a", knownFacts: ["门锁已坏"], misbeliefs: ["师父尚在人间"] }, mind,
    ["reader", "b", null, "a"].map(id => ({
      fact: String(id), status: "suspected", holderType: id === "reader" ? "reader" : "character", holderRefId: id,
    })));
  const parsed = runtimeCharacterSchema.parse({ ...role, perspective });
  assert.deepEqual(parsed.perspective.mind, mind);
  assert.equal(parsed.perspective.foundation.secret, undefined);
  assert.deepEqual(parsed.perspective.knowledge.knownFacts, ["门锁已坏"]);
  assert.deepEqual(parsed.perspective.knowledge.misbeliefs, ["师父尚在人间"]);
  assert.deepEqual(parsed.perspective.knowledge.information.map(x => x.fact), ["a"]);
  assert.equal(buildRuntimeCharacterHardFactsList([parsed])[0].moralLine, "不伤及孩子");
  assert.throws(() => buildCharacterPerspective(role, undefined, { ...mind, characterId: "b" }, []), /owner/);
  const { buildPerspectiveText } = require("../dist/prompting/prompts/novel/context/characterPerspective");
  const line = buildPerspectiveText([parsed], "full");
  assert.match(line, /私下想要=试探.*改变选择的条件=看到真凭实据/);
  assert.doesNotMatch(line, /真实身世/);
  assert.equal(buildPerspectiveText([role], "full"), "");
});
