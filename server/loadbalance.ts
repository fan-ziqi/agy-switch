import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { localActiveAgents, localAgentModel, prepareBoundSessionOpen } from "./agy";
import {
  selectBalancedAccount,
  type QuotaWindow,
  type SelectorAccount,
} from "./selector";
import {
  getSessionBinding,
  logAuto,
  readState,
  setSessionBinding,
} from "./state";

export const LOAD_BALANCE_MODEL_META = "agy.loadBalanceModel";

const ACCOUNTS_PATH = path.join(os.homedir(), ".cc-switch", "agy_accounts.json");
const QUOTA_PATH = path.join(
  os.homedir(),
  ".local",
  "state",
  "agy-switch",
  "quota.json",
);

const IDLE_SESSION_WEIGHT = 0.35;

type LoadBalanceConfig = {
  enabled: boolean;
  accounts: string[];
};

type RawTier = {
  name?: unknown;
  utilization?: unknown;
  resetsAt?: unknown;
};

type RawAccount = {
  email?: unknown;
  requires_reauth?: unknown;
  credential?: {
    id_token_email?: unknown;
    token?: { refresh_token?: unknown } | null;
  } | null;
  last_quota?: { tiers?: RawTier[] } | null;
};

type CacheAccount = {
  five?: unknown;
  weekly?: unknown;
  fiveReset?: unknown;
  weeklyReset?: unknown;
  thirdFive?: unknown;
  thirdWeekly?: unknown;
  thirdFiveReset?: unknown;
  thirdWeeklyReset?: unknown;
  fiveDisabled?: unknown;
  weeklyDisabled?: unknown;
  thirdFiveDisabled?: unknown;
  thirdWeeklyDisabled?: unknown;
};

export type LoadBalanceOpenRequest = {
  agentId: string;
  provider: string;
  reason: string;
  purpose: string;
  metadata?: Readonly<Record<string, unknown>>;
  labels?: Readonly<Record<string, string>>;
};

