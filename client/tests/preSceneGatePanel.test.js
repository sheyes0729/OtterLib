import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("chapter reader can load a pre-scene gate and switch between chapters with and without records", async t => {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/", [
    "export { PreSceneGatePanel } from './pages/directorNext/workspace/PreSceneGatePanel';",
    "export { apiClient } from './api/client';",
    "export { queryKeys } from './api/queryKeys';",
  ]);
  const { act, createElement: h } = require("react");
  const { createRoot } = require("react-dom/client");
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } } });
  const root = createRoot(document.getElementById("root"));
  const pending = Promise.withResolvers();
  components.apiClient.defaults.adapter = async config => ({
    config, status: 200, statusText: "OK", headers: {},
    data: { success: true, data: config.url.endsWith("/ch1/pre-scene-gate") ? await pending.promise : null },
  });
  const render = chapterId => act(async () => {
    root.render(h(QueryClientProvider, { client: cache },
      h(components.PreSceneGatePanel, { novelId: "book", chapterId, characters: [] })));
  });
  const key = chapterId => components.queryKeys.novels.chapterPreSceneGate("book", chapterId);
  try {
    await render("ch1");
    assert.equal(document.querySelector("section"), null);
    await act(async () => {
      pending.resolve({ gate: { status: "aligned", conflicts: [], adjudication: { status: "accepted" } } });
      await cache.fetchQuery({ queryKey: key("ch1") });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    assert.match(document.body.textContent, /维持原安排/);
    await render("ch2");
    assert.equal(cache.getQueryData(key("ch2")).data, null);
    assert.equal(document.querySelector("section"), null);
    await render("ch1");
    assert.match(document.body.textContent, /章前人物博弈/);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
  }
});
