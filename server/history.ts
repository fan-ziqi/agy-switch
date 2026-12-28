import type { RpcInput } from "@getpaseo/plugin";
import * as fs from "node:fs";
import * as path from "node:path";
import { accountHistoryRpc } from "../shared/agy";
import { STATE_DIR } from "./state";

const HISTORY_PATH = path.join(STATE_DIR, "quota-history.json");

export type HistorySample = {
  at: number;
  five: number | null;
  weekly: number | null;
  fiveReset: number | null;
  weeklyReset: number | null;
  thirdFive: number | null;
  thirdWeekly: number | null;
  thirdFiveReset: number | null;
  thirdWeeklyReset: number | null;
};

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sanitizeSample(raw: unknown): HistorySample | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const at = nullableNumber(row.at);
  if (at === null) return null;
  return {
    at,
    five: nullableNumber(row.five),
    weekly: nullableNumber(row.weekly),
    fiveReset: nullableNumber(row.fiveReset),
    weeklyReset: nullableNumber(row.weeklyReset),
    thirdFive: nullableNumber(row.thirdFive),
    thirdWeekly: nullableNumber(row.thirdWeekly),
    thirdFiveReset: nullableNumber(row.thirdFiveReset),
    thirdWeeklyReset: nullableNumber(row.thirdWeeklyReset),
  };
}

export function readAccountHistory(email: string): HistorySample[] {
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8")) as {
      accounts?: Record<string, unknown>;
    };
    const accounts = raw.accounts ?? {};
    const key = Object.keys(accounts).find(
      (item) => item.trim().toLowerCase() === email.trim().toLowerCase(),
    );
    if (!key) return [];
    const rows = accounts[key];
    if (!Array.isArray(rows)) return [];
    return rows
      .map(sanitizeSample)
      .filter((sample): sample is HistorySample => sample !== null)
      .sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

export function accountHistory(input: RpcInput<typeof accountHistoryRpc>) {
  const email = input.email.trim();
  return { email, samples: readAccountHistory(email) };
}
