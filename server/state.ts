import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const STATE_DIR = path.join(os.homedir(), ".local", "state", "agy-switch");
export const STATE_PATH = path.join(STATE_DIR, "auto.json");
export const LOG_PATH = path.join(STATE_DIR, "auto.log");

export type GuardRestore = {
  overwrittenBy: string | null;
  restoredTo: string;
  at: number;
};

export type AutoState = {
  enabled: boolean;
  disabledAccounts: string[];
  updatedAt: number | null;
  lastCheck: number | null;
  lastEvent: string | null;
  lastSwitch: { from: string | null; to: string; at: number } | null;
  lockEnabled: boolean;
  pinnedAccount: string | null;
  lastGuardRestore: GuardRestore | null;
  lastCcSwitchLogMs: number | null;
};

export function logAuto(line: string) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // logging must never break background ticks
  }
}

export function readState(): AutoState {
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
      lockEnabled: raw.lockEnabled !== false,
      pinnedAccount: typeof raw.pinnedAccount === "string" ? raw.pinnedAccount : null,
      lastGuardRestore:
        raw.lastGuardRestore &&
        typeof raw.lastGuardRestore === "object" &&
        typeof raw.lastGuardRestore.restoredTo === "string"
          ? {
              overwrittenBy:
                typeof raw.lastGuardRestore.overwrittenBy === "string"
                  ? raw.lastGuardRestore.overwrittenBy
                  : null,
              restoredTo: raw.lastGuardRestore.restoredTo,
              at:
                typeof raw.lastGuardRestore.at === "number"
                  ? raw.lastGuardRestore.at
                  : Date.now(),
            }
          : null,
      lastCcSwitchLogMs:
        typeof raw.lastCcSwitchLogMs === "number" ? raw.lastCcSwitchLogMs : null,
    };
  } catch {
    return {
      enabled: false,
      disabledAccounts: [],
      updatedAt: null,
      lastCheck: null,
      lastEvent: null,
      lastSwitch: null,
      lockEnabled: true,
      pinnedAccount: null,
      lastGuardRestore: null,
      lastCcSwitchLogMs: null,
    };
  }
}

export function writeState(patch: Partial<AutoState>): AutoState {
  const next = { ...readState(), ...patch };
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = `${STATE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 1));
    fs.renameSync(tmp, STATE_PATH);
  } catch (error) {
    logAuto(`state write failed: ${String(error)}`);
  }
  return next;
}

export function setPinnedAccount(
  email: string | null,
  seenCcSwitchLogMs?: number | null,
): AutoState {
  const cur = readState();
  const nextCcMs =
    typeof seenCcSwitchLogMs === "number"
      ? Math.max(cur.lastCcSwitchLogMs ?? 0, seenCcSwitchLogMs)
      : cur.lastCcSwitchLogMs;
  return writeState({
    pinnedAccount: email,
    lastCcSwitchLogMs: nextCcMs,
    updatedAt: Date.now(),
  });
}

export function toStatus(state: AutoState) {
  return {
    enabled: state.enabled,
    disabledAccounts: state.disabledAccounts,
    updatedAt: state.updatedAt,
    lastCheck: state.lastCheck,
    lastEvent: state.lastEvent,
    lastSwitch: state.lastSwitch,
    lockEnabled: state.lockEnabled,
    pinnedAccount: state.pinnedAccount,
    lastGuardRestore: state.lastGuardRestore,
  };
}