let config: LoadBalanceConfig = { enabled: false, accounts: [] };
const pendingByAccount = new Map<string, number>();
let assignLock: Promise<void> = Promise.resolve();

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function toMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e11 ? Math.round(value) : Math.round(value * 1000);
  }
  if (typeof value === "string" && value) {
    const parsed = Date.parse(value.replace("Z", "+00:00"));
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function normalizeEmails(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const email = item.trim();
    if (!email) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

export function setLoadBalanceConfig(input: {
  enabled: boolean;
  accounts: string[];
}): void {
  const next: LoadBalanceConfig = {
    enabled: input.enabled === true,
    accounts: normalizeEmails(input.accounts),
  };
  const changed =
    next.enabled !== config.enabled ||
    next.accounts.join("\n").toLowerCase() !== config.accounts.join("\n").toLowerCase();
  config = next;
  if (changed) {
    logAuto(
      `load balance ${next.enabled ? "enabled" : "disabled"}` +
        ` (${next.accounts.length} accounts selected)`,
    );
  }
}

async function withAssignLock<T>(fn: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = assignLock;
  assignLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

function windowFrom(
  cached: CacheAccount,
  valueKey: keyof CacheAccount,
  resetKey: keyof CacheAccount,
  disabledKey: keyof CacheAccount,
  lastTiers: Map<string, RawTier>,
  tierName: string,
): QuotaWindow {
  const disabled = cached[disabledKey] === true;
  let value = typeof cached[valueKey] === "number" ? (cached[valueKey] as number) : null;
  let reset = toMs(cached[resetKey]);
  if (value === null && !disabled) {
    const tier = lastTiers.get(tierName);
    if (tier) {
      const utilization = Number(tier.utilization);
      if (Number.isFinite(utilization)) {
        value = Math.max(0, Math.min(100, 100 - utilization));
      }
      reset = toMs(tier.resetsAt) ?? reset;
    }
  }
  return { value, reset, disabled };
}

function loadSelectorAccounts(): SelectorAccount[] {
  const raw = readJson<{ accounts?: Record<string, RawAccount> }>(ACCOUNTS_PATH, {});
  const cache = readJson<{ accounts?: Record<string, CacheAccount> }>(QUOTA_PATH, {});
  const cacheAccounts = cache.accounts ?? {};
  const out: SelectorAccount[] = [];

  for (const account of Object.values(raw.accounts ?? {})) {
    const credential = account.credential;
    const emailRaw =
      (typeof credential?.id_token_email === "string" && credential.id_token_email) ||
      (typeof account.email === "string" && account.email) ||
      "";
    const email = emailRaw.trim();
    if (!email) continue;

    const cached = cacheAccounts[email] ?? {};
    const lastTiers = new Map<string, RawTier>();
    for (const tier of account.last_quota?.tiers ?? []) {
      if (typeof tier.name === "string") lastTiers.set(tier.name, tier);
    }
    const refreshToken = credential?.token?.refresh_token;
    out.push({
      email,
      requiresReauth: account.requires_reauth === true,
      hasRefreshToken: typeof refreshToken === "string" && refreshToken.length > 0,
      five: windowFrom(
        cached,
        "five",
        "fiveReset",
        "fiveDisabled",
        lastTiers,
        "agy_gemini_five_hour",
      ),
      weekly: windowFrom(
        cached,
        "weekly",
        "weeklyReset",
        "weeklyDisabled",
        lastTiers,
        "agy_gemini_weekly",
      ),
      thirdFive: windowFrom(
        cached,
        "thirdFive",
        "thirdFiveReset",
        "thirdFiveDisabled",
        lastTiers,
        "agy_third_party_five_hour",
      ),
      thirdWeekly: windowFrom(
        cached,
        "thirdWeekly",
        "thirdWeeklyReset",
        "thirdWeeklyDisabled",
        lastTiers,
        "agy_third_party_weekly",
      ),
    });
  }
  return out;
}

function currentLoads(): Record<string, number> {
  const loads: Record<string, number> = {};
  const bindings = readState().sessionBindings;
  for (const agent of localActiveAgents()) {
    const email = (bindings[agent.id] ?? agent.account ?? "").trim().toLowerCase();
    if (!email) continue;
    const weight = agent.status === "running" ? 1 : IDLE_SESSION_WEIGHT;
    loads[email] = (loads[email] ?? 0) + weight;
  }
  for (const [email, count] of pendingByAccount) {
    loads[email] = (loads[email] ?? 0) + count;
  }
  return loads;
}

function resolveModel(request: LoadBalanceOpenRequest): string | null {
  const fromMeta = request.metadata?.[LOAD_BALANCE_MODEL_META];
  if (typeof fromMeta === "string" && fromMeta) return fromMeta;
  return localAgentModel(request.agentId);
}

async function autoAssign(request: LoadBalanceOpenRequest): Promise<string | null> {
  return withAssignLock(async () => {
    if (!config.enabled) return null;
    if (getSessionBinding(request.agentId)) return null;
    if (config.accounts.length === 0) {
      logAuto(
        `load balance: no accounts selected for ${request.agentId.slice(0, 8)}; using global account`,
      );
      return null;
    }

    const model = resolveModel(request);
    const allowed = new Set(config.accounts.map((email) => email.toLowerCase()));
    const selection = selectBalancedAccount(
      loadSelectorAccounts(),
      currentLoads(),
      model,
      allowed,
      Date.now(),
    );
    if (!selection) {
      logAuto(
        `load balance: no eligible account for ${request.agentId.slice(0, 8)}` +
          ` (model=${model ?? "unknown"})`,
      );
      return null;
    }

    setSessionBinding(request.agentId, selection.email);
    const key = selection.email.toLowerCase();
    pendingByAccount.set(key, (pendingByAccount.get(key) ?? 0) + 1);
    const parentLabel = request.labels?.["paseo.parent-agent-id"] ? " subagent" : "";
    logAuto(
      `load balance:${parentLabel} ${request.agentId.slice(0, 8)} -> ${selection.email}` +
        ` (model=${model ?? "unknown"}, headroom=${selection.headroom.toFixed(0)}%,` +
        ` load=${selection.load.toFixed(2)}, score=${selection.score.toFixed(1)})`,
    );
    return selection.email;
  });
}

function releasePending(email: string): void {
  const key = email.toLowerCase();
  const next = (pendingByAccount.get(key) ?? 1) - 1;
  if (next <= 0) pendingByAccount.delete(key);
  else pendingByAccount.set(key, next);
}

/**
 * Resolves the launch environment for an Antigravity session open.
 *
 * With load balancing enabled, newly created Paseo agents (including Paseo
 * subagents, which use the same create/open pipeline) are bound to the
 * highest-scoring account among the selected accounts before the provider
 * process starts. Manually bound sessions keep their existing fixed account.
 */
export async function resolveSessionOpenAccount(
  request: LoadBalanceOpenRequest,
): Promise<Record<string, string> | null> {
  if (!String(request.provider || "").includes("antigravity")) return null;
  if (request.purpose === "history") return null;

  let assigned: string | null = null;
  if (
    config.enabled &&
    request.reason === "create" &&
    !getSessionBinding(request.agentId)
  ) {
    try {
      assigned = await autoAssign(request);
    } catch (error) {
      logAuto(`load balance assignment failed: ${String(error)}`);
    }
  }

  if (!getSessionBinding(request.agentId)) return null;
  try {
    return await prepareBoundSessionOpen(request.agentId);
  } finally {
    if (assigned) releasePending(assigned);
  }
}
