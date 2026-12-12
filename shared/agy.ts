import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const AccountSchema = z.object({
  email: z.string(),
  five: z.number().nullable(),
  weekly: z.number().nullable(),
  fiveReset: z.number().nullable(),
  weeklyReset: z.number().nullable(),
  thirdFive: z.number().nullable(),
  thirdWeekly: z.number().nullable(),
  thirdFiveReset: z.number().nullable(),
  thirdWeeklyReset: z.number().nullable(),
  fiveDisabled: z.boolean(),
  weeklyDisabled: z.boolean(),
  thirdFiveDisabled: z.boolean(),
  thirdWeeklyDisabled: z.boolean(),
  addedAt: z.number().nullable(),
  at: z.number().nullable(),
  fresh: z.boolean(),
});

const AccountsOutput = z.object({
  current: z.string().nullable(),
  accounts: z.array(AccountSchema),
  lastProbe: z.number().nullable(),
});

const SessionSchema = z.object({
  id: z.string(),
  short: z.string(),
  status: z.string(),
  title: z.string(),
  cwd: z.string(),
  last: z.number().nullable(),
  account: z.string().nullable(),
  quotaError: z.boolean(),
});

export const accountsListRpc = defineRpc({
  name: "agy.accounts.list",
  input: z.object({}),
  output: AccountsOutput,
});

export const accountsRefreshRpc = defineRpc({
  name: "agy.accounts.refresh",
  input: z.object({ email: z.string().nullable() }),
  output: AccountsOutput,
});

export const accountsSwitchRpc = defineRpc({
  name: "agy.accounts.switch",
  input: z.object({ email: z.string() }),
  output: z.object({
    ok: z.boolean(),
    current: z.string().nullable(),
    five: z.number().nullable(),
    weekly: z.number().nullable(),
    error: z.string().nullable(),
  }),
});

export const sessionsListRpc = defineRpc({
  name: "agy.sessions.list",
  input: z.object({ includeClosed: z.boolean() }),
  output: z.object({ sessions: z.array(SessionSchema) }),
});

export const sessionsReloadRpc = defineRpc({
  name: "agy.sessions.reload",
  input: z.object({ ids: z.array(z.string()), resume: z.boolean() }),
  output: z.object({
    reloaded: z.array(z.string()),
    failed: z.array(z.object({ id: z.string(), error: z.string() })),
    resumed: z.array(z.string()),
    resumeFailed: z.array(z.object({ id: z.string(), error: z.string() })),
  }),
});

const AutoStatus = z.object({
  enabled: z.boolean(),
  disabledAccounts: z.array(z.string()),
  updatedAt: z.number().nullable(),
  lastCheck: z.number().nullable(),
  lastEvent: z.string().nullable(),
  lastSwitch: z
    .object({
      from: z.string().nullable(),
      to: z.string(),
      at: z.number(),
    })
    .nullable(),
});

export const autoStatusRpc = defineRpc({
  name: "agy.auto.status",
  input: z.object({}),
  output: AutoStatus,
});

export const autoSetRpc = defineRpc({
  name: "agy.auto.set",
  input: z.object({ enabled: z.boolean() }),
  output: AutoStatus,
});

export const autoSetAccountRpc = defineRpc({
  name: "agy.auto.account",
  input: z.object({ email: z.string(), enabled: z.boolean() }),
  output: AutoStatus,
});

export const sessionsResumeRpc = defineRpc({
  name: "agy.sessions.resume",
  input: z.object({ ids: z.array(z.string()) }),
  output: z.object({
    resumed: z.array(z.string()),
    failed: z.array(z.object({ id: z.string(), error: z.string() })),
  }),
});
