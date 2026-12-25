import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { AccountQuotaPill, setAccountScreenOpener } from "./client/AccountQuotaPill";
import { AgySwitchScreen } from "./client/AgySwitchScreen";
import { messages } from "./client/messages";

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
  const stopScreen = client.addScreen({
    id: "main",
    title: messages.message("app.title"),
    Component: AgySwitchScreen,
  });
  const stopSidebar = client.addSidebarHeaderItem({
    id: "main",
    title: messages.message("app.title"),
    Component: AgySwitchItem,
  });
  const stopOpenCommand = client.addCommandCenterItem({
    id: "open-agy-switch",
    title: messages.message("app.title"),
    icon: "RefreshCw",
    context: "global",
    onSelect({ openScreen }) {
      openScreen?.({ screenId: "main" });
    },
  });
  const stopBindCommand = client.addCommandCenterItem({
    id: "bind-session-account",
    title: messages.message("app.pinCommand"),
    icon: "Pin",
    context: "agent",
    onSelect({ agent, openScreen }) {
      openScreen?.({ screenId: "main", params: { bindAgentId: agent.id } });
    },
  });
  const stopPill = client.addComposerPillItem({
    id: "account-quota",
    title: messages.message("app.pillTitle"),
    Component: AccountQuotaPill,
  });
  return () => {
    stopPill();
    stopBindCommand();
    stopOpenCommand();
    stopSidebar();
    stopScreen();
  };
}
