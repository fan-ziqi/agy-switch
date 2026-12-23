import type { RpcInput } from "@getpaseo/plugin";
import {
  helper,
  knownAccountEmails,
  latestCcSwitchSwitchMs,
  quotaErrorSignals,
  readSessions,
  reloadSessions,
  resumeAgents,
} from "./agy";
import { selectFailoverAccount } from "./loadbalance";
import {
  logAuto,
  normalizeEmail,
  readState,
  setSessionBinding,
  toStatus,
  writeState,
} from "./state";
import {
  autoSetAccountRpc,
  autoSetRpc,
  autoStatusRpc,
  guardSetRpc,
  modeSetRpc,
} from "../shared/agy";

const SCAN_MS = 60_000;
const GUARD_MS = 30_000;
const SWITCH_COOLDOWN_MS = 10 * 60_000;
const DRIFT_COOLDOWN_MS = 5 * 60_000;
const CC_SWITCH_FOLLOW_WINDOW_MS = 5 * 60_000;
const FAILOVER_COOLDOWN_MS = 2 * 60_000;
const EXHAUSTED_ACCOUNT_COOLDOWN_MS = 10 * 60_000;

type AutoResult = {
  switched: boolean;
  reason: string | null;
  from: string | null;
  to: string | null;
  five: number | null;
  weekly: number | null;
  error: string | null;
};

type CurrentEmailResult = {
  current: string | null;
  knownAccounts: string[];
};

const seenSignals = new Map<string, string>();
const driftCooldowns = new Map<string, number>();
const failoverCooldowns = new Map<string, number>();
const exhaustedAccounts = new Map<string, number>();
let ticking = false;
let guarding = false;
let autoSwitching = false;
let ccSyncedOnBoot = false;

async function handleDrift(globalTargetAccount: string | null): Promise<boolean> {
  const sessions = await readSessions(false);
  const now = Date.now();
  const stale = sessions.filter((session) => {
    const expectedAccount = session.boundAccount ?? globalTargetAccount;
    return (
      expectedAccount !== null &&
      session.status !== "closed" &&
      session.account !== null &&
      session.account !== expectedAccount &&
      (session.quotaError || session.status === "idle") &&
      now - (driftCooldowns.get(session.id) ?? 0) > DRIFT_COOLDOWN_MS
    );
  });
  if (stale.length === 0) return false;

  const quotaIds = new Set(stale.filter((s) => s.quotaError).map((s) => s.id));
  const outcome = await reloadSessions({ ids: stale.map((session) => session.id), resume: false });
  const toResume = outcome.reloaded.filter((id) => quotaIds.has(id));
  let resumed: string[] = [];
  if (toResume.length > 0) {
    const result = await resumeAgents(toResume);
    resumed = result.resumed;
  }
  for (const session of stale) driftCooldowns.set(session.id, now);
  const event = `旧账号会话清理：重载 ${outcome.reloaded.length}，继续 ${resumed.length}`;
  writeState({ lastCheck: now, lastEvent: event });
  logAuto(event);
  return true;
}

