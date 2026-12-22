const test = require("node:test");
const assert = require("node:assert/strict");
const runner = require("../dist/prompting/core/promptRunner");
const { ensurePreSceneGate } = require("../dist/services/novel/runtime/preSceneGate");
const { preSceneGateSchema } = require("@ai-novel/shared/types/chapterRuntime");
const actor = { id:"mo", name:"陈默", role:"主角", perspective:{
  foundation:{ moralLine:"不窥探隐私" }, emotion:"疲惫",
  knowledge:{ knownFacts:["店门关着","秘密甲"], misbeliefs:[], information:[
    { holderType:"character", holderRefId:"mo", status:"unknown", fact:"秘密甲" },
    { holderType:"character", holderRefId:"other", status:"known", fact:"秘密乙" },
  ] },
}};
const context = () => ({ characterPerspectiveEnabled:true, chapter:{id:"c1",title:"秘密丙",order:1},
  chapterWriteContext:{ chapterMission:{title:"雨夜",objective:"秘密丁",expectation:"悬念",mustAdvance:[],mustPreserve:[]},
    participants:[actor], characterHardFacts:[],
    scenePlan:{scenes:[{key:"door",title:"敲门",purpose:"来客求助",turn:"秘密戊",exitState:"秘密己"}]} } });
const target = { characterId:"mo", sceneIndex:1, pressure:"boundary" };
function mock(t, nomination, failure) {
  const calls = [];
  t.mock.method(runner,"runStructuredPrompt",async request => {
    const {asset, contextBlocks:blocks} = request;
    const text = runner.preparePromptExecution(request).messages.map(m => m.content).join("\n");
    calls.push({ id:asset.id, text });
    if (asset.id === failure) throw new Error("simulated failure");
    const payload = asset.id.endsWith("pre_scene_gate") ? {
      version:"v1",status:"aligned",summary:"秘密庚",nomination,
      decisions:[{characterId:"mo",characterName:"陈默",immediateWant:"打烊",pressure:"敲门",
        options:[{label:"应答",benefit:"确认",cost:"耽误时间",foundationFit:"aligned"}],
        preferredAction:"应答",confidence:0.8}],
    } : asset.id.endsWith("scene_choice") ? {inclination:"refuse",action:"隔门问话",benefit:"安全",cost:"延误",condition:"听到呼救"}
      : {status:"adjusted",summary:"保留防备", adjustments:[],conflicts:[]};
    return { output:asset.outputSchema.parse(payload), context:{blocks,selectedBlockIds:blocks.map(b=>b.id)},
      meta:{latencyMs:1,tokenUsage:{promptTokens:20,completionTokens:10,totalTokens:30}} };
  });
  return calls;
}

test("one isolated view before global adjudication, cached in both chapter views",async t=>{
  const calls=mock(t,target), ctx=context();
  const gate=await ensurePreSceneGate(ctx,{novelId:"n"});
  assert.equal(await ensurePreSceneGate(ctx,{novelId:"n"}),gate);
  assert.equal(ctx.chapterWriteContext.preSceneGate,gate);
  assert.equal(calls.length,3);
  assert.match(calls[0].text,/敲门/);
  assert.match(calls[1].text,/店门关着/);
  assert.doesNotMatch(calls[1].text,/秘密|敲门|来客/);
  assert.match(calls[2].text,/隔门问话/);
  assert.match(calls[2].text,/秘密己/);
  assert.equal(preSceneGateSchema.parse(gate).focus.sceneKey,"door");
  assert.equal(gate.adjudication.status,"adjusted");
  assert.equal(ctx.preSceneGateObservability.totalTokens,90);
  assert.equal(ctx.preSceneGateObservability.focusStatus,"completed");
});
for(const [label, nomination, status, count, failure] of [
  ["ordinary chapter",null,undefined,1],["unbound scene",{...target,sceneIndex:9},"invalid_target",1],
  ["unknown actor",{...target,characterId:"x"},"invalid_target",1],
  ["insufficient budget",target,"budget_limited",1],
  ["isolated call failure",target,"unavailable",2,"novel.chapter.scene_choice"],
  ["director failure",target,"unavailable",3,"novel.chapter.pre_scene_adjudication"],
]) test(label+" keeps chapter decisions",async t=>{
  const calls=mock(t,nomination,failure),ctx=context();
  const gate=await ensurePreSceneGate(ctx,{novelId:"n",canDeepen:async()=>status!=="budget_limited"});
  assert.equal(calls.length,count);
  assert.equal(gate.focus,undefined);
  assert.equal(gate.decisions.length,1);
  assert.equal(ctx.preSceneGateObservability.focusStatus,status);
  assert.equal(ctx.preSceneGateObservability.callCount,count);
});
