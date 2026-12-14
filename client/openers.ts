import type { PluginClientContext } from "@getpaseo/plugin/client";

let openSettings: PluginClientContext["openSettings"] | null = null;

export function setSettingsOpener(opener: PluginClientContext["openSettings"]) {
  openSettings = opener;
}

/** Opens this plugin's settings surface (Settings > Plugins > Antigravity). */
export function openPluginSettings(id = "settings") {
  openSettings?.(id);
}
