const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { GitHubProvider } = require("electron-updater/out/providers/GitHubProvider");
const yaml = createRequire(require.resolve("electron-builder/package.json"))("js-yaml");
const { desktopUpdateFeed, stagedUpdateConfig } = require("../scripts/packaging/update-feed.cjs");

test("local packaging targets this repository and accepts a local override", () => {
  const feed = desktopUpdateFeed({});
  assert.equal(`${feed.owner}/${feed.repo}`, "sheyes0729/OtterLib");
  assert.equal(feed.releaseType, "prerelease");
  const local = { AI_NOVEL_GITHUB_OWNER: "writer", AI_NOVEL_GITHUB_REPO: "books" };
  assert.equal(yaml.load(stagedUpdateConfig(local)).owner, "writer");
  assert.equal(desktopUpdateFeed(local).repo, "books");
  assert.throws(() => desktopUpdateFeed({ GITHUB_ACTIONS: "true" }), /GITHUB_REPOSITORY/);
});

test("stable GitHub provider requests the current Actions repository and published metadata names", async (t) => {
  const env = {
    GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "another-owner/Another-Repo",
    AI_NOVEL_RELEASE_CHANNEL: "release", AI_NOVEL_GITHUB_OWNER: "stale-owner", AI_NOVEL_GITHUB_REPO: "old-repo",
  };
  const feed = yaml.load(stagedUpdateConfig(env));
  assert.equal(feed.updaterCacheDirName, "otterlib-updater");
  assert.deepEqual(desktopUpdateFeed(env), { provider: "github", owner: "another-owner", repo: "Another-Repo", releaseType: "release" });
  const base = "/another-owner/Another-Repo/releases";
  const previousArch = process.env.TEST_UPDATER_ARCH;
  process.env.TEST_UPDATER_ARCH = "x64";
  t.after(() => {
    if (previousArch == null) delete process.env.TEST_UPDATER_ARCH;
    else process.env.TEST_UPDATER_ARCH = previousArch;
  });
  for (const [platform, file] of [["win32", "latest.yml"], ["linux", "latest-linux.yml"]]) {
    const artifact = `OtterLib-1.2.3-${platform === "win32" ? "setup-x64.exe" : "linux-x86_64.AppImage"}`;
    const paths = [];
    const executor = { async request(options) {
      assert.equal(options.hostname, "github.com");
      paths.push(options.path);
      if (options.path.endsWith(".atom")) return `<feed><entry><title>v1.2.3</title><link href="https://github.com${base}/tag/v1.2.3"/><content>Notes</content></entry></feed>`;
      if (options.path.endsWith("/latest")) return JSON.stringify({ tag_name: "v1.2.3" });
      return `version: 1.2.3\npath: ${artifact}\nsha512: example\n`;
    } };
    const provider = new GitHubProvider(feed, { allowPrerelease: false }, { platform, executor });
    const info = await provider.getLatestVersion();
    assert.equal(info.version, "1.2.3");
    assert.equal(provider.resolveFiles(info)[0].url.href, `https://github.com${base}/download/v1.2.3/${artifact}`);
    assert.deepEqual(paths, [`${base}.atom`, `${base}/latest`, `${base}/download/v1.2.3/${file}`]);
  }
});
