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

export type PluginMode = "manual" | "auto" | "loadbalance";
export type BindingSource = "manual" | "loadbalance";
export type AccountTuning = {
  multiplier: number;
  weeklyReserve: number;
  priority: number;
};
export type AccountPlan = {
  tier: string;
  multiplier: number | null;
  at: number;
};

export type AutoState = {
  mode: PluginMode;
  guardEnabled: boolean;
  selectionMigrated: boolean;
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
  sessionBindings: Record<string, string>;
  sessionBindingSources: Record<string, BindingSource>;
  accountTuning: Record<string, AccountTuning>;
  accountPlans: Record<string, AccountPlan>;
};

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email || null;
}

export function normalizeEmails(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const email = normalizeEmail(item);
    if (email && !seen.has(email)) {
      seen.add(email);
      out.push(email);
    }
  }
  return out;
}

function sanitizeBindings(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [id, email] of Object.entries(value as Record<string, unknown>)) {
    if (typeof id === "string" && id.trim() && typeof email === "string" && email.trim()) {
      out[id] = email.trim();
    }
  }
  return out;
}

function sanitizeBindingSources(
  value: unknown,
  bindings: Record<string, string>,
): Record<string, BindingSource> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, BindingSource> = {};
  for (const [id, source] of Object.entries(value as Record<string, unknown>)) {
    if (!(id in bindings)) continue;
    if (source === "manual" || source === "loadbalance") out[id] = source;
  }
  return out;
}

function sanitizeAccountTuning(value: unknown): Record<string, AccountTuning> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, AccountTuning> = {};
  for (const [rawEmail, rawTuning] of Object.entries(value as Record<string, unknown>)) {
    const email = normalizeEmail(rawEmail);
    if (!email || !rawTuning || typeof rawTuning !== "object") continue;
    const tuning = rawTuning as {
      multiplier?: unknown;
      weeklyReserve?: unknown;
      priority?: unknown;
    };
    const multiplierRaw = Number(tuning.multiplier);
    const reserveRaw = Number(tuning.weeklyReserve);
    const priorityRaw = Number(tuning.priority);
    const multiplier =
      Number.isFinite(multiplierRaw) && multiplierRaw > 0 ? multiplierRaw : 1;
    const weeklyReserve = Number.isFinite(reserveRaw)
      ? Math.max(0, Math.min(100, reserveRaw))
      : 0;
    const priority =
      Number.isFinite(priorityRaw) && priorityRaw > 0 ? priorityRaw : 1;
    if (multiplier === 1 && weeklyReserve === 0 && priority === 1) continue;
    out[email] = { multiplier, weeklyReserve, priority };
  }
  return out;
}

function sanitizeAccountPlans(value: unknown): Record<string, AccountPlan> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, AccountPlan> = {};
  for (const [rawEmail, rawPlan] of Object.entries(value as Record<string, unknown>)) {
    const email = normalizeEmail(rawEmail);
    if (!email || !rawPlan || typeof rawPlan !== "object") continue;
    const plan = rawPlan as { tier?: unknown; multiplier?: unknown; at?: unknown };
    if (typeof plan.tier !== "string" || !plan.tier.trim()) continue;
    const multiplierRaw = Number(plan.multiplier);
    out[email] = {
      tier: plan.tier.trim(),
      multiplier:
        Number.isFinite(multiplierRaw) && multiplierRaw > 0 ? multiplierRaw : null,
      at: typeof plan.at === "number" ? plan.at : Date.now(),
    };
  }
  return out;
}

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
    const mode: PluginMode =
      raw.mode === "auto" || raw.mode === "loadbalance" || raw.mode === "manual"
        ? raw.mode
        : raw.enabled === true
          ? "auto"
          : "manual";
    const guardEnabled =
      typeof raw.guardEnabled === "boolean"
        ? raw.guardEnabled
        : mode === "manual"
          ? raw.lockEnabled === true
          : false;
    const sessionBindings = sanitizeBindings(raw.sessionBindings);
    return {
      mode,
      guardEnabled,
      selectionMigrated: raw.selectionMigrated === true,
      enabled: mode === "auto",
      disabledAccounts: normalizeEmails(raw.disabledAccounts),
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
      lockEnabled: mode === "auto" || (mode === "manual" && guardEnabled),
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
      sessionBindings,
      sessionBindingSources: sanitizeBindingSources(
        raw.sessionBindingSources,
        sessionBindings,
      ),
      accountTuning: sanitizeAccountTuning(raw.accountTuning),
      accountPlans: sanitizeAccountPlans(raw.accountPlans),
    };
  } catch {
    return {
      mode: "manual",
      guardEnabled: false,
      selectionMigrated: false,
      enabled: false,
      disabledAccounts: [],
      updatedAt: null,
      lastCheck: null,
      lastEvent: null,
      lastSwitch: null,
      lockEnabled: false,
      pinnedAccount: null,
      lastGuardRestore: null,
      lastCcSwitchLogMs: null,
      sessionBindings: {},
      sessionBindingSources: {},
      accountTuning: {},
      accountPlans: {},
    };
  }
}

