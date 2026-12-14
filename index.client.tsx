import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { AgySwitchScreen } from "./client/AgySwitchScreen";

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
  client.addScreen({
    id: "main",
    title: "Antigravity 账号",
    Component: AgySwitchScreen,
  });
  client.addSidebarHeaderItem({
    id: "main",
    title: "Antigravity 账号",
    Component: AgySwitchItem,
  });
  client.addCommandCenterItem({
    id: "open-agy-switch",
    title: "Antigravity 账号切换",
    icon: "RefreshCw",
    context: "global",
    onSelect({ openScreen }) {
      openScreen?.({ screenId: "main" });
    },
  });
  client.addCommandCenterItem({
    id: "bind-session-account",
    title: "为当前会话固定 Antigravity 账号",
    icon: "Pin",
    context: "agent",
    onSelect({ agent, openScreen }) {
      openScreen?.({ screenId: "main", params: { bindAgentId: agent.id } });
    },
  });
  return () => {};
}
