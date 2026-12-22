import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset, PromptContextBlock } from "../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../core/renderContextBlocks";
import { preSceneAdjudicationSchema, type PreSceneAdjudication } from "@ai-novel/shared/types/chapterRuntime";

export interface PreSceneAdjudicationPromptInput {
  chapterOrder: number;
  chapterTitle: string;
}

export const preSceneAdjudicationPrompt: PromptAsset<PreSceneAdjudicationPromptInput, PreSceneAdjudication> = {
  id: "novel.chapter.pre_scene_adjudication",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 1800,
    requiredGroups: ["pre_scene_adjudication_mission", "pre_scene_adjudication_gate"],
    preferredGroups: ["pre_scene_adjudication_foundation"],
  },
  outputSchema: preSceneAdjudicationSchema,
  repairPolicy: { maxAttempts: 1 },
  render: (input, context) => [
    new SystemMessage([
      "你是章节导演裁决器。你只处理人物底色与章节安排之间的局部冲突。",
      "若有关键场景独立选择，结合对应场景的实际阻力裁决。拒绝与犹豫必须得到尊重，必要时改变实现方式或使用现有筹码。不得把未来结果或他人秘密提前交给角色。无法调和就标记需要作者介入，禁止改底色。",
      "只输出合法 JSON，不输出 Markdown、解释或隐藏思维链。",
      "人物底色、道德红线和信息盲区优先。允许改变事件实现方式、补充合理筹码或延后兑现，但不能自动改变人物底色。",
      "如果存在可以安全调和的方案，status=adjusted 并给出逐角色 adjustments。只有无法调和时才 status=conflict，并把 authorReviewRequired 设为 true。",
      "不要把一次破戒写成永久成长。保留行为代价、心理补偿或后续影响即可。",
      `当前章节：第 ${input.chapterOrder} 章《${input.chapterTitle}》。`,
    ].join("\n")),
    new HumanMessage([
      "请审查以下章前人物博弈与章节任务，输出导演裁决。",
      renderSelectedContextBlocks(context),
    ].join("\n\n")),
  ],
};

export function buildPreSceneAdjudicationContextBlocks(input: {
  mission: string;
  gate: string;
  foundation?: string;
}): PromptContextBlock[] {
  return [
    { id: "pre_scene_adjudication_mission", group: "pre_scene_adjudication_mission", priority: 100, required: true, estimatedTokens: 500, content: input.mission },
    { id: "pre_scene_adjudication_gate", group: "pre_scene_adjudication_gate", priority: 99, required: true, estimatedTokens: 900, content: input.gate },
    ...(input.foundation ? [{ id: "pre_scene_adjudication_foundation", group: "pre_scene_adjudication_foundation", priority: 88, required: false, estimatedTokens: 450, content: input.foundation }] : []),
  ];
}