export function writeState(patch: Partial<AutoState>): AutoState {
  const current = readState();
  const next = { ...current, ...patch };
  if (patch.mode === undefined) {
    if (patch.enabled !== undefined) {
      if (patch.enabled) next.mode = "auto";
      else if (current.mode === "auto") next.mode = "manual";
    }
    if (patch.lockEnabled !== undefined && current.mode === "manual") {
      next.guardEnabled = patch.lockEnabled;
    }
  }
  if (patch.guardEnabled !== undefined) next.guardEnabled = patch.guardEnabled;
  next.enabled = next.mode === "auto";
  next.lockEnabled = next.mode === "auto" || (next.mode === "manual" && next.guardEnabled);
  if (patch.disabledAccounts !== undefined) {
    next.disabledAccounts = normalizeEmails(patch.disabledAccounts);
  }
  if (patch.sessionBindings !== undefined || patch.sessionBindingSources !== undefined) {
    next.sessionBindings = sanitizeBindings(next.sessionBindings);
    next.sessionBindingSources = sanitizeBindingSources(
      next.sessionBindingSources,
      next.sessionBindings,
    );
  }
  if (patch.accountTuning !== undefined) {
    next.accountTuning = sanitizeAccountTuning(next.accountTuning);
  }
  if (patch.accountPlans !== undefined) {
    next.accountPlans = sanitizeAccountPlans(next.accountPlans);
  }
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

export function getSessionBinding(agentId: string): string | null {
  return readState().sessionBindings[agentId] ?? null;
}

export function setSessionBinding(
  agentId: string,
  email: string | null,
  source: BindingSource = "manual",
): AutoState {
  const cur = readState();
  const nextBindings = { ...cur.sessionBindings };
  const nextSources = { ...cur.sessionBindingSources };
  const trimmed = typeof email === "string" ? email.trim() : "";
  if (trimmed) {
    nextBindings[agentId] = trimmed;
    nextSources[agentId] = source;
  } else {
    delete nextBindings[agentId];
    delete nextSources[agentId];
  }
  return writeState({
    sessionBindings: nextBindings,
    sessionBindingSources: nextSources,
    updatedAt: Date.now(),
  });
}

export function removeSessionBinding(agentId: string): AutoState {
  const cur = readState();
  if (!(agentId in cur.sessionBindings)) return cur;
  const nextBindings = { ...cur.sessionBindings };
  const nextSources = { ...cur.sessionBindingSources };
  delete nextBindings[agentId];
  delete nextSources[agentId];
  return writeState({
    sessionBindings: nextBindings,
    sessionBindingSources: nextSources,
    updatedAt: Date.now(),
  });
}

/**
 * Drops bindings for agents that no longer exist in Paseo's session store.
 * Without this, deleted/archived sessions keep inflating persisted state and
 * make auto/load-balance work run forever.
 */
export function pruneSessionBindings(knownAgentIds: ReadonlySet<string>): AutoState {
  const cur = readState();
  const nextBindings: Record<string, string> = {};
  const nextSources: Record<string, BindingSource> = {};
  let changed = false;
  for (const [id, email] of Object.entries(cur.sessionBindings)) {
    if (!knownAgentIds.has(id)) {
      changed = true;
      continue;
    }
    nextBindings[id] = email;
    const source = cur.sessionBindingSources[id];
    if (source) nextSources[id] = source;
  }
  for (const id of Object.keys(cur.sessionBindingSources)) {
    if (!nextBindings[id]) changed = true;
  }
  if (!changed) return cur;
  return writeState({
    sessionBindings: nextBindings,
    sessionBindingSources: nextSources,
    updatedAt: Date.now(),
  });
}

export function removeAccountState(email: string): AutoState {
  const target = normalizeEmail(email);
  if (!target) return readState();
  const cur = readState();
  const stripKey = (record: Record<string, unknown>) => {
    const next: Record<string, unknown> = {};
    let changed = false;
    for (const [key, value] of Object.entries(record)) {
      if (key.trim().toLowerCase() === target) {
        changed = true;
        continue;
      }
      next[key] = value;
    }
    return { next, changed };
  };
  const tuning = stripKey(cur.accountTuning);
  const plans = stripKey(cur.accountPlans);
  const disabledChanged = cur.disabledAccounts.some(
    (item) => item.trim().toLowerCase() === target,
  );
  const nextBindings: Record<string, string> = {};
  const nextSources: Record<string, BindingSource> = {};
  let bindingsChanged = false;
  for (const [id, bound] of Object.entries(cur.sessionBindings)) {
    if (bound.trim().toLowerCase() === target) {
      bindingsChanged = true;
      continue;
    }
    nextBindings[id] = bound;
    const source = cur.sessionBindingSources[id];
    if (source) nextSources[id] = source;
  }
  const pinnedAccount =
    cur.pinnedAccount && cur.pinnedAccount.trim().toLowerCase() === target
      ? null
      : cur.pinnedAccount;
  const pinnedChanged = pinnedAccount !== cur.pinnedAccount;
  if (
    !tuning.changed &&
    !plans.changed &&
    !disabledChanged &&
    !bindingsChanged &&
    !pinnedChanged
  ) {
    return cur;
  }
  return writeState({
    disabledAccounts: disabledChanged
      ? cur.disabledAccounts.filter(
          (item) => item.trim().toLowerCase() !== target,
        )
      : cur.disabledAccounts,
    accountTuning: tuning.next as AutoState["accountTuning"],
    accountPlans: plans.next as AutoState["accountPlans"],
    sessionBindings: bindingsChanged ? nextBindings : cur.sessionBindings,
    sessionBindingSources: bindingsChanged
      ? nextSources
      : cur.sessionBindingSources,
    pinnedAccount,
    updatedAt: Date.now(),
  });
}

export function getAccountTuning(state: AutoState, email: string): AccountTuning {
  return (
    state.accountTuning[email.trim().toLowerCase()] ?? {
      multiplier: 1,
      weeklyReserve: 0,
      priority: 1,
    }
  );
}

export function setAccountTuning(
  email: string,
  patch: Partial<Pick<AccountTuning, "weeklyReserve" | "priority">>,
): AutoState {
  const key = normalizeEmail(email);
  if (!key) return readState();
  const current = readState();
  const previous = getAccountTuning(current, key);
  const nextTuning: AccountTuning = {
    multiplier: previous.multiplier,
    weeklyReserve:
      patch.weeklyReserve !== undefined
        ? patch.weeklyReserve
        : previous.weeklyReserve,
    priority: patch.priority !== undefined ? patch.priority : previous.priority,
  };
  const next = { ...current.accountTuning };
  if (
    nextTuning.multiplier === 1 &&
    nextTuning.weeklyReserve === 0 &&
    nextTuning.priority === 1
  ) {
    delete next[key];
  } else {
    next[key] = nextTuning;
  }
  return writeState({ accountTuning: next, updatedAt: Date.now() });
}

export function setDetectedPlan(
  email: string,
  tier: string,
  multiplier: number | null,
): AutoState {
  const key = normalizeEmail(email);
  if (!key) return readState();
  const current = readState();
  const plans = {
    ...current.accountPlans,
    [key]: { tier, multiplier, at: Date.now() },
  };
  const tuning = getAccountTuning(current, key);
  const tuningMap = { ...current.accountTuning };
  if (multiplier !== null) {
    const nextTuning: AccountTuning = {
      multiplier,
      weeklyReserve: tuning.weeklyReserve,
      priority: tuning.priority,
    };
    if (
      nextTuning.multiplier === 1 &&
      nextTuning.weeklyReserve === 0 &&
      nextTuning.priority === 1
    ) {
      delete tuningMap[key];
    } else {
      tuningMap[key] = nextTuning;
    }
  }
  return writeState({
    accountPlans: plans,
    accountTuning: tuningMap,
    updatedAt: Date.now(),
  });
}

/**
 * Fills in missing binding sources for bindings written before source tracking
 * existed. The auto.log records whether a short agent id was bound manually or
 * assigned by load balancing.
 */
export function migrateBindingSources(): AutoState {
  const state = readState();
  const missing = Object.keys(state.sessionBindings).filter(
    (id) => !state.sessionBindingSources[id],
  );
  if (missing.length === 0) return state;
  let logText = "";
  try {
    logText = fs.readFileSync(LOG_PATH, "utf8");
  } catch {
    // no log available; treat unknown bindings as manual
  }
  const autoShortIds = new Set(
    Array.from(logText.matchAll(/load balance:[^\n]*?\b([0-9a-f]{8})\b/g)).map(
      (match) => match[1],
    ),
  );
  const manualShortIds = new Set(
    Array.from(logText.matchAll(/session bound: ([0-9a-f]{8})/g)).map(
      (match) => match[1],
    ),
  );
  const nextSources = { ...state.sessionBindingSources };
  for (const id of missing) {
    const shortId = id.slice(0, 8);
    nextSources[id] =
      autoShortIds.has(shortId) && !manualShortIds.has(shortId)
        ? "loadbalance"
        : "manual";
  }
  return writeState({ sessionBindingSources: nextSources });
}

export function toStatus(state: AutoState) {
  return {
    mode: state.mode,
    guardEnabled: state.guardEnabled,
    enabled: state.enabled,
    disabledAccounts: state.disabledAccounts,
    updatedAt: state.updatedAt,
    lastCheck: state.lastCheck,
    lastEvent: state.lastEvent,
    lastSwitch: state.lastSwitch,
    lockEnabled: state.lockEnabled,
    pinnedAccount: state.pinnedAccount,
    lastGuardRestore: state.lastGuardRestore,
    sessionBindings: state.sessionBindings,
  };
}
