import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  accountDeleteRpc,
  accountImportCurrentRpc,
  accountHistoryRpc,
  accountTuningSetRpc,
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
  autoSetAccountRpc,
  autoSetRpc,
  autoStatusRpc,
  guardSetRpc,
  modeSetRpc,
  sessionsBindRpc,
  sessionsListRpc,
  sessionsReloadRpc,
  sessionsResumeRpc,
} from "./shared/agy";
import {
  bindSession,
  deleteAccount,
  importCurrentAccount,
  knownAccountEmails,
  listAccounts,
  listSessions,
  refreshAccounts,
  reloadSessions,
  resumeSessions,
  setAccountTuningConfig,
  setResumePrompt,
  stopBoundSessionWaiters,
  switchAccount,
} from "./server/agy";
import {
  getAutoStatus,
  setMode,
  setAutoAccount,
  setAutoEnabled,
  setGuard,
  startAutoSwitch,
} from "./server/auto";
import { onAfterAgentArchive, onBeforeAgentOpen } from "./server/hooks";
import { accountHistory } from "./server/history";
import {
  LOAD_BALANCE_MODEL_META,
  resolveSessionOpenAccount,
} from "./server/loadbalance";
import { startScheduledRefresh } from "./server/refresh";
import {
  getSessionBinding,
  logAuto,
  migrateBindingSources,
  readState,
  removeSessionBinding,
  writeState,
} from "./server/state";
import { DEFAULT_REFRESH_MINUTES, agySettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.handle(accountsListRpc, listAccounts);
  server.handle(accountImportCurrentRpc, importCurrentAccount);
  server.handle(accountDeleteRpc, deleteAccount);
  server.handle(accountHistoryRpc, accountHistory);
  server.handle(accountsRefreshRpc, refreshAccounts);
  server.handle(accountsSwitchRpc, switchAccount);
  server.handle(accountTuningSetRpc, setAccountTuningConfig);
  server.handle(sessionsListRpc, listSessions);
  server.handle(sessionsReloadRpc, reloadSessions);
  server.handle(sessionsResumeRpc, resumeSessions);
  server.handle(sessionsBindRpc, bindSession);
  server.handle(autoStatusRpc, getAutoStatus);
  server.handle(modeSetRpc, setMode);
  server.handle(autoSetRpc, setAutoEnabled);
  server.handle(autoSetAccountRpc, setAutoAccount);
  server.handle(guardSetRpc, setGuard);

  const settings = server.registerSettings(agySettings);
  migrateBindingSources();

  const stopOpenHook = onBeforeAgentOpen(server, async (request) => {
    if (request.provider !== "antigravity") return;
    if (request.purpose === "history") return;
    const extraEnv = await resolveSessionOpenAccount(request);
    if (!extraEnv) return;
    return {
      ...request,
      env: {
        ...request.env,
        ...extraEnv,
      },
    };
  });

  const stopCreateHook = server.addHook("agent.create.before", async ({ request }) => {
    if (!String(request.config.provider || "").includes("antigravity")) return;
    const model = typeof request.config.model === "string" ? request.config.model : null;
    if (model !== null && request.metadata?.[LOAD_BALANCE_MODEL_META] === model) return;
    return {
      ...request,
      metadata: {
        ...(request.metadata ?? {}),
        [LOAD_BALANCE_MODEL_META]: model,
      },
    };
  });

  const stopArchiveHook = onAfterAgentArchive(server, (agentId) => {
    if (!getSessionBinding(agentId)) return;
    removeSessionBinding(agentId);
    logAuto(`cleaned up binding for archived session ${agentId.slice(0, 8)}`);
  });

  const stopAuto = startAutoSwitch();
  let refreshIntervalMinutes = DEFAULT_REFRESH_MINUTES;
  const refresh = startScheduledRefresh(() => refreshIntervalMinutes * 60_000);
  type SettingsState = Awaited<ReturnType<typeof settings.read>>;
  const migrateLegacySelection = (legacyAccounts: string[]) => {
    const current = readState();
    if (current.selectionMigrated) return;
    if (legacyAccounts.length === 0) {
      writeState({ selectionMigrated: true });
      return;
    }
    const known = knownAccountEmails();
    if (known === null) return;
    const selected = new Set(
      legacyAccounts.map((email) => email.trim().toLowerCase()).filter(Boolean),
    );
    const disabled = known.filter((email) => !selected.has(email.toLowerCase()));
    writeState({
      disabledAccounts: disabled,
      selectionMigrated: true,
      updatedAt: Date.now(),
    });
    logAuto(`migrated legacy load balance selection (${selected.size} accounts enabled)`);
  };
  const applySettings = (state: SettingsState) => {
    if (state.status !== "ready") return;
    migrateLegacySelection(state.values.loadBalanceAccounts);
    setResumePrompt(state.values.reloadPrompt);
    const next = Math.min(1440, Math.max(5, Math.round(state.values.refreshIntervalMinutes)));
    if (next === refreshIntervalMinutes) return;
    refreshIntervalMinutes = next;
    refresh.reschedule();
    logAuto(`refresh interval changed to ${next} minutes`);
  };
  const stopSettings = settings.subscribe(applySettings);
  void settings.read().then(applySettings).catch((error) => {
    logAuto(`settings read failed: ${String(error)}`);
  });
  return () => {
    stopOpenHook();
    stopCreateHook();
    stopArchiveHook();
    stopBoundSessionWaiters();
    stopAuto();
    stopSettings();
    refresh.stop();
  };
}
