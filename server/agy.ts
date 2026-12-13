import { execCommand } from "@getpaseo/plugin/server";
import type { RpcInput } from "@getpaseo/plugin";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PYTHON_SOURCE } from "./agy-helper";
import { setPinnedAccount } from "./state";
import {
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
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

const LOCKED_COMMANDS = new Set([
  "snapshot",
  "refresh",
  "switch",
  "switch_fast",
  "current_email",
  "sync_cc_switch",
  "status",
  "autoswitch",
]);

export async function helper<T>(args: string[], timeout: number): Promise<T> {
  const run = () => helperUnlocked<T>(args, timeout);
  return LOCKED_COMMANDS.has(args[0]) ? withAgLock(run) : run();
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

function localAgentMeta(): Map<string, Record<string, unknown>> {
  const meta = new Map<string, Record<string, unknown>>();
  const root = path.join(os.homedir(), ".paseo", "agents");
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(root);
  } catch {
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
  return meta;
}

type SessionRow = {
  id: string;
  short: string;
  status: string;
  title: string;
  cwd: string;
  last: number | null;
  account: string | null;
  quotaError: boolean;
};

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

type PidInfo = { pid: string; email: string | null; uuids: Set<string>; mtime: number };
const pidInfoCache = new Map<string, PidInfo>();

const CC_SWITCH_LOG = path.join(os.homedir(), ".cc-switch", "logs", "cc-switch.log");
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

function newestLog(pid: string, logDir: string): { file: string; mtime: number } | null {
  let newest: string | null = null;
  let newestTime = 0;
  try {
    for (const name of fs.readdirSync(logDir)) {
      if (!name.startsWith("acp-server-") || !name.endsWith(`-${pid}.log`)) continue;
      const full = path.join(logDir, name);
      const stat = fs.statSync(full);
      if (stat.mtimeMs > newestTime) {
        newest = full;
        newestTime = stat.mtimeMs;
      }
    }
  } catch {
    return null;
  }
  return newest ? { file: newest, mtime: newestTime } : null;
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
  const cached = pidInfoCache.get(pid);
  // The account is fixed for the process lifetime; re-read only until the
  // session uuid has been observed (it can appear after the startup lines).
  if (cached && (cached.uuids.size > 0 || cached.mtime === newestTime)) return cached;
  const head = readHead(newest, 512 * 1024);
  const email = /applyAuthResult: email=([^,\s]+)/.exec(head)?.[1] ?? null;
  const info: PidInfo = {
    pid,
    email,
    uuids: new Set(head.match(UUID_RE) ?? []),
    mtime: newestTime,
  };
  pidInfoCache.set(pid, info);
  return info;
}

type SessionSignal = { email: string | null; quotaError: boolean };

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
      return { ...info, quotaError: pidQuotaError(pid, logDir) };
    })
    .filter((info): info is (PidInfo & { quotaError: boolean }) => info !== null)
    .sort((a, b) => a.mtime - b.mtime);
  const map = new Map<string, SessionSignal>();
  for (const info of infos) {
    for (const uuid of info.uuids) {
      map.set(uuid, { email: info.email, quotaError: info.quotaError });
    }
  }
  return map;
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

export async function readSessions(includeClosed: boolean): Promise<SessionRow[]> {
  const binary = await paseo();
  const { stdout } = await execCommand(binary, ["ls", "--json"], { timeout: 30_000 });
  let raw: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(stdout || "[]");
    if (Array.isArray(parsed)) raw = parsed as Array<Record<string, unknown>>;
  } catch {
    raw = [];
  }
  const meta = localAgentMeta();
  const signalsByUuid = sessionSignals();
  const order: Record<string, number> = { running: 0, idle: 1, closed: 2 };
  const rows: SessionRow[] = [];
  for (const agent of raw) {
    const provider = String(agent.provider || "");
    if (!provider.includes("antigravity")) continue;
    const status = String(agent.status || "").toLowerCase();
    if (status === "closed" && !includeClosed) continue;
    const id = String(agent.id || "");
    if (!id) continue;
    const info = meta.get(id) || {};
    const persistence = (info.persistence as Record<string, unknown> | undefined) || {};
    const sessionId = String(persistence.sessionId || "");
    const uuid = sessionId.match(UUID_RE)?.[0] || null;
    const signal = uuid ? signalsByUuid.get(uuid) : undefined;
    rows.push({
      id,
      short: id.slice(0, 8),
      status,
      title: String(agent.name || info.title || ""),
      cwd: String(agent.cwd || ""),
      last: toMs(info.lastActivityAt ?? info.updatedAt),
      account: signal?.email ?? null,
      quotaError: signal?.quotaError ?? false,
    });
  }
  rows.sort((a, b) => {
    const byStatus = (order[a.status] ?? 9) - (order[b.status] ?? 9);
    if (byStatus !== 0) return byStatus;
    return (b.last ?? 0) - (a.last ?? 0);
  });
  return rows;
}

// --------------------------------------------------------------------------
// RPC handlers
// --------------------------------------------------------------------------

export async function listAccounts(_input: RpcInput<typeof accountsListRpc>) {
  return helper<AccountsPayload>(["snapshot"], 30_000);
}

export async function refreshAccounts(input: RpcInput<typeof accountsRefreshRpc>) {
  return helper<AccountsPayload>(["refresh", input.email ?? "all"], 240_000);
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
        await execCommand(binary, ["agent", "send", "--no-wait", id, RESUME_PROMPT], {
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


export async function resumeAgents(ids: string[]) {
  const binary = await paseo();
  const resumed: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];
  for (const id of ids) {
    try {
      await execCommand(binary, ["agent", "send", "--no-wait", id, RESUME_PROMPT], {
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
  return resumeAgents(input.ids);
}
