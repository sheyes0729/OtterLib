const { resolveGithubRepository } = require("../../../scripts/desktop-release/repository.cjs");

function desktopUpdateFeed(env = process.env) {
  const channel = env.AI_NOVEL_RELEASE_CHANNEL?.trim().toLowerCase() || "beta";
  return {
    provider: "github",
    ...resolveGithubRepository(env),
    releaseType: channel === "beta" ? "prerelease" : "release",
  };
}

function stagedUpdateConfig(env = process.env) {
  const feed = desktopUpdateFeed(env);
  // GitHubProvider uses latest*.yml by default, and infers prerelease channels from tags.
  return [
    "provider: github",
    `owner: ${JSON.stringify(feed.owner)}`,
    `repo: ${JSON.stringify(feed.repo)}`,
    `releaseType: ${feed.releaseType}`,
    "updaterCacheDirName: otterlib-updater",
    "",
  ].join("\n");
}

module.exports = { desktopUpdateFeed, stagedUpdateConfig };
