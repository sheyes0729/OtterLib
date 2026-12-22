import { z } from "zod";
import type { GenerationContextPackage, GrowthEvidence, GrowthField } from "@ai-novel/shared/types/chapterRuntime";
import type { ChapterAcceptanceAssessmentOutput, ChapterAcceptancePromptInput } from "../chapterAcceptance.prompts";

export const characterCheckSchema = z.object({
  actor: z.number().int().positive(),
  basis: z.number().int().positive(),
  dimension: z.enum(["foundation", "motivation", "emotion", "knowledge"]),
  verdict: z.enum(["consistent", "uncertain", "local_conflict", "review"]),
  quote: z.string().trim().min(1).max(180),
  reason: z.string().trim().min(1).max(180),
  correction: z.string().trim().max(160).nullable().optional(),
  growth: z.object({
    consequence: z.string().trim().min(1).max(180),
    change: z.object({
      after: z.string().trim().min(1).max(180),
      supportingQuote: z.string().trim().min(6).max(180),
    }).nullable(),
  }).nullable().optional(),
});

export function characterReviewSources(context: GenerationContextPackage) {
  if (!context.characterPerspectiveEnabled) return undefined;
  type Source = { field: GrowthField; before: string };
  const sources: Array<{ id: string; name: string; basis: string[]; fields: Partial<Record<number, Source>> }> = [];
  let budget = 1550;
  for (const actor of context.chapterWriteContext?.participants ?? []) {
    const view = actor.perspective;
    if (!view || sources.length >= 8) continue;
    const { foundation, knowledge } = view;
    const mind = view.mind?.characterId === actor.id ? view.mind : undefined;
    const basis: string[] = [];
    const fields: Partial<Record<number, Source>> = {};
    let remaining = Math.min(330, budget);
    function add(label: string, value?: string | null, field?: GrowthField) {
      if (!value?.trim()) return;
      const entry = label + "=" + value.trim();
      if (entry.length > remaining || basis.includes(entry)) return;
      basis.push(entry);
      if (field) fields[basis.length] = { field, before: value.trim() };
      remaining -= entry.length;
      budget -= entry.length;
    }
    add("底线", foundation.moralLine, "moralLine");
    add("余情", mind?.emotionalStance || view.emotion);
    add("私下诉求", mind?.privateIntent || actor.currentGoal || foundation.outerGoal);
    for (const item of knowledge.information) {
      if (item.holderType === "character" && item.holderRefId === actor.id) add(item.status, item.fact);
    }
    add("改变选择的条件", mind?.decisionTrigger);
    add("受压反应", mind?.actionTendency);
    add("压力", view.pressure);
    add("顾虑", foundation.fear, "fear");
    add("内在需要", foundation.innerNeed, "innerNeed");
    add("固有误信", foundation.misbelief, "misbelief");
    add("当前打算", mind?.activePlan);
    for (const fact of knowledge.knownFacts) add("已知", fact);
    for (const belief of knowledge.misbeliefs) add("误判", belief);
    if (basis.length) sources.push({ id: actor.id, name: actor.name, basis, fields });
  }
  return sources.length ? sources : undefined;
}

export function renderCharacterReview(input: ChapterAcceptancePromptInput) {
  if (!input.characterSources?.length) return [];
  return [
    "【正文人物一致性核对】逐人核对关键选择、情绪转折与知情来源。以下为章前材料，按人物序号和各自的依据序号引用。",
    ...input.characterSources.map(({id, name, basis}, index) =>
      (index + 1) + ". " + name + " (" + id + ") " + basis.map((text, i) => "[" + (i + 1) + "]" + text).join("；")),
    "必填 characterChecks 数组，选最重要的1-3项，确无相关行动才用[]。每项含 actor(人物序号)、basis(此人依据序号)、dimension(foundation底线/motivation动机/emotion情绪/knowledge知情)、verdict、quote(当前正文连续原句)、reason(一句话说明)、correction(冲突时的最小修正建议，其余null)。同一人同一维度只报一次。",
    "有代价的破戒、有筹码的转向、佯装、否认、推测、误判、读者先知或本章已获知均可 consistent。无记录、没写心理独白、偏离导演预案都不足以定错。证据不足用 uncertain，禁止为此修文。",
    "只有明确相悖且可保留事件结果的严重失真才用 local_conflict，quote 逐字复制本章唯一的6至180字短句，建议只换动作、对白或既有线索。需要新事实、改变底色或大改情节用 review 留给作者。禁止补心理解说。人物核对问题只在此报告，不重复列入 blockingIssues 或 repairDirectives，不因此暂停或重规划。",
    "复验逐项核对旧人物问题，同一人物同一维度给出候选新证据，只有 consistent 才能标 resolved。仍有冲突须保留原判定类别，并在 repairVerification 标 unresolved。",
    "仅对有充分铺垫且 verdict=consistent、dimension=foundation、依据为底线/顾虑/内在需要/固有误信的选择，可填 growth，其他省略。quote 至少6字。单次破戒只记 consequence（代价、愧疚或代偿），change 必须为 null。假设、否认、误会、被迫服从不能证明信念改变。",
    "仅在正文另有独立证据表明长期选择标准改变时，change 填 {after:建议的新表述,supportingQuote:另一处不重叠的连续原句至少6字}，reason 说明为何可持续。不得把建议当作已生效的设定。不要为了成长改写正文。",
  ];
}

