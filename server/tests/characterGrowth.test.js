const test = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./production/persistence/sqliteFixture.cjs");
const { chapterAcceptanceAssessmentPrompt: asset, characterReviewSources } =
  require("../dist/prompting/prompts/novel/chapterAcceptance.prompts");
const { growthDecisionSchema } = require("@ai-novel/shared/types/chapterRuntime");
const { readGrowth, decideGrowth } = require("../dist/services/novel/characters/growth");
const { publishGrowth, chapterFoundations, digest } = require("../dist/services/novel/characters/growth/records");
const { assessmentResult } = require("./production/application/assessmentFixture.cjs");
const quote = "陈默破例拆开了信封。", supportingQuote = "他在店规上添了一行，遇险先救人。";
const content = quote + "他一夜没能合眼。" + supportingQuote;
const before = "绝不拆信", after = "仅在救人时例外";
const change = { supportingQuote, after };
const actor = {id:"mo",name:"陈默",perspective:{foundation:{moralLine:before},
  knowledge:{information:[],knownFacts:[],misbeliefs:[]} }};
const input = { content, characterSources: characterReviewSources({characterPerspectiveEnabled:true,
  chapterWriteContext:{participants:[actor]}}) };
function assess(extra={}, overrides={}) {
  const characterChecks=[{ actor:1,basis:1,dimension:"foundation",verdict:"consistent",quote,
    reason:"主动重新立规",growth:{consequence:"事后失眠",change}, ...extra }];
  const output=asset.outputSchema.parse(assessmentResult({characterChecks, styleReview:null,
    growthEvidence:[{field:"secret"}]}).assessment);
  assert.equal(output.growthEvidence,undefined);
  return asset.postValidate(output,{...input,...overrides},{});
}

test("only grounded changes can create a suggestion and no change can issue an OOC repair",()=>{
  const report=assess();
  assert.equal(report.growthEvidence[0].before,before);
  assert.equal(report.growthEvidence[0].field,"moralLine");
  assert.deepEqual(report.repairDirectives,[]);
  assert.equal(assess({growth:{consequence:"失眠",change:null}}).growthEvidence[0].change,null);
  for(const item of [{verdict:"uncertain"},{verdict:"local_conflict"},{dimension:"motivation"},
    {growth:{consequence:"失眠",change:{...change,supportingQuote:quote}}},
    {growth:{consequence:"失眠",change:{...change,supportingQuote:"正文里没有这句话。"}}},
    {growth:{consequence:"失眠",change:{...change,after:before}}}]) assert.throws(()=>assess(item),/人物一致性/);
  assert.throws(()=>assess({}, {characterSources:undefined}),/缺少人物依据/);
  assert.equal(growthDecisionSchema.safeParse({id:"0".repeat(64),fingerprint:"1".repeat(64),action:"approve",after:"伪造"}).success,false);
});

