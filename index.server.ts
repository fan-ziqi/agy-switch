import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
  sessionsListRpc,
  sessionsReloadRpc,
  sessionsResumeRpc,
} from "./shared/agy";
import {
  listAccounts,
  listSessions,
  refreshAccounts,
  reloadSessions,
  resumeSessions,
  switchAccount,
} from "./server/agy";
import { autoSetAccountRpc, autoSetRpc, autoStatusRpc, guardSetRpc } from "./shared/agy";
import {
  getAutoStatus,
  setAutoAccount,
  setAutoEnabled,
  setGuard,
  startAutoSwitch,
} from "./server/auto";
import { startHourlyRefresh } from "./server/refresh";

export default function contribute(server: PluginServerContext) {
  server.handle(accountsListRpc, listAccounts);
  server.handle(accountsRefreshRpc, refreshAccounts);
  server.handle(accountsSwitchRpc, switchAccount);
  server.handle(sessionsListRpc, listSessions);
  server.handle(sessionsReloadRpc, reloadSessions);
  server.handle(sessionsResumeRpc, resumeSessions);
  server.handle(autoStatusRpc, getAutoStatus);
  server.handle(autoSetRpc, setAutoEnabled);
  server.handle(autoSetAccountRpc, setAutoAccount);
  server.handle(guardSetRpc, setGuard);
  const stopAuto = startAutoSwitch();
  const stopRefresh = startHourlyRefresh();
  return () => {
    stopAuto();
    stopRefresh();
  };
}
