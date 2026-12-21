import type { ChapterWriteContext } from "@ai-novel/shared/types/chapterRuntime";

type Actor = ChapterWriteContext["participants"][number];

// Optional details are dropped as whole statements. Cutting a sentence can invert a negation.
function fit(values: Array<[string, string | null | undefined]>, budget: number): string {
  const result: string[] = [];
  for (const [label, value] of values) {
    if (!value?.trim()) continue;
    const entry = label + value.trim();
    if (entry.length + 2 > budget) continue;
    result.push(entry);
    budget -= entry.length + 2;
  }
  return result.join("，");
}

export function buildPerspectiveText(actors: Actor[], mode: string): string {
  const scoped = actors.filter(actor => actor.perspective);
  if (!scoped.length) return "";
  const guidance = mode === "review"
    ? "核对关键行动的动机、情绪转折和消息来源。引用原句及相冲突的底线或知情范围。佯装、怀疑、误判、感情用事或没讲出心声本身都不构成失真。局部问题优先建议小修。"
    : mode === "repair"
      ? "只修有证据的动机断裂或越界知情。优先调整一句话、一个动作或已有线索，不添加心理解说，不用未来真相填补动机。"
      : "关键选择承接余情和自身利害，允许人物拒绝、试探或隐瞒。若指定手段违背底线，在不改变必达结果的范围内换手段或用已有筹码促成。用动作、取舍或对白体现，不逐项讲解心理，不强加独白。";
  const budget = Math.min(260, Math.floor(840 / scoped.length));
  return [
    "【人物选择与知情范围】叙述可按视角让读者先知道。角色只能据自己的信息行动，未知项不得当成已知，意图、误判和别人的秘密不得当成事实。没有记录不代表知情。",
    guidance,
    ...scoped.map(actor => {
      const { foundation, mind, emotion, pressure, knowledge } = actor.perspective!;
      const facts = knowledge.information.filter(item => item.holderType === "character" && item.holderRefId === actor.id)
        .slice(0, 5).map(item => `[${item.status}]${item.fact}`);
      const details = fit([
        ["情绪=", mind?.emotionalStance || emotion], ["私下想要=", mind?.privateIntent],
        ["改变选择的条件=", mind?.decisionTrigger], ["受压反应=", mind?.actionTendency],
        ["顾虑=", foundation.fear], ["深层需要=", foundation.innerNeed], ["创伤=", foundation.wound],
        ["主观判断=", mind?.currentInterpretation], ["计划=", mind?.activePlan],
        ["相信=", mind?.beliefs[0]], ["压力=", pressure], ["长期目标=", foundation.outerGoal],
        ["早期误信（可能已改变）=", foundation.misbelief],
      ], budget);
      return `- ${actor.name}：` + [
        ...facts,
        fit(knowledge.knownFacts.slice(0, 3).map(value => ["已知=", value]), 120),
        fit([...new Set([...knowledge.misbeliefs, ...mind?.misbeliefs ?? []])].slice(0, 3).map(value => ["误判=", value]), 100),
        details,
      ].filter(Boolean).join("；");
    }),
  ].join("\n");
}
