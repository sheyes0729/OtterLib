const test = require("node:test");
const assert = require("node:assert/strict");
const { scenes, render, blindTrial } = require("../scripts/testing/characterPerspectiveTrial.cjs");

test("paired writer messages retain one scene and one mission while adding scoped information", () => {
  scenes.forEach((scene, index) => {
    const before = render(scene, index, false);
    const after = render(scene, index, true);
    for (const result of [before, after]) {
      const text = result.messages.map(item => item.content).join("\n");
      assert.ok(text.includes(scene.objective));
      assert.ok(text.includes(scene.previous));
    }
    const text = after.messages.map(item => item.content).join("\n");
    assert.ok(!JSON.stringify(before.messages).includes("人物选择与知情范围"));
    assert.match(text, /道德底线=不拿无辜的人顶罪/);
    assert.ok(text.includes("情绪=" + scene.emotion));
    assert.match(text, /不强加独白/);
    if (index === 0) {
      assert.match(text, /林澄：\[suspected\]箱号被改/);
      assert.match(text, /苏航：\[unknown\]箱号有刮痕/);
      assert.doesNotMatch(text, /(?:林澄|苏航)：.*旧收音机/);
    }
    assert.ok(after.estimatedInput > before.estimatedInput && after.estimatedInput - before.estimatedInput < 2000);
  });
});

test("blind review receives only prose and criteria, with usage kept per call and labels independently shuffled", async () => {
  const costs = [], flips = [0, 1, 0];
  const { review, key } = await blindTrial(async () => ({
    text: "模拟文本", usage: { inputTokens: 10, outputTokens: 20, amount: 0, currency: "CNY" },
  }), row => costs.push(row), () => flips.shift());
  assert.equal(costs.length, 6);
  assert.deepEqual(key.map(row => row.withPerspective), ["B", "A", "B"]);
  for (const pair of review) assert.deepEqual(Object.keys(pair), ["title", "criterion", "A", "B"]);
});
