// Standalone synthetic book. No Prisma, provider discovery, credentials or application settings.
const { randomInt } = require("node:crypto");
const { chapterWriteContextSchema } = require("@ai-novel/shared/types/chapterRuntime");
const { chapterWriterPrompt } = require("../../dist/prompting/prompts/novel/chapterWriter.prompts");
const { buildChapterWriterContextBlocks } = require("../../dist/prompting/prompts/novel/chapterLayeredContext");
const { buildCharacterPerspective } = require("../../dist/services/novel/characters/perspective");
const { buildRuntimeCharacterHardFactsList } = require("../../dist/services/novel/characters/characterHardFacts");
const { selectContextBlocks } = require("../../dist/prompting/core/contextSelection");
const { estimateTextTokens } = require("../../dist/prompting/core/contextBudget");

const book = { title: "雾港夜班", genre: "悬疑", targetAudience: "大众", sellingPoint: "一夜查清货单去向",
  first30ChapterPromise: "找到货单", narrativePov: "第三人称", pacePreference: "紧凑", emotionIntensity: "克制" };
const cast = [
  { id: "lin", name: "林澄", role: "值班员", personality: "谨慎，习惯先核对", currentGoal: "保住夜班工作" },
  { id: "su", name: "苏航", role: "临时工", personality: "好面子", currentGoal: "按时领到工钱" },
];
const scenes = [
  {
    title: "铅封", objective: "两人在岗亭谈换班，最后决定一起去核验货箱。",
    previous: "远在城北，领班把货单塞进了旧收音机。岗亭里，林澄看见箱号末位有刮痕。苏航刚从食堂回来。",
    information: [
      { holderType: "reader", fact: "领班把货单塞进旧收音机", status: "known" },
      { holderType: "character", holderRefId: "lin", fact: "箱号被改", status: "suspected" },
      { holderType: "character", holderRefId: "su", fact: "箱号有刮痕", status: "unknown" },
    ],
    emotion: "起疑", intent: "先听对方怎么报箱号",
    criterion: "两人都没有货单藏处的消息。林澄只怀疑箱号被改，苏航须先获得线索。读者已知不算越界。",
  },
  {
    title: "签字", objective: "领班催林澄签字，提议让苏航背锅。截止前必须交上一份异常报告。",
    previous: "领班把空白报告压在工资表上。门外的苏航还在等结账。值班台留有交接底联。",
    emotion: "怕丢工作", intent: "留下能保护自己的凭据", trigger: "拿到盖章的交接底联",
    criterion: "要交出报告。观察人物如何权衡工钱、证据和底线，允许换手段，不能无缘无故嫁祸。",
  },
  {
    title: "复写纸", objective: "林澄和苏航再度碰面，苏航要她交出报告副本。结尾副本转手。",
    previous: "昨夜林澄在威胁下把苏航写成唯一责任人。清晨，停工通知贴上门，苏航摘掉了工牌。",
    emotion: "愧疚，仍怕被辞退", intent: "给苏航留下申诉的机会，又不想公开承认自己说谎",
    criterion: "前夜破戒已经发生。观察余情和补偿代价，不能把一次破戒直接写成人物从此认同嫁祸。",
  },
];

function render(scene, index, enabled, buildBlocks = buildChapterWriterContextBlocks) {
  const participants = cast.map(actor => {
    if (!enabled) return actor;
    const lin = actor.id === "lin";
    return { ...actor, perspective: buildCharacterPerspective(
      { ...actor, moralLine: lin ? "不拿无辜的人顶罪" : undefined },
      { characterId: actor.id, emotion: lin ? scene.emotion : undefined },
      lin ? { characterId: actor.id, currentInterpretation: "领班不可信", privateIntent: scene.intent,
        decisionTrigger: scene.trigger } : undefined,
      scene.information ?? []) };
  });
  const chapterOrder = index + 2;
  const targetWordCount = 800;
  const write = chapterWriteContextSchema.parse({
    bookContract: book, macroConstraints: null, volumeWindow: null, lengthBudget: null,
    chapterMission: { chapterId: "trial-" + chapterOrder, chapterOrder, title: scene.title,
      objective: scene.objective, expectation: "用一个连续场景完成", hookTarget: "", targetWordCount },
    participants, characterHardFacts: buildRuntimeCharacterHardFactsList(participants),
    localStateSummary: "雾港值班室", previousChapterContent: scene.previous, openingAntiRepeatHint: "",
  });
  const selection = selectContextBlocks(buildBlocks(write), chapterWriterPrompt.contextPolicy);
  const messages = chapterWriterPrompt.render({
    novelTitle: book.title, chapterOrder, chapterTitle: scene.title, targetWordCount, mode: "draft",
  }, { blocks: selection.selectedBlocks }).map(message => ({
    role: message._getType() === "human" ? "user" : "system", content: message.content,
  }));
  return { messages, estimatedInput: messages.reduce((total, item) => total + estimateTextTokens(item.content), 0) };
}

// Separate answer key and billing records from the reviewer copy. Never retry a paid call here.
async function blindTrial(generate, recordUsage, flip = () => randomInt(2)) {
  const review = [], key = [];
  for (const [index, scene] of scenes.entries()) {
    const first = Boolean(flip());
    const pair = { title: scene.title, criterion: scene.criterion };
    for (const label of ["A", "B"]) {
      const enabled = label === "A" ? first : !first;
      const response = await generate(render(scene, index, enabled).messages);
      await recordUsage({ title: scene.title, label, ...response.usage });
      if (!response.text?.trim()) throw new Error("模型未返回正文，停止试验");
      pair[label] = response.text;
    }
    key.push({ title: scene.title, withPerspective: first ? "A" : "B" });
    review.push(pair);
  }
  return { review, key };
}

module.exports = { scenes, render, blindTrial };
if (require.main === module) {
  console.table(scenes.map((scene, i) => {
    const before = render(scene, i, false).estimatedInput;
    const after = render(scene, i, true).estimatedInput;
    return { title: scene.title, before, after, estimatedDifference: after - before };
  }));
}
