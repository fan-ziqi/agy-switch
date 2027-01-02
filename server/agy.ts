import { execCommand } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PYTHON_SOURCE } from "./agy-helper";
import { readAccountsDocument } from "./accounts-store";
import {
  getAccountTuning,
  getSessionBinding,
  logAuto,
  pruneSessionBindings,
  readState,
  removeAccountState,
  setAccountTuning as writeAccountTuning,
  setDetectedPlan,
  setPinnedAccount,
  setSessionBinding,
} from "./state";
import {
  accountDeleteRpc,
  accountImportCurrentRpc,
  accountTuningSetRpc,
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
  sessionsBindRpc,
  sessionsListRpc,
  sessionsReloadRpc,
  sessionsResumeRpc,
} from "../shared/agy";

let pythonBinary: Promise<string> | null = null;

function python(): Promise<string> {
  if (!pythonBinary) {
    const candidates = [process.env.AGY_SWITCH_PYTHON, "/usr/bin/python3", "python3"].filter(
      (value): value is string => Boolean(value),
    );
    pythonBinary = (async () => {
      for (const candidate of candidates) {
        try {
          await execCommand(candidate, ["-c", "import sys"], { timeout: 5_000 });
          return candidate;
        } catch {
          // try the next interpreter
        }
      }
      return "/usr/bin/python3";
    })();
  }
  return pythonBinary;
}
const RESUME_PROMPT = "继续";
let defaultResumePrompt = RESUME_PROMPT;

export function setResumePrompt(text: string): void {
  const trimmed = text.trim();
  defaultResumePrompt = trimmed || RESUME_PROMPT;
}

function resolveResumePrompt(value?: string | null): string {
  const trimmed = (value ?? "").trim();
  return trimmed || defaultResumePrompt;
}
const TOKEN_PATH = path.join(
  os.homedir(),
  ".gemini",
  "antigravity-cli",
  "antigravity-oauth-token",
);
const SSH_ENV: Record<string, string> = {
  SSH_CONNECTION: "1.2.3.4 1234 5.6.7.8 22",
  SSH_CLIENT: "1.2.3.4 1234 22",
  SSH_TTY: "/dev/pts/0",
};
const BOUND_OPEN_TIMEOUT_MS = 4_000;
const BOUND_OPEN_POLL_MS = 150;

type AccountsPayload = {
  current: string | null;
  lastProbe: number | null;
  accounts: Array<{
    email: string;
    five: number | null;
    weekly: number | null;
    fiveReset: number | null;
    weeklyReset: number | null;
    thirdFive: number | null;
    thirdWeekly: number | null;
    thirdFiveReset: number | null;
    thirdWeeklyReset: number | null;
    fiveDisabled: boolean;
    weeklyDisabled: boolean;
    thirdFiveDisabled: boolean;
    thirdWeeklyDisabled: boolean;
    addedAt: number | null;
    at: number | null;
    fresh: boolean;
    multiplier: number;
    weeklyReserve: number;
    priority: number;
    planTier: string | null;
  }>;
};

// agy reads/writes the GNOME keyring and a single token file, so all keyring
// and quota operations are serialized through agLock to prevent races.
let agLock: Promise<void> = Promise.resolve();

