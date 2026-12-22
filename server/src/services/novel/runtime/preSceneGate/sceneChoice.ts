import type { ChapterWriteContext, PreSceneGate } from "@ai-novel/shared/types/chapterRuntime";
import type { PreSceneGateResponse } from "../../../../prompting/prompts/novel/preSceneGate.promptSchemas";
import { createContextBlock } from "../../../../prompting/core/contextBudget";

export function sceneCandidates(write: ChapterWriteContext) {
  return (write.scenePlan?.scenes ?? []).map((scene, i) =>
    [i + 1, scene.title, scene.purpose, scene.resistance, scene.turn].filter(Boolean).join(" · ").slice(0, 180)
  ).join("\n");
}

// No free text from the global planner. Blind spots themselves can reveal the answer.
export function isolateSceneChoice(write: ChapterWriteContext, gate: PreSceneGate,
  target: NonNullable<PreSceneGateResponse["nomination"]>) {
  const scene = write.scenePlan?.scenes[target.sceneIndex - 1];
  const actor = write.participants.find(item => item.id === target.characterId);
  const view = actor?.perspective;
  if (!scene || !actor || !view || !gate.decisions.some(item => item.characterId === actor.id)) return null;
  const mind = view.mind?.characterId === actor.id ? view.mind : undefined;
  const { foundation, knowledge } = view;
  const own = knowledge.information.filter(i => i.holderType === "character" && i.holderRefId === actor.id);
  const hidden = new Set(own.filter(i => i.status !== "known").map(i => i.fact.trim()));
  const known = [...knowledge.knownFacts, ...own.filter(i => i.status === "known").map(i => i.fact)]
    .filter(fact => !hidden.has(fact.trim()));
  const brief = (s?: string | null) => s && s.length <= 160 ? s : undefined;
  const content = JSON.stringify({
    name: actor.name, pressureType: target.pressure, moralLine: foundation.moralLine,
    need: brief(foundation.innerNeed), fear: brief(foundation.fear), intent: brief(mind?.privateIntent || actor.currentGoal),
    emotion: brief(mind?.emotionalStance || view.emotion), response: brief(mind?.actionTendency),
    trigger: brief(mind?.decisionTrigger), pressure: brief(view.pressure),
    knownFacts: [...new Set(known)].filter(brief).slice(0, 4), misbeliefs: knowledge.misbeliefs.filter(brief).slice(0, 2),
  });
  if (content.length > 1800) return null;
  return {
    identity: { characterId: actor.id, characterName: actor.name, sceneIndex: target.sceneIndex, sceneKey: scene.key, title: scene.title },
    block: createContextBlock({ id: "scene_actor", group: "scene_actor", priority: 100, required: true, content }),
  };
}
