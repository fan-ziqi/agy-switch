import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { helper } from "./agy";

const STATE_DIR = path.join(os.homedir(), ".local", "state", "agy-switch");
const LOG_PATH = path.join(STATE_DIR, "refresh.log");
const INTERVAL_MS = 60 * 60_000;

function log(message: string) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LOG_PATH, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // logging must never break the timer
  }
}

let busy = false;

async function refreshAll() {
  if (busy) return;
  busy = true;
  try {
    const snapshot = await helper<{ accounts: Array<{ email: string }> }>(["snapshot"], 60_000);
    let ok = 0;
    for (const account of snapshot.accounts) {
      try {
        await helper(["refresh", account.email], 120_000);
        ok += 1;
      } catch (error) {
        log(`refresh ${account.email} failed: ${String(error)}`);
      }
    }
    log(`hourly refresh done: ${ok}/${snapshot.accounts.length} accounts`);
  } catch (error) {
    log(`hourly refresh failed: ${String(error)}`);
  } finally {
    busy = false;
  }
}

export function startHourlyRefresh() {
  // first pass shortly after the plugin starts, then every hour
  const initial = setTimeout(() => {
    void refreshAll();
  }, 20_000);
  const timer = setInterval(() => {
    void refreshAll();
  }, INTERVAL_MS);
  return () => {
    clearTimeout(initial);
    clearInterval(timer);
  };
}