async function failoverLoadBalancedSessions(): Promise<boolean> {
  const state = readState();
  if (state.mode !== "loadbalance") return false;
  const sessions = await readSessions(false);
  const now = Date.now();
  for (const [email, until] of Array.from(exhaustedAccounts)) {
    if (until <= now) exhaustedAccounts.delete(email);
  }

  const assignments: Array<{
    id: string;
    from: string;
    to: string;
    model: string | null;
  }> = [];
  for (const session of sessions) {
    if (session.status === "closed") continue;
    if (!session.boundAccount || session.bindingSource !== "loadbalance") continue;
    if (!session.quotaError) continue;
    if ((failoverCooldowns.get(session.id) ?? 0) > now) continue;

    const fromEmail = session.boundAccount;
    const fromKey = fromEmail.toLowerCase();
    exhaustedAccounts.set(fromKey, now + EXHAUSTED_ACCOUNT_COOLDOWN_MS);
    const exclude = new Set<string>([fromKey]);
    if (session.account) exclude.add(session.account.toLowerCase());
    for (const [email, until] of exhaustedAccounts) {
      if (until > now) exclude.add(email);
    }

    const selection = selectFailoverAccount(session.model, exclude);
    if (!selection) {
      failoverCooldowns.set(session.id, now + FAILOVER_COOLDOWN_MS);
      logAuto(
        `load balance failover: no eligible account for ${session.id.slice(0, 8)}` +
          ` (from ${fromEmail}, model=${session.model ?? "unknown"})`,
      );
      continue;
    }

    setSessionBinding(session.id, selection.email, "loadbalance");
    failoverCooldowns.set(session.id, now + FAILOVER_COOLDOWN_MS);
    assignments.push({
      id: session.id,
      from: fromEmail,
      to: selection.email,
      model: session.model,
    });
    logAuto(
      `load balance failover: ${session.id.slice(0, 8)} ${fromEmail} -> ${selection.email}` +
        ` (model=${session.model ?? "unknown"}, headroom=${selection.headroom.toFixed(0)}%,` +
        ` load=${selection.load.toFixed(2)})`,
    );
  }

  if (assignments.length === 0) return false;
  const outcome = await reloadSessions({
    ids: assignments.map((item) => item.id),
    resume: false,
  });
  const reloaded = new Set(outcome.reloaded);
  for (const item of assignments) {
    if (reloaded.has(item.id)) driftCooldowns.set(item.id, Date.now());
  }
  let resumed = 0;
  if (outcome.reloaded.length > 0) {
    const result = await resumeAgents(outcome.reloaded);
    resumed = result.resumed.length;
  }
  logAuto(
    `load balance failover complete: reloaded ${outcome.reloaded.length}/${assignments.length},` +
      ` resumed ${resumed}`,
  );
  if (outcome.failed.length > 0) {
    logAuto(
      `load balance failover reload failed: ` +
        outcome.failed.map((item) => `${item.id.slice(0, 8)}: ${item.error}`).join("; "),
    );
  }
  return outcome.reloaded.length > 0;
}

export async function guardTick() {
  const state = readState();
  if (!state.lockEnabled || guarding || autoSwitching) return;

  guarding = true;
  try {
    const info = await helper<CurrentEmailResult>(["current_email"], 15_000);
    const current = info.current;
    const known = info.knownAccounts ?? [];

    // Re-read after async call in case the user or autoswitch changed pin state concurrently.
    const latest = readState();
    if (!latest.lockEnabled || autoSwitching) return;

    if (!latest.pinnedAccount) {
      if (current && known.includes(current)) {
        const ccLogMs = latestCcSwitchSwitchMs();
        writeState({
          pinnedAccount: current,
          lastCcSwitchLogMs: ccLogMs ?? latest.lastCcSwitchLogMs,
          updatedAt: Date.now(),
        });
        await helper(["sync_cc_switch", current], 15_000).catch(() => {});
        logAuto(`pinned initial account: ${current}`);
      }
      return;
    }

    if (current === latest.pinnedAccount) {
      const ccLogMs = latestCcSwitchSwitchMs();
      if (ccLogMs !== null && ccLogMs > (latest.lastCcSwitchLogMs ?? 0)) {
        writeState({ lastCcSwitchLogMs: ccLogMs });
      }
      if (!ccSyncedOnBoot && current) {
        ccSyncedOnBoot = true;
        await helper(["sync_cc_switch", current], 15_000).catch(() => {});
      }
      return;
    }

    // If the user intentionally switched accounts inside CC Switch within the
    // recent window, adopt that account as the new pinned target instead of
    // reverting it, and reload stale idle Paseo sessions onto it.
    const ccSwitchMs = latestCcSwitchSwitchMs();
    const nowCheck = Date.now();
    if (
      current &&
      known.includes(current) &&
      ccSwitchMs !== null &&
      ccSwitchMs > (latest.lastCcSwitchLogMs ?? 0) &&
      nowCheck - ccSwitchMs <= CC_SWITCH_FOLLOW_WINDOW_MS &&
      ccSwitchMs <= nowCheck + 60_000
    ) {
      const event = `检测到 CC Switch 手动切号，已同步锁定为 ${current}`;
      writeState({
        pinnedAccount: current,
        lastCcSwitchLogMs: ccSwitchMs,
        lastCheck: nowCheck,
        lastEvent: event,
        updatedAt: nowCheck,
      });
      await helper(["sync_cc_switch", current], 15_000).catch(() => {});
      logAuto(event);
      void handleDrift(current).catch((err) => logAuto(`drift after cc-switch failed: ${String(err)}`));
      return;
    }

    if (!known.includes(latest.pinnedAccount)) {
      logAuto(`pinned account ${latest.pinnedAccount} not in agy_accounts.json; skip restore`);
      return;
    }

    const restored = await helper<{
      ok: boolean;
      current: string | null;
      error: string | null;
    }>(["switch_fast", latest.pinnedAccount], 30_000);
    const now = Date.now();
    if (restored.ok) {
      const event = `Keyring 被 ${current ?? "未知账号"} 覆写，已自动恢复为 ${latest.pinnedAccount}`;
      writeState({
        lastCheck: now,
        lastEvent: event,
        lastGuardRestore: {
          overwrittenBy: current,
          restoredTo: latest.pinnedAccount,
          at: now,
        },
      });
      logAuto(event);
    } else {
      logAuto(
        `guard restore failed (${current ?? "?"} -> ${latest.pinnedAccount}): ${restored.error ?? "unknown"}`,
      );
    }
  } catch (error) {
    logAuto(`guard tick failed: ${String(error)}`);
  } finally {
    guarding = false;
  }
}

