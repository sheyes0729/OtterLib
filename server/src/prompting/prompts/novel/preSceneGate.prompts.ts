import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { PromptAsset, PromptContextBlock } from "../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../core/renderContextBlocks";
import { preSceneGateResponseSchema, type PreSceneGateResponse } from "./preSceneGate.promptSchemas";

export interface PreSceneGatePromptInput {
  chapterOrder: number;
  chapterTitle: string;
}

export const preSceneGatePrompt: PromptAsset<PreSceneGatePromptInput, PreSceneGateResponse> = {
  id: "novel.chapter.pre_scene_gate",
  version: "v2",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  contextPolicy: {
    maxTokensBudget: 2400,
    requiredGroups: ["pre_scene_mission", "pre_scene_participants"],
    preferredGroups: ["pre_scene_hard_facts", "pre_scene_information", "pre_scene_history"],
  },
  outputSchema: preSceneGateResponseSchema,
  repairPolicy: { maxAttempts: 1 },
  render: (input, context) => [
    new SystemMessage([
      "你是章节写作前的人物博弈闸门。你只负责整理参与角色在本章开始前的局部判断，不改写正文，也不重规划整章。",
      "只输出合法 JSON，不输出 Markdown、解释或隐藏思维链。",
      "人物底色、道德底线和明确禁写项优先于章节细纲。若细纲要求与人物底色硬冲突，标记 conflict，并给出改变事件实现方式或补充合理筹码的建议。",
      "角色只能使用自己的 knownFacts。blindSpots 是角色不知道或不能确认的内容，不能把作者或导演掌握的秘密当成角色依据。",
      "options 必须至少包含一个符合人物底色的安全选项。benefit 和 cost 写成短句。foundationFit=violates 只能用于明确触碰底线的方案。",
      "不要把 preferredAction 写成强制剧情命令。它是本章写作时应优先尊重的角色倾向。",
      "常规破戒只记录拒绝理由和代价，不得自动修改人物底色或宣称人物已经成长。",
      "仅当场景卡明确包含关系转向、触碰底线、重大取舍或知情边界冲突，且独立判断会改变行动方式时，提名最重要的一处 nomination。按场景编号 sceneIndex 和 decisions 中的真实 characterId 选择当事人。pressure 用 boundary（底线）、trust（信任）、sacrifice（牺牲）或 disclosure（知情）。普通阻力、假设、未发生或无卡时填 null。",
      `当前章节：第 ${input.chapterOrder} 章《${input.chapterTitle}》。`,
    ].join("\n")),
    new HumanMessage([
      "请根据以下章前上下文输出人物博弈结果。",
      renderSelectedContextBlocks(context),
    ].join("\n\n")),
  ],
  postValidate: (output) => {
    const ids = new Set<string>();
    for (const decision of output.decisions) {
      if (ids.has(decision.characterId)) {
        throw new Error(`Pre-Scene Gate 角色重复：${decision.characterId}`);
      }
      ids.add(decision.characterId);
    }
    return output;
  },
};

export function buildPreSceneGateContextBlocks(input: {
  mission: string;
  participants: string;
  hardFacts?: string;
  information?: string;
  history?: string;
}): PromptContextBlock[] {
  return [
    { id: "pre_scene_mission", group: "pre_scene_mission", priority: 100, required: true, estimatedTokens: 420, content: input.mission },
    { id: "pre_scene_participants", group: "pre_scene_participants", priority: 99, required: true, estimatedTokens: 900, content: input.participants },
    ...(input.hardFacts ? [{ id: "pre_scene_hard_facts", group: "pre_scene_hard_facts", priority: 98, required: false, estimatedTokens: 650, content: input.hardFacts }] : []),
    ...(input.information ? [{ id: "pre_scene_information", group: "pre_scene_information", priority: 88, required: false, estimatedTokens: 350, content: input.information }] : []),
    ...(input.history ? [{ id: "pre_scene_history", group: "pre_scene_history", priority: 78, required: false, estimatedTokens: 420, content: input.history }] : []),
  ];
}
