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
  multiplier: z.number(),
  weeklyReserve: z.number(),
  priority: z.number(),
  planTier: z.string().nullable(),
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
  model: z.string().nullable(),
  thinking: z.string().nullable(),
  cwd: z.string(),
  last: z.number().nullable(),
  account: z.string().nullable(),
  boundAccount: z.string().nullable(),
  bindingSource: z.enum(["manual", "loadbalance"]).nullable(),
  quotaError: z.boolean(),
});

const ExternalProcessSchema = z.object({
  pid: z.string(),
  email: z.string().nullable(),
  cwd: z.string(),
  cmd: z.string(),
});

export const accountsListRpc = defineRpc({
  name: "agy.accounts.list",
  input: z.object({}),
  output: AccountsOutput,
});

export const accountsRefreshRpc = defineRpc({
  name: "agy.accounts.refresh",
  input: z.object({
    email: z.string().nullable(),
    refreshPlan: z.boolean().optional(),
  }),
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

export const accountImportCurrentRpc = defineRpc({
  name: "agy.accounts.import_current",
  input: z.object({}),
  output: z.object({
    ok: z.boolean(),
    email: z.string().nullable(),
    added: z.boolean(),
    error: z.string().nullable(),
  }),
});

export const accountDeleteRpc = defineRpc({
  name: "agy.accounts.delete",
  input: z.object({ email: z.string() }),
  output: z.object({
    ok: z.boolean(),
    email: z.string(),
    error: z.string().nullable(),
  }),
});

export const accountHistoryRpc = defineRpc({
  name: "agy.accounts.history",
  input: z.object({ email: z.string() }),
  output: z.object({
    email: z.string(),
    samples: z.array(
      z.object({
        at: z.number(),
        five: z.number().nullable(),
        weekly: z.number().nullable(),
        fiveReset: z.number().nullable(),
        weeklyReset: z.number().nullable(),
        thirdFive: z.number().nullable(),
        thirdWeekly: z.number().nullable(),
        thirdFiveReset: z.number().nullable(),
        thirdWeeklyReset: z.number().nullable(),
      }),
    ),
  }),
});

export const accountTuningSetRpc = defineRpc({
  name: "agy.accounts.tuning.set",
  input: z.object({
    email: z.string(),
    weeklyReserve: z.number().optional(),
    priority: z.number().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    email: z.string(),
    weeklyReserve: z.number(),
    priority: z.number(),
  }),
});

export const sessionsListRpc = defineRpc({
  name: "agy.sessions.list",
  input: z.object({ includeClosed: z.boolean() }),
  output: z.object({
    sessions: z.array(SessionSchema),
    externalProcesses: z.array(ExternalProcessSchema),
  }),
});

export const sessionsReloadRpc = defineRpc({
  name: "agy.sessions.reload",
  input: z.object({
    ids: z.array(z.string()),
    resume: z.boolean(),
    prompt: z.string().optional(),
  }),
  output: z.object({
    reloaded: z.array(z.string()),
    failed: z.array(z.object({ id: z.string(), error: z.string() })),
    resumed: z.array(z.string()),
    resumeFailed: z.array(z.object({ id: z.string(), error: z.string() })),
  }),
});

const AutoStatus = z.object({
  mode: z.enum(["manual", "auto", "loadbalance"]),
  guardEnabled: z.boolean(),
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
  lockEnabled: z.boolean(),
  pinnedAccount: z.string().nullable(),
  lastGuardRestore: z
    .object({
      overwrittenBy: z.string().nullable(),
      restoredTo: z.string(),
      at: z.number(),
    })
    .nullable(),
  sessionBindings: z.record(z.string(), z.string()),
});

export const modeSetRpc = defineRpc({
  name: "agy.mode.set",
  input: z.object({
    mode: z.enum(["manual", "auto", "loadbalance"]),
    guardEnabled: z.boolean().optional(),
  }),
  output: AutoStatus,
});

export const guardSetRpc = defineRpc({
  name: "agy.guard.set",
  input: z.object({
    enabled: z.boolean(),
    pinnedAccount: z.string().nullable().optional(),
  }),
  output: AutoStatus,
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
  input: z.object({ ids: z.array(z.string()), prompt: z.string().optional() }),
  output: z.object({
    resumed: z.array(z.string()),
    failed: z.array(z.object({ id: z.string(), error: z.string() })),
  }),
});

export const sessionsBindRpc = defineRpc({
  name: "agy.sessions.bind",
  input: z.object({
    id: z.string(),
    email: z.string().nullable(),
    reload: z.boolean().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    id: z.string(),
    boundAccount: z.string().nullable(),
    reloaded: z.boolean(),
    pendingReload: z.boolean(),
    error: z.string().nullable(),
  }),
});
