import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { AccountQuotaPill, setAccountScreenOpener } from "./client/AccountQuotaPill";
import { AgySettingsScreen } from "./client/AgySettingsScreen";
import { AgySwitchScreen } from "./client/AgySwitchScreen";
import { setSettingsOpener } from "./client/openers";

function AgySwitchItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="RefreshCw"
      active={currentScreen?.screenId === "main"}
      onPress={() => openScreen({ screenId: "main" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  setAccountScreenOpener(client.openScreen);
  setSettingsOpener(client.openSettings);
  const stopScreen = client.addScreen({
    id: "main",
    title: "Antigravity 账号",
    Component: AgySwitchScreen,
  });
  const stopSidebar = client.addSidebarHeaderItem({
    id: "main",
    title: "Antigravity 账号",
    Component: AgySwitchItem,
  });
  const stopOpenCommand = client.addCommandCenterItem({
    id: "open-agy-switch",
    title: "Antigravity 账号切换",
    icon: "RefreshCw",
    context: "global",
    onSelect({ openScreen }) {
      openScreen?.({ screenId: "main" });
    },
  });
  const stopBindCommand = client.addCommandCenterItem({
    id: "bind-session-account",
    title: "为当前会话固定 Antigravity 账号",
    icon: "Pin",
    context: "agent",
    onSelect({ agent, openScreen }) {
      openScreen?.({ screenId: "main", params: { bindAgentId: agent.id } });
    },
  });
  const stopSettingsCommand = client.addCommandCenterItem({
    id: "agy-refresh-settings",
    title: "Antigravity 刷新间隔设置",
    icon: "Settings2",
    context: "global",
    onSelect({ openSettings }) {
      openSettings("settings");
    },
  });
  const stopPill = client.addComposerPillItem({
    id: "account-quota",
    title: "Antigravity 账号与额度",
    Component: AccountQuotaPill,
  });
  const stopSettings = client.addSettingsScreen({
    id: "settings",
    title: "Antigravity 账号",
    icon: "Settings2",
    Component: AgySettingsScreen,
  });
  return () => {
    stopSettings();
    stopSettingsCommand();
    stopPill();
    stopBindCommand();
    stopOpenCommand();
    stopSidebar();
    stopScreen();
  };
}
