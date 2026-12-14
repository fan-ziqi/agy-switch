import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
  autoSetAccountRpc,
  autoSetRpc,
  autoStatusRpc,
  guardSetRpc,
  sessionsBindRpc,
  sessionsListRpc,
  sessionsReloadRpc,
  sessionsResumeRpc,
} from "./shared/agy";
import {
  bindSession,
  listAccounts,
  listSessions,
  prepareBoundSessionOpen,
  refreshAccounts,
  reloadSessions,
  resumeSessions,
  stopBoundSessionWaiters,
  switchAccount,
} from "./server/agy";
import {
  getAutoStatus,
  setAutoAccount,
  setAutoEnabled,
  setGuard,
  startAutoSwitch,
} from "./server/auto";
import { onAfterAgentArchive, onBeforeAgentOpen } from "./server/hooks";
import { startHourlyRefresh } from "./server/refresh";
import { getSessionBinding, logAuto, removeSessionBinding } from "./server/state";

export default function contribute(server: PluginServerContext) {
  server.handle(accountsListRpc, listAccounts);
  server.handle(accountsRefreshRpc, refreshAccounts);
  server.handle(accountsSwitchRpc, switchAccount);
  server.handle(sessionsListRpc, listSessions);
  server.handle(sessionsReloadRpc, reloadSessions);
  server.handle(sessionsResumeRpc, resumeSessions);
  server.handle(sessionsBindRpc, bindSession);
  server.handle(autoStatusRpc, getAutoStatus);
  server.handle(autoSetRpc, setAutoEnabled);
  server.handle(autoSetAccountRpc, setAutoAccount);
  server.handle(guardSetRpc, setGuard);

  const stopOpenHook = onBeforeAgentOpen(server, async (request) => {
    if (request.provider !== "antigravity") return;
    if (request.purpose === "history") return;
    const extraEnv = await prepareBoundSessionOpen(request.agentId);
    if (!extraEnv) return;
    return {
      ...request,
      env: {
        ...request.env,
        ...extraEnv,
      },
    };
  });

  const stopArchiveHook = onAfterAgentArchive(server, (agentId) => {
    if (!getSessionBinding(agentId)) return;
    removeSessionBinding(agentId);
    logAuto(`cleaned up binding for archived session ${agentId.slice(0, 8)}`);
  });

  const stopAuto = startAutoSwitch();
  const stopRefresh = startHourlyRefresh();
  return () => {
    stopOpenHook();
    stopArchiveHook();
    stopBoundSessionWaiters();
    stopAuto();
    stopRefresh();
  };
}