const book="novel-1", chapter="chapter-1";
async function fixture(t, breach=false) {
  const {db}=await setup(t);
  await db.novel.update({where:{id:book},data:{directorVersion:"v2"}});
  await db.character.create({data:{id:"mo",name:"陈默",role:"主角",novelId:book,moralLine:before,secret:"秘密"}});
  await db.chapter.update({where:{id:chapter},data:{content,riskFlags:JSON.stringify({
    productionKernel:{runId:"u",contentHash:digest(content)}})}});
  await db.chapter.create({data:{id:"c2",novelId:book,order:2,title:"第二章",content:"已经写完。"}});
  const evidence = assess(breach ? {growth:{consequence:"内疚",change:null}}:{}).growthEvidence;
  await db.$transaction(tx=>publishGrowth(tx,{novelId:book,chapterId:chapter,runId:"u",order:1,content,evidence}));
  const list=()=>readGrowth(db,book,chapter);
  const [proposal]=await list();
  const decide=(action="approve")=>db.$transaction(tx=>decideGrowth(tx,book,chapter,
    {id:proposal.id,fingerprint:proposal.fingerprint,action}));
  const character=()=>db.character.findUniqueOrThrow({where:{id:"mo"}});
  return {db,proposal,character,list,decide};
}
test("only explicit approval changes one dossier field, from the first unwritten chapter onward",async t=>{
  const {db,proposal,character,list,decide}=await fixture(t);
  assert.equal(proposal.status,"pending");
  assert.equal(proposal.effectiveFrom,3);
  assert.equal((await character()).moralLine,before);
  await decide();
  const row=await character();
  assert.equal(row.moralLine,after);
  assert.equal(row.secret,"秘密");
  assert.equal((await list())[0].status,"approved");
  assert.equal((await chapterFoundations(db,book,1,[row]))[0].moralLine,before);
  assert.equal((await chapterFoundations(db,book,2,[row]))[0].moralLine,before);
  assert.equal((await chapterFoundations(db,book,3,[row]))[0].moralLine,after);
  await assert.rejects(decide());
  assert.equal(await db.characterTimeline.count(),1);
  assert.equal((await db.chapter.findUnique({where:{id:chapter}})).content,content);
});
test("a decision is scoped to its book, chapter and latest selected run",async t=>{
  const {db,proposal,decide,character}=await fixture(t);
  await assert.rejects(db.$transaction(tx=>decideGrowth(tx,book,"c2",{
    id:proposal.id,fingerprint:proposal.fingerprint,action:"approve",
  })));
  await db.novel.create({data:{id:"other",title:"另一本",directorVersion:"v2"}});
  await assert.rejects(readGrowth(db,"other",chapter));
  await db.chapter.update({where:{id:chapter},data:{riskFlags:JSON.stringify({
    productionKernel:{runId:"new-run",contentHash:digest(content)}})}});
  assert.deepEqual(await readGrowth(db,book,chapter),[]);
  await assert.rejects(decide());
  assert.equal((await character()).moralLine,before);
});
test("rejection and breach notes never authorize a dossier change",async t=>{
  const f=await fixture(t);
  await f.decide("reject");
  assert.equal((await f.list())[0].status,"rejected");
  await assert.rejects(f.decide());
  assert.equal((await f.character()).moralLine,before);
  const b=await fixture(t,true);
  assert.equal(b.proposal.status,"breach");
  await assert.rejects(b.decide());
  assert.equal((await b.character()).moralLine,before);
});
test("a running director blocks approval and preserves the pending suggestion",async t=>{
  const { db, decide, list, character }=await fixture(t);
  await db.directorNextRun.create({ data: { id:"active",novelId:book,driver:"auto",planVersion:"test",contractJson:"{}" } });
  await db.directorNextRunControl.create({ data: { runId:"active",novelId:book,status:"running" } });
  await assert.rejects(decide(),/暂停/);
  assert.equal((await list())[0].status,"pending");
  assert.equal((await character()).moralLine,before);
});
test("concurrent approval and rejection leave a single consistent decision",async t=>{
  const { db, decide, list, character }=await fixture(t);
  const outcomes=await Promise.allSettled([decide(),decide("reject")]);
  assert.equal(outcomes.filter(result=>result.status==="fulfilled").length,1);
  const [row]=await list();
  assert.ok(["approved","rejected"].includes(row.status));
  assert.equal((await character()).moralLine,row.status==="approved"?after:before);
  assert.equal(await db.characterTimeline.count(),row.status==="approved"?1:0);
});
test("failure at the last decision write rolls back both timeline and foundation",async t=>{
  const {db,proposal,character,list}=await fixture(t);
  await assert.rejects(db.$transaction(async tx=>{
    const wrapped=new Proxy(tx,{get(target,prop){
      if(prop==="directorNextArtifact") return {
        findMany: args=>target.directorNextArtifact.findMany(args),
        updateMany: async()=>{ throw new Error("decision write failed"); },
      };
      return target[prop];
    }});
    await decideGrowth(wrapped,book,chapter,{id:proposal.id,fingerprint:proposal.fingerprint,action:"approve"});
  }),/decision write failed/);
  assert.equal((await character()).moralLine,before);
  assert.equal(await db.characterTimeline.count(),0);
  assert.equal((await list())[0].status,"pending");
});

for(const kind of ["content","foundation","epoch","version","chapter","concurrent"]) test(kind+" invalidates stale approval",async t=>{
  const {db,decide,character}=await fixture(t);
  if(kind==="content") await db.chapter.update({where:{id:chapter},data:{content:"新稿"}});
  if(kind==="foundation") await db.character.update({where:{id:"mo"},data:{moralLine:"作者改过"}});
  if(kind==="epoch") await db.novel.update({where:{id:book},data:{directorEpoch:1}});
  if(kind==="version") await db.novel.update({where:{id:book},data:{directorVersion:"v1"}});
  if(kind==="chapter") await db.chapter.create({data:{id:"c3",novelId:book,title:"新章",order:3,content:"新章。"}});
  if(kind==="concurrent") await db.character.update({where:{id:"mo"},data:{updatedAt:new Date(1000),name:"陈师傅"}});
  await assert.rejects(decide());
  assert.equal((await character()).moralLine,kind==="foundation"?"作者改过":before);
  assert.equal(await db.characterTimeline.count(),0);
});
