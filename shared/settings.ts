import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Persisted plugin settings. Host-scoped: one document per Paseo daemon. */
export const agySettings = defineSettings({
  id: "agy-switch",
  scope: "host",
  version: 1,
  schema: z.object({
    refreshIntervalMinutes: z.number().int().min(5).max(1440).default(60),
    showClaudeUsage: z.boolean().default(true),
    reloadPrompt: z.string().default("继续"),
    loadBalanceAccounts: z.array(z.string()).default([]),
    accountOrder: z.array(z.string()).default([]),
  }),
});

export const DEFAULT_REFRESH_MINUTES = 60;
export const MIN_REFRESH_MINUTES = 5;
export const MAX_REFRESH_MINUTES = 1440;
