const defaultRepository = require("../../desktop/package.json").homepage.replace(/^https:\/\/github\.com\//, "");

function resolveGithubRepository(env = process.env) {
  const slug = env.GITHUB_REPOSITORY?.trim() || (env.GITHUB_ACTIONS === "true" ? "" : defaultRepository);
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(slug)) {
    throw new Error("Expected GITHUB_REPOSITORY in owner/repo format.");
  }
  const [owner, repo] = slug.split("/");
  if (env.GITHUB_ACTIONS === "true") return { owner, repo };

  const localOwner = env.AI_NOVEL_GITHUB_OWNER?.trim() || owner;
  const localRepo = env.AI_NOVEL_GITHUB_REPO?.trim() || repo;
  if (!/^[a-zA-Z0-9-]+$/.test(localOwner) || !/^[a-zA-Z0-9_.-]+$/.test(localRepo)) {
    throw new Error("Invalid AI_NOVEL_GITHUB_OWNER or AI_NOVEL_GITHUB_REPO.");
  }
  return { owner: localOwner, repo: localRepo };
}

module.exports = { resolveGithubRepository };
