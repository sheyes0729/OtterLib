import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DesktopUiLocale } from "./locale/contract";

const APP_NAME = "OtterLib";

export interface DesktopRuntimeConfig {
  accessToken?: string;
  mode: "desktop";
  apiBaseUrl: string;
  apiTimeoutMs: number;
  isPackaged: boolean;
  appVersion: string;
  isPortable: boolean;
  updateChannel: string;
  uiLocale?: DesktopUiLocale;
  uiFontSize?: import("./locale").DesktopUiFontSize;
}

function resolvePortableDesktopAppDataDir(): string | null {
  const portableExecutableDir = process.env.PORTABLE_EXECUTABLE_DIR?.trim();
  if (!portableExecutableDir) {
    return null;
  }

  // The portable EXE filename includes the version and changes on every upgrade.
  return path.join(portableExecutableDir, `${APP_NAME}-data`);
}

export function isPortableDesktopRuntime(): boolean {
  return resolvePortableDesktopAppDataDir() != null;
}

export function resolveDesktopAppDataDir(): string {
  const configuredDir = process.env.OTTERLIB_APP_DATA_DIR?.trim();
  if (configuredDir) {
    return path.resolve(configuredDir);
  }

  const portableDataDir = resolvePortableDesktopAppDataDir();
  if (portableDataDir) {
    return portableDataDir;
  }

  const localAppData = process.env.LOCALAPPDATA?.trim();
  if (localAppData) {
    return path.join(localAppData, APP_NAME);
  }

  const appData = process.env.APPDATA?.trim();
  if (appData) {
    return path.join(appData, APP_NAME);
  }

  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", APP_NAME);
  }

  return path.join(os.homedir(), `.${APP_NAME}`);
}

export function resolveDesktopLogsDir(): string {
  return path.join(resolveDesktopAppDataDir(), "logs");
}

export function resolveDesktopMainLogFile(): string {
  return path.join(resolveDesktopLogsDir(), "desktop-main.log");
}

export function resolveDesktopUpdateChannel(): string {
  const configuredChannel = process.env.AI_NOVEL_UPDATE_CHANNEL?.trim();
  return configuredChannel || require("../../package.json").aiNovelUpdateChannel || "latest";
}

export function resolveDesktopRuntimeConfig(options: {
  port: number;
  isPackaged: boolean;
  appVersion: string;
  updateChannel?: string;
}): DesktopRuntimeConfig {
  return {
    mode: "desktop",
    apiBaseUrl: `http://127.0.0.1:${options.port}/api`,
    apiTimeoutMs: 10 * 60 * 1000,
    isPackaged: options.isPackaged,
    appVersion: options.appVersion,
    isPortable: isPortableDesktopRuntime(),
    updateChannel: options.updateChannel ?? resolveDesktopUpdateChannel(),
  };
}

export function resolveRendererDevUrl(): string {
  return process.env.AI_NOVEL_DESKTOP_RENDERER_URL?.trim() || "http://127.0.0.1:5173";
}

export function resolveDesktopResourcesDir(): string {
  const configuredDir = process.env.AI_NOVEL_DESKTOP_RESOURCES_DIR?.trim();
  return configuredDir ? path.resolve(configuredDir) : process.resourcesPath;
}

export function resolveRendererIndexHtml(): string {
  return path.join(resolveDesktopResourcesDir(), "client", "dist", "index.html");
}

export function resolveRendererClientDistDir(): string {
  return path.dirname(resolveRendererIndexHtml());
}

export function resolveDesktopWindowIcon(): string {
  if (process.env.AI_NOVEL_DESKTOP_ICON_PATH?.trim()) {
    return path.resolve(process.env.AI_NOVEL_DESKTOP_ICON_PATH.trim());
  }

  const iconName = process.platform === "darwin" ? "app-icon.icns" : process.platform === "linux" ? "app-icon.png" : "app-icon.ico";
  const packagedIconPath = path.join(resolveDesktopResourcesDir(), "icons", iconName);
  if (fs.existsSync(packagedIconPath)) {
    return packagedIconPath;
  }

  return path.resolve(resolveWorkspaceRoot(), "desktop", "builder", iconName);
}

export function resolvePackagedServerEntry(): string {
  return path.join(
    resolveDesktopResourcesDir(),
    "app.asar",
    "node_modules",
    "@ai-novel",
    "server",
    "dist",
    "app.js",
  );
}

export function resolveWorkspaceRoot(): string {
  return path.resolve(__dirname, "../../..");
}
