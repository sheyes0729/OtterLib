const { createHash } = require("node:crypto");
const { assessmentResult } = require("../application/assessmentFixture.cjs");
const hash = value => createHash("sha256").update(value).digest("hex");
const quote = "主角趁机偷看了守卫的家信。";
const replacement = "主角把守卫的家信翻扣在桌上。";
const code = "character_ooc_local:hero:foundation";
const body = "主角在城门把唯一的铜钥匙交给守卫。" + quote + "\n" +
  Array.from({ length: 64 }, (_, i) => "第" + (i + 1) + "队商旅穿过阴冷的城门，守卫检查了车上的行李，朝对面挥了挥手。").join("\n");
const candidate = body.replace(quote, replacement);
const newRule = "他改了自己的规矩，只有救命才准拆信。";
const growthBody = body.replace(quote, "孩子就快断气，药方夹在信中。" + quote + "他当面致歉。" + newRule);
function respond(configuration, text, output) {
  const growth = process.env.KERNEL_TEST_CASE === "character-growth";
  if (growth && configuration.taskType === "planner" && text.includes("压力类型仅是假设处境")) {
    return { inclination:"refuse", action:"先向守卫核实", benefit:"不窥探隐私", cost:"可能耽误救人", condition:"确定有人遇险" };
  }
  if (growth && configuration.taskType === "planner" && text.includes("章节导演裁决器")) {
    return { status:"adjusted", summary:"先核实再救人", adjustments:[{
      characterId:"hero", characterName:"主角", originalExpectation:"立即拆信",
      adjustedApproach:"先向守卫核实药方", rationale:"确保确有救命需要", preservesFoundation:true,
    }] };
  }
  if (growth && configuration.taskType === "writer") return growthBody;
  if (configuration.taskType === "writer") return body;
  if (configuration.taskType === "planner") return {
    ...(growth ? {nomination:{sceneIndex:2,characterId:"hero",pressure:"boundary"}} : {}),
    version: "v1", status: "aligned", summary: "归还钥匙", decisions: [
      { characterId: "hero", characterName: "主角", immediateWant: "进城", pressure: "守卫盘问",
        options: [{ label: "归还", benefit: "通行", cost: "失去钥匙", foundationFit: "aligned" }],
        preferredAction: "归还", confidence: 0.9 }],
  };
  if (configuration.taskType === "repair") return {
    summary: "调整动作", patches: [{ id: "one", issueIds: [code], reason: "保护隐私", targetExcerpt: quote, replacement }],
  };
  if (configuration.taskType !== "review" || !text.includes("【正文人物一致性核对】")) return output;
  const verify = text.includes("【局部修文复验清单】");
  if (growth) return assessmentResult({ styleReview: output.styleReview, characterChecks: [{
    actor: 1, basis: 1, dimension: "foundation", quote, verdict: "consistent", reason: "为救人破例后主动修改规矩",
    growth: { consequence: "当面致歉", change: { after: "只有救人时才可拆信", supportingQuote: newRule } },
  }] }).assessment;
  const manual = process.env.KERNEL_TEST_CASE === "character-manual";
  return assessmentResult({
    styleReview: output.styleReview,
    characterChecks: [{ actor: 1, basis: 1, dimension: "foundation", quote: verify ? replacement : quote,
      verdict: verify ? "consistent" : manual ? "review" : "local_conflict", reason: "核对是否窥探家信",
      correction: verify ? null : manual ? "请作者确认破戒的代价" : "改为翻扣家信" }],
    ...(verify ? { repairVerification: { contentHash: hash(process.env.KERNEL_TEST_CASE === "character-stale" ? body : candidate), checks: [
      { kind: "issue", key: code, status: "resolved", currentEvidence: replacement, reason: "没有偷看" }],
      factPreservation: { sourceContentHash: hash(body), status: "authorized_correction",
        correctionIssueIds: [code], currentEvidence: replacement, reason: "事件与交接结果保留" } } } : {}),
  }).assessment;
}
module.exports = { respond, body, candidate };