export async function withAgLock<T>(fn: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = agLock;
  agLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

// Strict lock hierarchy: tokenSlotTail -> agLock.
// tokenSlotTail serializes writers/readers of ~/.gemini/antigravity-cli/antigravity-oauth-token
// (bound session launches and quota probes), so neither can clobber the token file
// while a bound agy acp process is reading it at startup.
let tokenSlotTail: Promise<void> = Promise.resolve();
const activeTokenReleases = new Set<() => void>();

async function withTokenFileSlot<T>(fn: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = tokenSlotTail;
  tokenSlotTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function stopBoundSessionWaiters() {
  for (const finish of Array.from(activeTokenReleases)) {
    finish();
  }
  activeTokenReleases.clear();
}

const LOCKED_COMMANDS = new Set([
  "snapshot",
  "refresh",
  "switch",
  "switch_fast",
  "current_email",
  "sync_cc_switch",
  "delete_account",
  "status",
  "autoswitch",
]);

const TOKEN_COMMANDS = new Set(["refresh", "autoswitch"]);

export async function helper<T>(args: string[], timeout: number): Promise<T> {
  const runLocked = () =>
    LOCKED_COMMANDS.has(args[0])
      ? withAgLock(() => helperUnlocked<T>(args, timeout))
      : helperUnlocked<T>(args, timeout);
  return TOKEN_COMMANDS.has(args[0]) ? withTokenFileSlot(runLocked) : runLocked();
}

/**
 * Emails currently present in CC Switch's agy account store.
 *
 * Returns null when the store cannot be read so callers never mistake a read
 * failure for "no accounts" and prune every saved exclusion.
 */
export function knownAccountEmails(): string[] | null {
  try {
    const raw = readAccountsDocument();
    const emails = new Set<string>();
    for (const acc of Object.values(raw.accounts ?? {})) {
      const cred = acc?.credential;
      const addr =
        (typeof cred?.id_token_email === "string" && cred.id_token_email) ||
        (typeof acc?.email === "string" && acc.email) ||
        null;
      if (addr) emails.add(addr.trim().toLowerCase());
    }
    return Array.from(emails);
  } catch {
    return null;
  }
}

function findAccountCredential(email: string): Record<string, unknown> | null {
  try {
    const raw = readAccountsDocument();
    const accounts = raw.accounts ?? {};
    for (const acc of Object.values(accounts)) {
      const cred = acc?.credential;
      const addr =
        (typeof cred?.id_token_email === "string" && cred.id_token_email) ||
        (typeof acc?.email === "string" && acc.email) ||
        null;
      if (addr === email && cred && typeof cred === "object") {
        return cred;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function writeBoundTokenFile(email: string): { ok: boolean; error?: string } {
  const cred = findAccountCredential(email);
  if (!cred) {
    return { ok: false, error: `account ${email} not found in agy_accounts.json` };
  }
  try {
    fs.mkdirSync(path.dirname(TOKEN_PATH), { recursive: true });
    const tmp = `${TOKEN_PATH}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(cred), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, TOKEN_PATH);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Prepares launch-only env for a bound Antigravity session.
 *
 * Writes the bound account's OAuth credential to the SSH token file and returns
 * SSH_ENV so agy acp authenticates via the token file instead of GNOME keyring,
 * keeping bound sessions completely isolated from global keyring switches and
 * preventing their 55-minute token refreshes from overwriting GNOME keyring.
 */
export async function prepareBoundSessionOpen(
  agentId: string,
): Promise<Record<string, string> | null> {
  const boundEmail = getSessionBinding(agentId);
  if (!boundEmail) return null;

  let releaseSlot!: () => void;
  const previous = tokenSlotTail;
  tokenSlotTail = new Promise<void>((resolve) => {
    releaseSlot = resolve;
  });
  await previous;

  const written = await withAgLock(async () => writeBoundTokenFile(boundEmail));
  if (!written.ok) {
    logAuto(`bound open skipped (${agentId.slice(0, 8)} -> ${boundEmail}): ${written.error}`);
    releaseSlot();
    return null;
  }

  const beforePids = new Set(liveAgyPids());
  const logDir = path.join(os.homedir(), ".gemini", "antigravity-cli", "log");
  let done = false;
  let poll: ReturnType<typeof setInterval> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;
  const finish = () => {
    if (done) return;
    done = true;
    if (poll) clearInterval(poll);
    if (deadline) clearTimeout(deadline);
    activeTokenReleases.delete(finish);
    releaseSlot();
  };
  activeTokenReleases.add(finish);

  poll = setInterval(() => {
    try {
      for (const pid of liveAgyPids()) {
        if (beforePids.has(pid)) continue;
        const info = pidInfo(pid, logDir);
        if (info?.email === boundEmail) {
          finish();
          return;
        }
      }
    } catch {
      // ignore transient proc/log errors while agy acp boots
    }
  }, BOUND_OPEN_POLL_MS);
  poll.unref();

  deadline = setTimeout(finish, BOUND_OPEN_TIMEOUT_MS);
  deadline.unref();

  logAuto(`bound session open: ${agentId.slice(0, 8)} -> ${boundEmail}`);
  return { ...SSH_ENV };
}

async function helperUnlocked<T>(args: string[], timeout: number): Promise<T> {
  const binary = await python();
  const { stdout } = await execCommand(binary, ["-c", PYTHON_SOURCE, ...args], { timeout });
  const text = (stdout || "").trim();
  const line = text.split("\n").pop() || "{}";
  try {
    return JSON.parse(line) as T;
  } catch {
    throw new Error(`helper returned invalid JSON: ${line.slice(0, 200)}`);
  }
}

// --------------------------------------------------------------------------
// Paseo sessions (CLI calls, same commands the terminal CLI uses)
// --------------------------------------------------------------------------

let paseoBinary: Promise<string> | null = null;

function paseo(): Promise<string> {
  if (!paseoBinary) {
    const nvmRoot = path.join(os.homedir(), ".nvm", "versions", "node");
    let nvmBins: string[] = [];
    try {
      nvmBins = fs.readdirSync(nvmRoot).map((version) => path.join(nvmRoot, version, "bin", "paseo"));
    } catch {
      nvmBins = [];
    }
    const candidates = [
      process.env.PASEO_BIN,
      ...nvmBins,
      "/usr/local/bin/paseo",
      "paseo",
    ].filter((value): value is string => Boolean(value));
    paseoBinary = (async () => {
      for (const candidate of candidates) {
        try {
          await execCommand(candidate, ["--version"], { timeout: 5_000 });
          return candidate;
        } catch {
          // try the next candidate
        }
      }
      return "paseo";
    })();
  }
  return paseoBinary;
}

function toMs(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    return value > 1e11 ? Math.round(value) : Math.round(value * 1000);
  }
  const parsed = Date.parse(String(value).replace("Z", "+00:00"));
  return Number.isNaN(parsed) ? null : parsed;
}

type AgentMetaCache = {
  at: number;
  meta: Map<string, Record<string, unknown>>;
};
let agentMetaCache: AgentMetaCache | null = null;
const AGENT_META_CACHE_MS = 1_000;

function readDbAgentMeta(): Map<string, Record<string, unknown>> | null {
  const dbPath = path.join(os.homedir(), ".paseo", "paseo.db");
  if (!fs.existsSync(dbPath)) return null;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1_000 });
    const rows = db
      .prepare(
        "SELECT record_json FROM agents WHERE provider LIKE 'antigravity%' AND archived_at IS NULL",
      )
      .all() as Array<{ record_json?: unknown }>;
    const meta = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      if (typeof row.record_json !== "string") continue;
      try {
        const record = JSON.parse(row.record_json) as Record<string, unknown>;
        if (
          record &&
          typeof record === "object" &&
          !record.archivedAt &&
          typeof record.id === "string" &&
          String(record.provider || "").startsWith("antigravity")
        ) {
          meta.set(record.id, record);
        }
      } catch {
        // ignore unreadable agent records
      }
    }
    return meta;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

export function localAgentMeta(): Map<string, Record<string, unknown>> {
  const now = Date.now();
  if (agentMetaCache && now - agentMetaCache.at < AGENT_META_CACHE_MS) {
    return agentMetaCache.meta;
  }
  const dbMeta = readDbAgentMeta();
  if (dbMeta) {
    agentMetaCache = { at: now, meta: dbMeta };
    return dbMeta;
  }
  const meta = new Map<string, Record<string, unknown>>();
  const root = path.join(os.homedir(), ".paseo", "agents");
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(root);
  } catch {
    agentMetaCache = { at: now, meta };
    return meta;
  }
  for (const dir of dirs) {
    const full = path.join(root, dir);
    let files: string[] = [];
    try {
      if (!fs.statSync(full).isDirectory()) continue;
      files = fs.readdirSync(full);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const record = JSON.parse(fs.readFileSync(path.join(full, file), "utf8")) as Record<string, unknown>;
        if (record.provider === "antigravity" && !record.archivedAt && typeof record.id === "string") {
          meta.set(record.id, record);
        }
      } catch {
        // ignore unreadable agent records
      }
    }
  }
  agentMetaCache = { at: now, meta };
  return meta;
}

function modelFromProvider(value: unknown): string | null {
  const provider = typeof value === "string" ? value.trim() : "";
  if (!provider.toLowerCase().startsWith("antigravity")) return null;
  const slash = provider.indexOf("/");
  if (slash < 0) return null;
  const model = provider.slice(slash + 1).trim();
  return model || null;
}

type SessionRow = {
  id: string;
  short: string;
  status: string;
  title: string;
  model: string | null;
  thinking: string | null;
  cwd: string;
  last: number | null;
  account: string | null;
  boundAccount: string | null;
  bindingSource: "manual" | "loadbalance" | null;
  quotaError: boolean;
};

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

type PidInfo = {
  pid: string;
  email: string | null;
  uuids: Set<string>;
  mtime: number;
  size: number;
};
const pidInfoCache = new Map<string, PidInfo>();

const CC_SWITCH_LOG = path.join(os.homedir(), ".cc-switch", "logs", "cc-switch.log");
const SESSION_ACCOUNT_INDEX_PATH = path.join(
  os.homedir(),
  ".local",
  "state",
  "agy-switch",
  "session-accounts.json",
);
let sessionAccountIndexCache: Record<string, string> | null = null;

function loadSessionAccountIndex(): Record<string, string> {
  if (sessionAccountIndexCache) return sessionAccountIndexCache;
  try {
    const raw = JSON.parse(fs.readFileSync(SESSION_ACCOUNT_INDEX_PATH, "utf8")) as unknown;
    const index: Record<string, string> = {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [uuid, email] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof email === "string" && email.trim()) index[uuid] = email.trim();
      }
    }
    sessionAccountIndexCache = index;
  } catch {
    sessionAccountIndexCache = {};
  }
  return sessionAccountIndexCache;
}

function saveSessionAccountIndex(index: Record<string, string>): void {
  try {
    fs.mkdirSync(path.dirname(SESSION_ACCOUNT_INDEX_PATH), { recursive: true });
    const tmp = `${SESSION_ACCOUNT_INDEX_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index));
    fs.renameSync(tmp, SESSION_ACCOUNT_INDEX_PATH);
  } catch {
    // best-effort cache; live process detection still works
  }
}

function scanRecentLogsForAccounts(targets: Set<string>): Record<string, string> {
  const found: Record<string, string> = {};
  if (targets.size === 0) return found;
  const logDir = path.join(os.homedir(), ".gemini", "antigravity-cli", "log");
  let names: string[] = [];
  try {
    names = fs
      .readdirSync(logDir)
      .filter((name) => name.startsWith("acp-server-") && name.endsWith(".log"))
      .sort()
      .reverse();
  } catch {
    return found;
  }
  const remaining = new Set(targets);
  const deadline = Date.now() + 2_000;
  let scanned = 0;
  for (const name of names) {
    if (remaining.size === 0 || scanned >= 5_000 || Date.now() > deadline) break;
    scanned += 1;
    const file = path.join(logDir, name);
    let head = "";
    try {
      const stat = fs.statSync(file);
      head =
        stat.size <= 512 * 1024
          ? fs.readFileSync(file, "utf8")
          : readHead(file, 512 * 1024);
    } catch {
      continue;
    }
    if (!head.includes("applyAuthResult")) continue;
    const email = /applyAuthResult: email=([^,\s]+)/.exec(head)?.[1] ?? null;
    if (!email) continue;
    for (const uuid of Array.from(remaining)) {
      if (head.includes(uuid)) {
        found[uuid] = email;
        remaining.delete(uuid);
      }
    }
  }
  return found;
}
const CC_SWITCH_AGY_RE =
  /\[(\d{4})-(\d{2})-(\d{2})\]\[(\d{2}):(\d{2}):(\d{2})\].*\[cc_switch_lib::services::agy_account\]\s+\[AgyAccount\]\s+(?:已切换 Antigravity 登录|Switched Antigravity)/g;

/**
 * Returns the local epoch timestamp (ms) of the most recent manual Antigravity
 * login switch recorded by CC Switch, or null if none is found near the log tail.
 */
export function latestCcSwitchSwitchMs(): number | null {
  try {
    if (!fs.existsSync(CC_SWITCH_LOG)) return null;
    const text = readTail(CC_SWITCH_LOG, 512 * 1024);
    let latest: number | null = null;
    for (const match of text.matchAll(CC_SWITCH_AGY_RE)) {
      const ts = new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6]),
      ).getTime();
      if (!Number.isNaN(ts) && (latest === null || ts > latest)) {
        latest = ts;
      }
    }
    return latest;
  } catch {
    return null;
  }
}

export type ExternalProcess = {
  pid: string;
  email: string | null;
  cwd: string;
  cmd: string;
};

const APPLY_AUTH_RE = /applyAuthResult: email=([^,\s]+)/g;

function lastAuthEmailInFile(file: string): string | null {
  try {
    const stat = fs.statSync(file);
    let text = "";
    if (stat.size <= 1024 * 1024) {
      text = fs.readFileSync(file, "utf8");
    } else {
      text = `${readHead(file, 512 * 1024)}\n${readTail(file, 512 * 1024)}`;
    }
    let last: string | null = null;
    for (const match of text.matchAll(APPLY_AUTH_RE)) {
      if (match[1]) last = match[1];
    }
    return last;
  } catch {
    return null;
  }
}

function findProcessLogFile(pid: string, logDir: string): string | null {
  let fds: string[] = [];
  try {
    fds = fs.readdirSync(`/proc/${pid}/fd`);
  } catch {
    return null;
  }
  for (const fd of fds) {
    try {
      const target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
      if (target.startsWith(`${logDir}/`) && target.endsWith(".log")) {
        return target;
      }
    } catch {
      // fd closed while scanning
    }
  }
  return null;
}

export function externalAgyProcesses(): ExternalProcess[] {
  const logDir = path.join(os.homedir(), ".gemini", "antigravity-cli", "log");
  const processes: ExternalProcess[] = [];
  let entries: string[] = [];
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return processes;
  }
  for (const entry of entries) {
    if (!/^[0-9]+$/.test(entry)) continue;
    try {
      const args = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8").split("\0").filter(Boolean);
      if (args.length === 0) continue;
      const base = path.basename(args[0]);
      if (base !== "agy" && !base.startsWith("agy.")) continue;
      // Paseo-managed sessions run `agy acp`; one-shot probes run `agy --print ...`
      if (args.includes("acp") || args.includes("--print")) continue;
      try {
        const exe = fs.readlinkSync(`/proc/${entry}/exe`);
        const exeBase = path.basename(exe).replace(/ \(deleted\)$/, "");
        if (exeBase !== "agy" && !exeBase.startsWith("agy.")) continue;
      } catch {
        // ignore if exe cannot be read
      }
      let cwd = "";
      try {
        cwd = fs.readlinkSync(`/proc/${entry}/cwd`);
      } catch {
        cwd = "";
      }
      const logFile = findProcessLogFile(entry, logDir);
      const email = logFile ? lastAuthEmailInFile(logFile) : null;
      processes.push({
        pid: entry,
        email,
        cwd,
        cmd: args.join(" "),
      });
    } catch {
      // process disappeared while scanning
    }
  }
  return processes;
}

function liveAgyPids(): string[] {
  const pids: string[] = [];
  let entries: string[] = [];
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return pids;
  }
  for (const entry of entries) {
    if (!/^[0-9]+$/.test(entry)) continue;
    try {
      const args = fs.readFileSync(`/proc/${entry}/cmdline`, "utf8").split("\0");
      if (args[0] && args[0].endsWith("/agy") && args.includes("acp")) pids.push(entry);
    } catch {
      // process disappeared while scanning
    }
  }
  return pids;
}

