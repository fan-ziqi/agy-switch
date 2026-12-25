import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { helper, refreshAccounts } from "./agy";
import {
  DEFAULT_REFRESH_MINUTES,
  MIN_REFRESH_MINUTES,
} from "../shared/settings";

const STATE_DIR = path.join(os.homedir(), ".local", "state", "agy-switch");
const LOG_PATH = path.join(STATE_DIR, "refresh.log");
const MIN_INTERVAL_MS = MIN_REFRESH_MINUTES * 60_000;

function log(message: string) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // logging must never break the timer
  }
}

let busy = false;
let intervalMs = DEFAULT_REFRESH_MINUTES * 60_000;
let timer: ReturnType<typeof setInterval> | null = null;
let initial: ReturnType<typeof setTimeout> | null = null;

async function refreshAll() {
  if (busy) return;
  busy = true;
  try {
    const snapshot = await helper<{ accounts: Array<{ email: string }> }>(["snapshot"], 60_000);
    let ok = 0;
    for (const account of snapshot.accounts) {
      try {
        await refreshAccounts({ email: account.email, refreshPlan: false });
        ok += 1;
      } catch (error) {
        log(`refresh ${account.email} failed: ${String(error)}`);
      }
    }
    log(
      `scheduled refresh done: ${ok}/${snapshot.accounts.length} accounts ` +
        `(every ${Math.round(intervalMs / 60_000)}m)`,
    );
  } catch (error) {
    log(`scheduled refresh failed: ${String(error)}`);
  } finally {
    busy = false;
  }
}

/**
 * Starts the quota refresh loop. `getIntervalMs` is read whenever the timer is
 * armed, so the settings screen can change the cadence without a restart.
 */
export function startScheduledRefresh(getIntervalMs: () => number) {
  const arm = () => {
    const next = Math.max(MIN_INTERVAL_MS, getIntervalMs());
    if (next === intervalMs && timer !== null) return;
    intervalMs = next;
    if (timer !== null) clearInterval(timer);
    timer = setInterval(() => {
      void refreshAll();
    }, intervalMs);
    log(`refresh interval: ${Math.round(intervalMs / 60_000)} minutes`);
  };

  initial = setTimeout(() => {
    void refreshAll();
  }, 20_000);
  arm();

  return {
    reschedule: arm,
    stop() {
      if (initial !== null) clearTimeout(initial);
      if (timer !== null) clearInterval(timer);
      initial = null;
      timer = null;
    },
  };
}
