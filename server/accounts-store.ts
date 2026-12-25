import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const ACCOUNTS_PATH = path.join(
  os.homedir(),
  ".local",
  "state",
  "agy-switch",
  "accounts.json",
);

export const LEGACY_ACCOUNTS_PATH = path.join(
  os.homedir(),
  ".cc-switch",
  "agy_accounts.json",
);

export type StoredAccount = {
  email?: unknown;
  credential?: {
    id_token_email?: unknown;
    token?: { refresh_token?: unknown } | null;
  } | null;
  requires_reauth?: unknown;
  last_quota?: {
    tiers?: Array<{ name?: unknown; utilization?: unknown; resetsAt?: unknown }>;
  } | null;
  authenticated_at?: unknown;
  [key: string]: unknown;
};

export type AccountsDocument = {
  accounts?: Record<string, StoredAccount>;
  [key: string]: unknown;
};

export function readAccountsDocument(): AccountsDocument {
  for (const file of [ACCOUNTS_PATH, LEGACY_ACCOUNTS_PATH]) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as AccountsDocument;
      if (
        raw &&
        typeof raw === "object" &&
        raw.accounts &&
        typeof raw.accounts === "object" &&
        Object.keys(raw.accounts).length > 0
      ) {
        return raw;
      }
    } catch {
      // try the legacy file or return an empty store
    }
  }
  return {};
}