function readHead(file: string, bytes: number): string {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const read = fs.readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function newestLog(pid: string, logDir: string): { file: string; mtime: number; size: number } | null {
  let newest: string | null = null;
  let newestTime = 0;
  let newestSize = 0;
  try {
    for (const name of fs.readdirSync(logDir)) {
      if (!name.startsWith("acp-server-") || !name.endsWith(`-${pid}.log`)) continue;
      const full = path.join(logDir, name);
      const stat = fs.statSync(full);
      if (stat.mtimeMs > newestTime) {
        newest = full;
        newestTime = stat.mtimeMs;
        newestSize = stat.size;
      }
    }
  } catch {
    return null;
  }
  return newest ? { file: newest, mtime: newestTime, size: newestSize } : null;
}

function readTail(file: string, bytes: number): string {
  const stat = fs.statSync(file);
  const start = Math.max(0, stat.size - bytes);
  const length = stat.size - start;
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const read = fs.readSync(fd, buffer, 0, length, start);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function pidInfo(pid: string, logDir: string): PidInfo | null {
  const found = newestLog(pid, logDir);
  if (!found) return null;
  const newest = found.file;
  const newestTime = found.mtime;
  const newestSize = found.size;
  const cached = pidInfoCache.get(pid);
  // The account is fixed for the process lifetime; re-read until both email
  // and session uuid have been observed (startup lines flush asynchronously).
  if (
    cached &&
    ((cached.email !== null && cached.uuids.size > 0) ||
      (cached.mtime === newestTime && cached.size === newestSize))
  ) {
    return cached;
  }
  const head = readHead(newest, 512 * 1024);
  const email = /applyAuthResult: email=([^,\s]+)/.exec(head)?.[1] ?? null;
  const info: PidInfo = {
    pid,
    email,
    uuids: new Set(head.match(UUID_RE) ?? []),
    mtime: newestTime,
    size: newestSize,
  };
  pidInfoCache.set(pid, info);
  return info;
}

type SessionSignal = { email: string | null; quotaError: boolean; isolated: boolean };

function pidIsIsolated(pid: string): boolean {
  try {
    const env = fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
    return env.some((entry) => entry.startsWith("SSH_CONNECTION="));
  } catch {
    return false;
  }
}

const QUOTA_ERROR_RE = /(Individual quota reached|RESOURCE_EXHAUSTED|HTTP 429)/i;

function pidQuotaError(pid: string, logDir: string): boolean {
  const found = newestLog(pid, logDir);
  if (!found) return false;
  if (Date.now() - found.mtime > 20 * 60_000) return false;
  try {
    return QUOTA_ERROR_RE.test(readTail(found.file, 128 * 1024));
  } catch {
    return false;
  }
}

function sessionSignals(): Map<string, SessionSignal> {
  const logDir = path.join(os.homedir(), ".gemini", "antigravity-cli", "log");
  const infos = liveAgyPids()
    .map((pid) => {
      const info = pidInfo(pid, logDir);
      if (!info) return null;
      return {
        ...info,
        quotaError: pidQuotaError(pid, logDir),
        isolated: pidIsIsolated(pid),
      };
    })
    .filter((info): info is PidInfo & { quotaError: boolean; isolated: boolean } => info !== null)
    .sort((a, b) => a.mtime - b.mtime);
  const map = new Map<string, SessionSignal>();
  const index = loadSessionAccountIndex();
  let indexChanged = false;
  for (const info of infos) {
    for (const uuid of info.uuids) {
      map.set(uuid, {
        email: info.email,
        quotaError: info.quotaError,
        isolated: info.isolated,
      });
      if (info.email && index[uuid] !== info.email) {
        index[uuid] = info.email;
        indexChanged = true;
      }
    }
  }
  if (indexChanged) saveSessionAccountIndex(index);
  for (const [uuid, email] of Object.entries(index)) {
    if (!map.has(uuid)) {
      map.set(uuid, { email, quotaError: false, isolated: false });
    }
  }
  return map;
}

export type LocalActiveAgent = {
  id: string;
  status: string;
  model: string | null;
  account: string | null;
};

/**
 * Active Paseo Antigravity agents with their model and the account observed
 * from the live agy process/log (if loaded). Used by load balancing to score
 * accounts by current session load without shelling out to the Paseo CLI.
 */
export function localActiveAgents(): LocalActiveAgent[] {
  const meta = localAgentMeta();
  const signals = sessionSignals();
  const out: LocalActiveAgent[] = [];
  for (const [id, info] of meta) {
    const status = String(info.lastStatus || "").toLowerCase();
    if (status !== "running" && status !== "idle") continue;
    const persistence = (info.persistence as Record<string, unknown> | undefined) || {};
    const runtime = (info.runtimeInfo as Record<string, unknown> | undefined) || {};
    const sessionId = String(persistence.sessionId || runtime.sessionId || "");
    const uuid = sessionId.match(UUID_RE)?.[0] || null;
    const signal = uuid ? signals.get(uuid) : undefined;
    const agentConfig = (info.config as Record<string, unknown> | undefined) || {};
    out.push({
      id,
      status,
      model:
        firstString(agentConfig.model, runtime.model) ?? null,
      account: signal?.email ?? null,
    });
  }
  return out;
}

export function localAgentModel(agentId: string): string | null {
  let info = localAgentMeta().get(agentId);
  if (!info) {
    const dbMeta = readDbAgentMeta();
    if (dbMeta) {
      agentMetaCache = { at: Date.now(), meta: dbMeta };
      info = dbMeta.get(agentId);
    }
  }
  const agentConfig = (info?.config as Record<string, unknown> | undefined) || {};
  const runtime = (info?.runtimeInfo as Record<string, unknown> | undefined) || {};
  return firstString(agentConfig.model, runtime.model);
}


export function quotaErrorSignals(): Array<{ pid: string; signature: string; email: string | null }> {
  const logDir = path.join(os.homedir(), ".gemini", "antigravity-cli", "log");
  const signals: Array<{ pid: string; signature: string; email: string | null }> = [];
  for (const pid of liveAgyPids()) {
    const found = newestLog(pid, logDir);
    if (!found) continue;
    // only consider processes that produced output recently
    if (Date.now() - found.mtime > 20 * 60_000) continue;
    let text = "";
    try {
      text = readTail(found.file, 128 * 1024);
    } catch {
      continue;
    }
    const hits = text.split("\n").filter((line) => QUOTA_ERROR_RE.test(line));
    if (hits.length === 0) continue;
    const last = hits[hits.length - 1].trim();
    const info = pidInfo(pid, logDir);
    signals.push({ pid, signature: `${pid}:${last}`, email: info?.email ?? null });
  }
  return signals;
}

type InternalSessionRow = SessionRow & { isolated: boolean };

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

async function readSessionsInternal(includeClosed: boolean): Promise<InternalSessionRow[]> {
  const binary = await paseo();
  const { stdout } = await execCommand(binary, ["ls", "--json"], { timeout: 30_000 });
  let raw: Array<Record<string, unknown>> = [];
  let sessionsLoaded = false;
  try {
    const parsed = JSON.parse(stdout || "[]");
    if (Array.isArray(parsed)) {
      raw = parsed as Array<Record<string, unknown>>;
      sessionsLoaded = true;
    }
  } catch {
    raw = [];
  }
  if (sessionsLoaded) {
    pruneSessionBindings(
      new Set(raw.map((agent) => String(agent.id || "")).filter(Boolean)),
    );
  }
  const meta = localAgentMeta();
  const signalsByUuid = sessionSignals();
  const state = readState();
  const bindings = state.sessionBindings;
  const bindingSources = state.sessionBindingSources;
  const order: Record<string, number> = { running: 0, idle: 1, closed: 2 };
  const rows: InternalSessionRow[] = [];
  const pendingAccountUuids = new Map<string, string>();
  for (const agent of raw) {
    const provider = String(agent.provider || "");
    if (!provider.includes("antigravity")) continue;
    const status = String(agent.status || "").toLowerCase();
    if (status === "closed" && !includeClosed) continue;
    const id = String(agent.id || "");
    if (!id) continue;
    const info = meta.get(id) || {};
    const persistence = (info.persistence as Record<string, unknown> | undefined) || {};
    const runtime = (info.runtimeInfo as Record<string, unknown> | undefined) || {};
    const persistenceMeta = (persistence.metadata as Record<string, unknown> | undefined) || {};
    const sessionId = String(persistence.sessionId || "");
    const uuid = sessionId.match(UUID_RE)?.[0] || null;
    const signal = uuid ? signalsByUuid.get(uuid) : undefined;
    if (uuid && !signal) pendingAccountUuids.set(id, uuid);
    const agentConfig = (info.config as Record<string, unknown> | undefined) || {};
    const model =
      firstString(agentConfig.model, runtime.model, modelFromProvider(agent.provider)) ??
      null;
    rows.push({
      id,
      short: id.slice(0, 8),
      status,
      title: String(agent.name || info.title || ""),
      model,
      thinking: firstString(
        agent.thinking,
        runtime.effectiveThinkingOptionId,
        runtime.thinkingOptionId,
        agentConfig.thinkingOptionId,
        persistenceMeta.thinkingOptionId,
      ),
      cwd: String(agent.cwd || ""),
      last: toMs(info.lastActivityAt ?? info.updatedAt),
      account: signal?.email ?? null,
      boundAccount: bindings[id] ?? null,
      bindingSource: bindings[id] ? (bindingSources[id] ?? "manual") : null,
      quotaError: signal?.quotaError ?? false,
      isolated: signal?.isolated ?? false,
    });
  }
  if (pendingAccountUuids.size > 0 && pendingAccountUuids.size <= 100) {
    const found = scanRecentLogsForAccounts(
      new Set(pendingAccountUuids.values()),
    );
    if (Object.keys(found).length > 0) {
      const index = loadSessionAccountIndex();
      let changed = false;
      for (const [uuid, email] of Object.entries(found)) {
        if (index[uuid] !== email) {
          index[uuid] = email;
          changed = true;
        }
      }
      if (changed) saveSessionAccountIndex(index);
      for (const row of rows) {
        if (row.account) continue;
        const uuid = pendingAccountUuids.get(row.id);
        const email = uuid ? found[uuid] : undefined;
        if (email) row.account = email;
      }
    }
  }
  rows.sort((a, b) => {
    const byStatus = (order[a.status] ?? 9) - (order[b.status] ?? 9);
    if (byStatus !== 0) return byStatus;
    return (b.last ?? 0) - (a.last ?? 0);
  });
  return rows;
}

export async function readSessions(includeClosed: boolean): Promise<SessionRow[]> {
  const rows = await readSessionsInternal(includeClosed);
  return rows.map(({ isolated: _isolated, ...row }) => row);
}

// --------------------------------------------------------------------------
// RPC handlers
// --------------------------------------------------------------------------

export async function listAccounts(_input: RpcInput<typeof accountsListRpc>) {
  return decorateAccounts(await helper<AccountsPayload>(["snapshot"], 30_000));
}

const PLAN_PROBE_TTL_MS = 6 * 60 * 60_000;

export async function refreshAccounts(input: RpcInput<typeof accountsRefreshRpc>) {
  const payload = await helper<AccountsPayload>(
    ["refresh", input.email ?? "all"],
    240_000,
  );
  const targets = input.email
    ? [input.email]
    : payload.accounts.map((account) => account.email);
  for (const email of targets) {
    const key = email.trim().toLowerCase();
    const current = readState();
    const knownPlan = current.accountPlans[key];
    if (
      !input.refreshPlan &&
      knownPlan &&
      Date.now() - knownPlan.at < PLAN_PROBE_TTL_MS
    ) {
      continue;
    }
    try {
      const detected = await helper<{
        ok: boolean;
        tier: string | null;
        multiplier: number | null;
        error: string | null;
      }>(["plan_probe", email], 40_000);
      if (detected.ok && detected.tier) {
        const before = getAccountTuning(readState(), email).multiplier;
        const afterState = setDetectedPlan(email, detected.tier, detected.multiplier);
        const after = getAccountTuning(afterState, email).multiplier;
        if (before !== after || knownPlan?.tier !== detected.tier) {
          logAuto(
            `plan detected: ${email} ${detected.tier} -> ${after}x` +
              (before !== after ? ` (was ${before}x)` : ""),
          );
        }
      } else if (!detected.ok) {
        logAuto(`plan probe failed for ${email}: ${detected.error ?? "unknown"}`);
      }
    } catch (error) {
      logAuto(`plan probe failed for ${email}: ${String(error)}`);
    }
  }
  return decorateAccounts(payload);
}

export async function importCurrentAccount(
  _input: RpcInput<typeof accountImportCurrentRpc>,
) {
  const result = await helper<{
    ok: boolean;
    email: string | null;
    added: boolean;
    error: string | null;
  }>(["import_current"], 30_000);
  if (result.ok && result.email) {
    logAuto(
      `imported current account: ${result.email}` +
        (result.added ? " (new)" : " (updated)"),
    );
  }
  return result;
}

export async function deleteAccount(input: RpcInput<typeof accountDeleteRpc>) {
  const email = input.email.trim();
  const result = await helper<{
    ok: boolean;
    email: string;
    error: string | null;
  }>(["delete_account", email], 15_000);
  if (result.ok) {
    removeAccountState(result.email || email);
    logAuto(`account deleted: ${result.email || email}`);
  }
  return result;
}

function decorateAccounts(payload: AccountsPayload): AccountsPayload {
  const state = readState();
  return {
    ...payload,
    accounts: payload.accounts.map((account) => {
      const tuning = getAccountTuning(state, account.email);
      const plan = state.accountPlans[account.email.trim().toLowerCase()];
      return {
        ...account,
        multiplier: tuning.multiplier,
        weeklyReserve: tuning.weeklyReserve,
        priority: tuning.priority,
        planTier: plan?.tier ?? null,
      };
    }),
  };
}

export async function setAccountTuningConfig(
  input: RpcInput<typeof accountTuningSetRpc>,
) {
  const email = input.email.trim().toLowerCase();
  const state = writeAccountTuning(email, {
    weeklyReserve: input.weeklyReserve,
    priority: input.priority,
  });
  const tuning = getAccountTuning(state, email);
  logAuto(
    `account tuning: ${email} multiplier=${tuning.multiplier} weeklyReserve=${tuning.weeklyReserve} priority=${tuning.priority}`,
  );
  return {
    ok: true,
    email,
    weeklyReserve: tuning.weeklyReserve,
    priority: tuning.priority,
  };
}

export async function switchAccount(input: RpcInput<typeof accountsSwitchRpc>) {
  // Keyring write only: verifying with agy here can exceed the plugin RPC
  // timeout. The client refreshes the quota afterwards in a separate call.
  const result = await helper<{
    ok: boolean;
    current: string | null;
    five: number | null;
    weekly: number | null;
    error: string | null;
  }>(["switch_fast", input.email], 30_000);
  if (result.ok && result.current) {
    setPinnedAccount(result.current, latestCcSwitchSwitchMs());
  }
  return result;
}

export async function listSessions(input: RpcInput<typeof sessionsListRpc>) {
  return {
    sessions: await readSessions(input.includeClosed),
    externalProcesses: externalAgyProcesses(),
  };
}

export async function reloadSessions(input: RpcInput<typeof sessionsReloadRpc>) {
  const binary = await paseo();
  const resumePrompt = resolveResumePrompt(input.prompt);
  const reloaded: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of input.ids) {
    try {
      await execCommand(binary, ["agent", "reload", id], { timeout: 90_000 });
      reloaded.push(id);
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const resumed: string[] = [];
  const resumeFailed: Array<{ id: string; error: string }> = [];
  if (input.resume) {
    for (const id of reloaded) {
      try {
        await execCommand(binary, ["agent", "send", "--no-wait", id, resumePrompt], {
          timeout: 90_000,
        });
        resumed.push(id);
      } catch (error) {
        resumeFailed.push({ id, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return { reloaded, failed, resumed, resumeFailed };
}


export async function resumeAgents(ids: string[], prompt?: string) {
  const binary = await paseo();
  const resumePrompt = resolveResumePrompt(prompt);
  const resumed: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of ids) {
    try {
      await execCommand(binary, ["agent", "send", "--no-wait", id, resumePrompt], {
        timeout: 90_000,
      });
      resumed.push(id);
    } catch (error) {
      failed.push({ id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { resumed, failed };
}

export async function resumeSessions(input: RpcInput<typeof sessionsResumeRpc>) {
  return resumeAgents(input.ids, input.prompt);
}

export async function bindSession(input: RpcInput<typeof sessionsBindRpc>) {
  const email = input.email ? input.email.trim() : null;
  if (email !== null && !findAccountCredential(email)) {
    return {
      ok: false,
      id: input.id,
      boundAccount: getSessionBinding(input.id),
      reloaded: false,
      pendingReload: false,
      error: `账号 ${email} 不在 CC Switch 配置中`,
    };
  }

  setSessionBinding(input.id, email);
  logAuto(
    email
      ? `session bound: ${input.id.slice(0, 8)} -> ${email}`
      : `session unbound: ${input.id.slice(0, 8)}`,
  );

  if (input.reload === false) {
    return {
      ok: true,
      id: input.id,
      boundAccount: email,
      reloaded: false,
      pendingReload: false,
      error: null,
    };
  }

  let session: InternalSessionRow | undefined;
  try {
    const sessions = await readSessionsInternal(true);
    session = sessions.find((row) => row.id === input.id);
  } catch {
    return {
      ok: true,
      id: input.id,
      boundAccount: email,
      reloaded: false,
      pendingReload: false,
      error: null,
    };
  }

  if (!session || session.status === "closed" || session.account === null) {
    return {
      ok: true,
      id: input.id,
      boundAccount: email,
      reloaded: false,
      pendingReload: false,
      error: null,
    };
  }

  let globalTarget: string | null = readState().pinnedAccount;
  if (email === null && !globalTarget) {
    try {
      const info = await helper<{ current: string | null }>(["current_email"], 15_000);
      globalTarget = info.current;
    } catch {
      globalTarget = null;
    }
  }

  const expectedAccount = email ?? globalTarget;
  const accountMismatch =
    expectedAccount !== null && session.account !== null && session.account !== expectedAccount;
  const isolationMismatch =
    email !== null ? !session.isolated : session.isolated;
  const needsReload = accountMismatch || isolationMismatch;

  if (!needsReload) {
    return {
      ok: true,
      id: input.id,
      boundAccount: email,
      reloaded: false,
      pendingReload: false,
      error: null,
    };
  }

  // Never interrupt an active non-errored running turn; drift cleanup will reload it once idle.
  if (session.status === "running" && !session.quotaError) {
    return {
      ok: true,
      id: input.id,
      boundAccount: email,
      reloaded: false,
      pendingReload: accountMismatch,
      error: null,
    };
  }

  const outcome = await reloadSessions({ ids: [input.id], resume: false });
  if (outcome.reloaded.includes(input.id)) {
    return {
      ok: true,
      id: input.id,
      boundAccount: email,
      reloaded: true,
      pendingReload: false,
      error: null,
    };
  }
  return {
    ok: true,
    id: input.id,
    boundAccount: email,
    reloaded: false,
    pendingReload: true,
    error: outcome.failed[0]?.error ?? "重载失败",
  };
}