async function tick() {
  const state = withKnownExclusions(readState());
  if (ticking) return;
  const hasBindings = Object.keys(state.sessionBindings).length > 0;
  if (!state.enabled && !state.lockEnabled && !hasBindings) return;

  ticking = true;
  const marked: string[] = [];
  try {
    if (state.mode === "loadbalance") {
      try {
        await failoverLoadBalancedSessions();
      } catch (error) {
        logAuto(`load balance failover failed: ${String(error)}`);
      }
    }
    // Even when auto-switch is disabled, clean up stale idle/quota-error
    // sessions on old accounts (and bound sessions that haven't reloaded onto
    // their bound account yet).
    if ((state.lockEnabled && state.pinnedAccount) || hasBindings) {
      await handleDrift(state.lockEnabled ? state.pinnedAccount : null);
    }
    if (!state.enabled) return;

    // Hourly refresh keeps this snapshot fresh; a low cached value is enough to
    // act even when no agent has produced a 429 yet.
    const snapshot = await helper<{
      current: string | null;
      accounts: Array<{ email: string; five: number | null; weekly: number | null }>;
    }>(["snapshot"], 60_000);
    let row = snapshot.accounts.find((account) => account.email === snapshot.current);
    // Near the limit the hourly cache is too coarse: refresh the current
    // account live before deciding, so 3% -> 0% is caught within a minute.
    if (
      row &&
      snapshot.current &&
      ((row.five !== null && row.five <= 15) || (row.weekly !== null && row.weekly <= 15))
    ) {
      try {
        const fresh = await helper<{
          accounts: Array<{ email: string; five: number | null; weekly: number | null }>;
        }>(["refresh", snapshot.current], 120_000);
        row = fresh.accounts.find((account) => account.email === snapshot.current) ?? row;
      } catch {
        // keep the cached value if the live probe fails
      }
    }
    const cachedLow =
      !!row &&
      ((row.five !== null && row.five <= 1) || (row.weekly !== null && row.weekly <= 5));
    // Only react to errors from the account that is actually signed in; old
    // sessions on a previous account must not trigger probes every minute.
    const signals = quotaErrorSignals().filter(
      (signal) =>
        seenSignals.get(signal.pid) !== signal.signature &&
        (signal.email === null || signal.email === snapshot.current),
    );

    if (signals.length === 0 && !cachedLow) {
      const drifted = await handleDrift(snapshot.current);
      writeState({ lastCheck: Date.now() });
      if (drifted) return;
      return;
    }

    for (const signal of signals) {
      seenSignals.set(signal.pid, signal.signature);
      marked.push(signal.pid);
    }
    const reasonLabel = cachedLow ? "当前额度低" : "额度报错";
    if (state.lastSwitch && Date.now() - state.lastSwitch.at < SWITCH_COOLDOWN_MS) {
      writeState({ lastCheck: Date.now(), lastEvent: `${reasonLabel}，但切号冷却中` });
      return;
    }

    const before = await readSessions(false);
    autoSwitching = true;
    let result: AutoResult;
    try {
      result = await helper<AutoResult>(
        ["autoswitch", state.disabledAccounts.join(",")],
        240_000,
      );
      if (result.switched && result.to) {
        // Persist the new pinnedAccount immediately before releasing autoSwitching
        // or reloading sessions, so guardTick never reverts a fresh autoswitch.
        const ccLogMs = latestCcSwitchSwitchMs();
        writeState({
          pinnedAccount: result.to,
          lastCcSwitchLogMs:
            ccLogMs !== null ? Math.max(state.lastCcSwitchLogMs ?? 0, ccLogMs) : state.lastCcSwitchLogMs,
          updatedAt: Date.now(),
        });
      }
    } finally {
      autoSwitching = false;
    }
    const now = Date.now();
    if (!result.switched) {
      const reason = result.reason || result.error || "未切换";
      writeState({ lastCheck: now, lastEvent: `${reasonLabel}，${reason}` });
      logAuto(`no switch: ${JSON.stringify(result)}`);
      return;
    }

    const targetAccount = result.to ?? "";
    // Reload both quota-errored sessions (and resume them) AND idle sessions
    // on the old account (without resuming) so they don't overwrite keyring.
    // Sessions bound to a fixed account are never touched by global auto-switch.
    const affected = before.filter(
      (session) =>
        !session.boundAccount &&
        session.status !== "closed" &&
        session.account !== null &&
        session.account !== targetAccount &&
        (session.quotaError || session.status === "idle"),
    );
    const quotaIds = new Set(affected.filter((s) => s.quotaError).map((s) => s.id));
    let reloaded: string[] = [];
    if (affected.length > 0) {
      const outcome = await reloadSessions({
        ids: affected.map((session) => session.id),
        resume: false,
      });
      reloaded = outcome.reloaded;
    }
    const toResume = reloaded.filter((id) => quotaIds.has(id));
    let resumed: string[] = [];
    if (toResume.length > 0) {
      const outcome = await resumeAgents(toResume);
      resumed = outcome.resumed;
    }

    const event = `${reasonLabel}：已切换 ${result.from ?? "?"} → ${targetAccount}，重载 ${reloaded.length}，续跑 ${resumed.length}`;
    writeState({
      lastCheck: now,
      lastEvent: event,
      pinnedAccount: targetAccount || state.pinnedAccount,
      lastSwitch: { from: result.from, to: targetAccount, at: now },
    });
    logAuto(event);
  } catch (error) {
    // allow the same signal to retry on the next scan
    for (const pid of marked) seenSignals.delete(pid);
    logAuto(`tick failed: ${String(error)}`);
    writeState({ lastCheck: Date.now(), lastEvent: `自动切号失败：${String(error)}` });
  } finally {
    ticking = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let initial: ReturnType<typeof setTimeout> | null = null;
let guardTimer: ReturnType<typeof setInterval> | null = null;
let guardInitial: ReturnType<typeof setTimeout> | null = null;

export function startAutoSwitch() {
  if (timer || guardTimer) return () => {};
  guardTimer = setInterval(() => {
    void guardTick();
  }, GUARD_MS);
  guardInitial = setTimeout(() => {
    void guardTick();
  }, 3_000);
  timer = setInterval(() => {
    void tick();
  }, SCAN_MS);
  // give the plugin a moment after start, then check once
  initial = setTimeout(() => {
    void tick();
  }, 10_000);
  return () => {
    if (timer) clearInterval(timer);
    if (initial) clearTimeout(initial);
    if (guardTimer) clearInterval(guardTimer);
    if (guardInitial) clearTimeout(guardInitial);
    timer = null;
    initial = null;
    guardTimer = null;
    guardInitial = null;
  };
}

/**
 * Drops exclusions for accounts that no longer exist in CC Switch. Removed
 * accounts used to linger in auto.json and inflate the excluded-account count
 * even though they were never listed in the UI.
 */
function withKnownExclusions(state: ReturnType<typeof readState>) {
  const known = knownAccountEmails();
  if (known === null) return state;
  const knownSet = new Set(known);
  const disabled = state.disabledAccounts.filter((email) => knownSet.has(email));
  if (disabled.length === state.disabledAccounts.length) return state;
  const removed = state.disabledAccounts.filter((email) => !knownSet.has(email));
  logAuto(`pruned stale excluded accounts: ${removed.join(", ")}`);
  return writeState({ disabledAccounts: disabled });
}

export async function getAutoStatus(_input: RpcInput<typeof autoStatusRpc>) {
  return toStatus(withKnownExclusions(readState()));
}

export async function setAutoAccount(input: RpcInput<typeof autoSetAccountRpc>) {
  const state = readState();
  const email = normalizeEmail(input.email);
  if (!email) return toStatus(state);
  const disabled = new Set(state.disabledAccounts);
  if (input.enabled) disabled.delete(email);
  else disabled.add(email);
  return toStatus(writeState({ disabledAccounts: Array.from(disabled), updatedAt: Date.now() }));
}

export async function setAutoEnabled(input: RpcInput<typeof autoSetRpc>) {
  if (input.enabled) return changeMode("auto");
  const current = readState();
  if (current.mode !== "auto") return toStatus(current);
  return changeMode("manual", false);
}

async function changeMode(
  mode: "manual" | "auto" | "loadbalance",
  guardEnabled?: boolean,
  pinnedAccount?: string | null,
) {
  const currentState = readState();
  const nextGuard = guardEnabled ?? currentState.guardEnabled;
  let nextPinned =
    pinnedAccount !== undefined ? pinnedAccount : currentState.pinnedAccount;
  const guardActive = mode === "auto" || (mode === "manual" && nextGuard);
  const wasGuardActive =
    currentState.mode === "auto" ||
    (currentState.mode === "manual" && currentState.guardEnabled);
  if (
    guardActive &&
    pinnedAccount === undefined &&
    (!wasGuardActive || currentState.mode !== mode || !nextPinned)
  ) {
    try {
      const info = await helper<CurrentEmailResult>(["current_email"], 15_000);
      if (info.current && (info.knownAccounts ?? []).includes(info.current)) {
        nextPinned = info.current;
      }
    } catch {
      // keep null; guardTick will initialize on next pass
    }
  }
  const state = writeState({
    mode,
    guardEnabled: nextGuard,
    pinnedAccount: nextPinned,
    updatedAt: Date.now(),
  });
  logAuto(`mode changed: ${currentState.mode} -> ${mode}${mode === "manual" ? ` (guard ${nextGuard ? "on" : "off"})` : ""}`);
  if (guardActive && nextPinned) {
    await helper(["sync_cc_switch", nextPinned], 15_000).catch(() => {});
  }
  if (mode === "auto") {
    setTimeout(() => {
      void tick();
    }, 1_000);
  }
  if (guardActive) {
    setTimeout(() => {
      void guardTick();
    }, 500);
  }
  return toStatus(state);
}

export async function setMode(input: RpcInput<typeof modeSetRpc>) {
  return changeMode(input.mode, input.guardEnabled);
}

export async function setGuard(input: RpcInput<typeof guardSetRpc>) {
  if (input.enabled) {
    return changeMode("manual", true, input.pinnedAccount);
  }
  const currentState = readState();
  if (currentState.mode === "auto") return toStatus(currentState);
  return changeMode(
    currentState.mode === "loadbalance" ? "manual" : currentState.mode,
    false,
    input.pinnedAccount,
  );
}
