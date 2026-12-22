import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { sceneChoiceSchema } from "@ai-novel/shared/types/chapterRuntime";
import type { PromptAsset } from "../../core/promptTypes";
import { renderSelectedContextBlocks } from "../../core/renderContextBlocks";

export const sceneChoicePrompt: PromptAsset<Record<string, never>, typeof sceneChoiceSchema._output> = {
  id: "novel.chapter.scene_choice", version: "v1", taskType: "planner", mode: "structured", language: "zh",
  contextPolicy: { maxTokensBudget: 1100, requiredGroups: ["scene_actor"], preferredGroups: [] },
  outputSchema: sceneChoiceSchema,
  repairPolicy: { maxAttempts: 0 },
  render: (_, context) => [
    new SystemMessage([
      "只根据这一个人当前所知的材料，给出一个可观察的行动倾向。不要猜测作者安排、他人意图或未来结果。",
      "压力类型仅是假设处境，boundary 是底线受压，trust 是信任受考验，sacrifice 是要付出代价，disclosure 是信息不对称。不能当成已发生的事实。",
      "延续情绪，权衡个人得失。可以拒绝或犹豫。误判只能当成信念。缺少信息时先求证或保留选择。",
      "只输出 JSON。inclination 为 act、hesitate 或 refuse，action 是可表演的反应，benefit 和 cost 写得失，condition 写改变决定所需的最小条件。各用短句，不写内心独白，不改变底色。",
    ].join("\n")),
    new HumanMessage(renderSelectedContextBlocks(context)),
  ],
};