const local = "character_ooc_local:";
const review = "character_ooc_review:";
export function isLocalOoc(code?: string | null) { return Boolean(code?.startsWith(local)); }
export function isReviewOoc(code?: string | null) { return Boolean(code?.startsWith(review)); }

function invalid(reason: string): never {
  throw new Error("人物一致性检查无效：" + reason);
}

/** Only the model determines whether an action contradicts a character. */
export function validateCharacterReview(output: ChapterAcceptanceAssessmentOutput, input: ChapterAcceptancePromptInput) {
  const sources = input.characterSources;
  if (output.blockingIssues.some(issue => isLocalOoc(issue.code) || isReviewOoc(issue.code))) {
    invalid("人物问题仅填写 characterChecks，不得直接指定保留编号。");
  }
  if (!sources?.length) {
    if (input.repairReviewBaseline?.blockingIssues.some(issue => isLocalOoc(issue.code) || isReviewOoc(issue.code))) {
      invalid("复验缺少原人物依据。");
    }
    if (output.characterChecks?.length) invalid("缺少人物依据。");
    return output;
  }
  if (!output.characterChecks) invalid("缺少 characterChecks。");
  const checked = new Map<string, string>();
  const growthEvidence: GrowthEvidence[] = [];
  const issues: typeof output.blockingIssues = [];
  const directives: typeof output.repairDirectives = [];
  for (const item of output.characterChecks) {
    const actor = sources[item.actor - 1];
    const basis = actor?.basis[item.basis - 1];
    if (!actor || !basis) invalid("请引用当前人物自己的依据序号。");
    const identity = actor.id + ":" + item.dimension;
    if (checked.has(identity)) invalid("同一人物同一维度重复。");
    checked.set(identity, item.verdict);
    if (!input.content.includes(item.quote)) invalid("请逐字引用本次正文原句。");
    if (item.growth) {
      const source = actor.fields?.[item.basis];
      const { consequence, change } = item.growth;
      const first = input.content.indexOf(item.quote);
      if (!source || item.dimension !== "foundation" || item.verdict !== "consistent" || item.quote.length < 6
        || first !== input.content.lastIndexOf(item.quote)) invalid("成长记录须引用本人底色及唯一的可信行动。");
      const { field, before } = source;
      if (change) {
        const second = input.content.indexOf(change.supportingQuote);
        if (change.after === before || second < 0 || second !== input.content.lastIndexOf(change.supportingQuote)
          || (second < first + item.quote.length && first < second + change.supportingQuote.length)) {
          invalid("长期改变须提供另一处独立的正文证据及不同的新表述。");
        }
      }
      growthEvidence.push({ characterId: actor.id, characterName: actor.name, field, before,
        quote: item.quote, reason: item.reason, consequence, change });
    }
    if (item.verdict === "consistent" || item.verdict === "uncertain") continue;
    if (!item.correction) invalid("缺少局部建议或作者复核要求。");
    const patch = item.verdict === "local_conflict";
    if (patch && (item.quote.length < 6 || input.content.indexOf(item.quote) !== input.content.lastIndexOf(item.quote))) {
      invalid("局部纠正须提供唯一的完整短句。");
    }
    const code = (patch ? local : review) + identity;
    const fixSuggestion = [actor.name, basis, item.reason, item.correction].join(" · ");
    issues.push({ category: "character", code, severity: patch ? "high" : "medium",
      evidence: item.quote, currentEvidence: item.quote, fixSuggestion });
    directives.push({ mode: patch ? "patch" : "manual", target: "character", instruction: fixSuggestion });
  }
  for (const issue of input.repairReviewBaseline?.blockingIssues ?? []) {
    const prefix = isLocalOoc(issue.code) ? local : isReviewOoc(issue.code) ? review : null;
    if (!prefix) continue;
    const verdict = checked.get(issue.code.slice(prefix.length));
    const check = output.repairVerification?.checks.find(c => c.kind === "issue" && (c.key === issue.code || c.key === "issue:" + issue.code));
    if (!check || (check.status === "resolved" ? verdict !== "consistent" :
      verdict !== (prefix === local ? "local_conflict" : "review"))) invalid("复验须对同一人物、同一维度给出一致结论。");
  }
  if (growthEvidence.length) output = { ...output, growthEvidence };
  if (!issues.length) return output;
  const onlyOoc = !output.blockingIssues.length && !output.missingObligations.length && !output.repairDirectives.length;
  const patchable = directives.some(d => d.mode === "patch");
  const adjusted: ChapterAcceptanceAssessmentOutput = {
    ...output,
    blockingIssues: [...issues, ...output.blockingIssues],
    repairDirectives: [...directives, ...output.repairDirectives],
  };
  if (onlyOoc && output.repairability === "none") {
    adjusted.status = patchable ? "repairable" : "continue_with_risk";
    adjusted.continuePolicy = patchable ? "repair_once" : "continue";
  }
  return adjusted;
}
