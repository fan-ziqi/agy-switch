import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import { helper, quotaErrorSignals, readSessions, reloadSessions, resumeAgents } from "./agy";
import { autoSetAccountRpc, autoSetRpc, autoStatusRpc } from "../shared/agy";

const STATE_DIR = path.join(os.homedir(), ".local", "state", "agy-switch");
const STATE_PATH = path.join(STATE_DIR, "auto.json");
const LOG_PATH = path.join(STATE_DIR, "auto.log");
const SCAN_MS = 60_000;
const SWITCH_COOLDOWN_MS = 10 * 60_000;

type AutoState = {
  enabled: boolean;
  disabledAccounts: string[];
  updatedAt: number | null;
  lastCheck: number | null;
  lastEvent: string | null;
  lastSwitch: { from: string | null; to: string; at: number } | null;
};

type AutoResult = {
  switched: boolean;
  reason: string | null;
  from: string | null;
  to: string | null;
  five: number | null;
  weekly: number | null;
  error: string | null;
};

function readState(): AutoState {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, "utf8")) as Partial<AutoState>;
    return {
      enabled: raw.enabled === true,
      disabledAccounts: Array.isArray(raw.disabledAccounts)
        ? raw.disabledAccounts.filter((email): email is string => typeof email === "string")
        : [],
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : null,
      lastCheck: typeof raw.lastCheck === "number" ? raw.lastCheck : null,
      lastEvent: typeof raw.lastEvent === "string" ? raw.lastEvent : null,
      lastSwitch:
        raw.lastSwitch && typeof raw.lastSwitch === "object" && typeof raw.lastSwitch.to === "string"
          ? {
              from: typeof raw.lastSwitch.from === "string" ? raw.lastSwitch.from : null,
              to: raw.lastSwitch.to,
              at: typeof raw.lastSwitch.at === "number" ? raw.lastSwitch.at : Date.now(),
            }
          : null,
    };
  } catch {
    return {
      enabled: false,
      disabledAccounts: [],
      updatedAt: null,
      lastCheck: null,
      lastEvent: null,
      lastSwitch: null,
    };
  }
}

function writeState(patch: Partial<AutoState>): AutoState {
  const next = { ...readState(), ...patch };
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = `${STATE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 1));
    fs.renameSync(tmp, STATE_PATH);
  } catch (error) {
    log(`state write failed: ${String(error)}`);
  }
  return next;
}

function log(line: string) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // logging must never break the tick
  }
}

function toStatus(state: AutoState) {
  return {
    enabled: state.enabled,
    disabledAccounts: state.disabledAccounts,
    updatedAt: state.updatedAt,
    lastCheck: state.lastCheck,
    lastEvent: state.lastEvent,
    lastSwitch: state.lastSwitch,
  };
}

const seenSignals = new Map<string, string>();
const driftCooldowns = new Map<string, number>();
let ticking = false;

async function handleDrift(current: string | null): Promise<boolean> {
  if (!current) return false;
  const sessions = await readSessions(false);
  const now = Date.now();
  const stale = sessions.filter(
    (session) =>
      session.status !== "closed" &&
      session.account !== null &&
      session.account !== current &&
      session.quotaError &&
      now - (driftCooldowns.get(session.id) ?? 0) > 5 * 60_000,
  );
  if (stale.length === 0) return false;

  const outcome = await reloadSessions({ ids: stale.map((session) => session.id), resume: false });
  let resumed: string[] = [];
  if (outcome.reloaded.length > 0) {
    const result = await resumeAgents(outcome.reloaded);
    resumed = result.resumed;
  }
  for (const session of stale) driftCooldowns.set(session.id, now);
  const event = `会话仍在旧账号：重载 ${outcome.reloaded.length}，继续 ${resumed.length}`;
  writeState({ lastCheck: now, lastEvent: event });
  log(event);
  return true;
}

async function tick() {
  const state = readState();
  if (!state.enabled || ticking) return;

  ticking = true;
  const marked: string[] = [];
  try {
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
    const result = await helper<AutoResult>(
      ["autoswitch", state.disabledAccounts.join(",")],
      240_000,
    );
    const now = Date.now();
    if (!result.switched) {
      const reason = result.reason || result.error || "未切换";
      writeState({ lastCheck: now, lastEvent: `${reasonLabel}，${reason}` });
      log(`no switch: ${JSON.stringify(result)}`);
      return;
    }

    // Only sessions that stopped because of quota are moved; normally finished
    // or still-running sessions keep their current process.
    const affected = before.filter(
      (session) =>
        session.status !== "closed" && session.account !== null && session.quotaError,
    );
    let reloaded: string[] = [];
    if (affected.length > 0) {
      const outcome = await reloadSessions({ ids: affected.map((session) => session.id), resume: false });
      reloaded = outcome.reloaded;
    }
    let resumed: string[] = [];
    if (reloaded.length > 0) {
      const outcome = await resumeAgents(reloaded);
      resumed = outcome.resumed;
    }

    const event = `${reasonLabel}：已切换 ${result.from ?? "?"} → ${result.to}，重载 ${reloaded.length}，续跑 ${resumed.length}`;
    writeState({
      lastCheck: now,
      lastEvent: event,
      lastSwitch: { from: result.from, to: result.to ?? "", at: now },
    });
    log(event);
  } catch (error) {
    // allow the same signal to retry on the next scan
    for (const pid of marked) seenSignals.delete(pid);
    log(`tick failed: ${String(error)}`);
    writeState({ lastCheck: Date.now(), lastEvent: `自动切号失败：${String(error)}` });
  } finally {
    ticking = false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let initial: ReturnType<typeof setTimeout> | null = null;

export function startAutoSwitch() {
  if (timer) return () => {};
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
    timer = null;
    initial = null;
  };
}

export async function getAutoStatus(_input: RpcInput<typeof autoStatusRpc>) {
  return toStatus(readState());
}

export async function setAutoAccount(input: RpcInput<typeof autoSetAccountRpc>) {
  const state = readState();
  const disabled = new Set(state.disabledAccounts);
  if (input.enabled) disabled.delete(input.email);
  else disabled.add(input.email);
  return toStatus(writeState({ disabledAccounts: Array.from(disabled), updatedAt: Date.now() }));
}

export async function setAutoEnabled(input: RpcInput<typeof autoSetRpc>) {
  const state = writeState({ enabled: input.enabled, updatedAt: Date.now() });
  if (input.enabled) {
    setTimeout(() => {
      void tick();
    }, 1_000);
  }
  return toStatus(state);
}
