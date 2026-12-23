const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { resolveDesktopAppDataDir } = require("../dist/runtime/paths");
const {
  readDesktopLanAccessPreference,
  writeDesktopLanAccessPreference,
} = require("../dist/runtime/preferences/lanAccess");

test("OtterLib keeps installed and portable preferences separate from the upstream profile across upgrades", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "otterlib-profiles-"));
  const env = process.env;
  process.env = { ...env };
  t.after(() => {
    process.env = env;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const upstream = path.join(root, "AI-Novel-Writing-Assistant-v2");
  process.env.LOCALAPPDATA = root;
  process.env.AI_NOVEL_APP_DATA_DIR = upstream;
  delete process.env.OTTERLIB_APP_DATA_DIR;
  delete process.env.PORTABLE_EXECUTABLE_DIR;
  fs.mkdirSync(path.join(upstream, "preferences"), { recursive: true });
  const oldFile = path.join(upstream, "preferences", "lan-access.json");
  const oldPreference = JSON.stringify({ version: 1, enabled: true });
  fs.writeFileSync(oldFile, oldPreference);
  assert.equal(resolveDesktopAppDataDir(), path.join(root, "OtterLib"));
  assert.equal(readDesktopLanAccessPreference().enabled, false);
  writeDesktopLanAccessPreference({ enabled: false });
  assert.equal(fs.readFileSync(oldFile, "utf8"), oldPreference);
  process.env.PORTABLE_EXECUTABLE_DIR = root;
  process.env.PORTABLE_EXECUTABLE_APP_FILENAME = "OtterLib-0.10.0-portable-x64";
  writeDesktopLanAccessPreference({ enabled: true });
  process.env.PORTABLE_EXECUTABLE_APP_FILENAME = "OtterLib-0.10.1-portable-x64";
  assert.equal(resolveDesktopAppDataDir(), path.join(root, "OtterLib-data"));
  assert.equal(readDesktopLanAccessPreference().enabled, true);
  delete process.env.PORTABLE_EXECUTABLE_DIR;
  assert.equal(readDesktopLanAccessPreference().enabled, false);
});

test("desktop LAN access preference defaults to local-only and persists only the enablement flag", (t) => {
  const appDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "anw-lan-access-"));
  const previous = process.env.OTTERLIB_APP_DATA_DIR;
  process.env.OTTERLIB_APP_DATA_DIR = appDataDir;
  t.after(() => {
    if (previous === undefined) delete process.env.OTTERLIB_APP_DATA_DIR;
    else process.env.OTTERLIB_APP_DATA_DIR = previous;
    fs.rmSync(appDataDir, { recursive: true, force: true });
  });

  assert.deepEqual(readDesktopLanAccessPreference(), { enabled: false });
  assert.deepEqual(writeDesktopLanAccessPreference({ enabled: true }), { enabled: true });
  assert.deepEqual(readDesktopLanAccessPreference(), { enabled: true });

  const preferencePath = path.join(appDataDir, "preferences", "lan-access.json");
  const persisted = JSON.parse(fs.readFileSync(preferencePath, "utf8"));
  assert.deepEqual(persisted, { version: 1, enabled: true });
  assert.equal(JSON.stringify(persisted).includes("token"), false);

  fs.writeFileSync(preferencePath, "{broken", "utf8");
  assert.deepEqual(readDesktopLanAccessPreference(), { enabled: false });
});
