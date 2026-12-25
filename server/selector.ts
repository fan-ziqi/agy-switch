export type QuotaWindow = {
  value: number | null;
  reset: number | null;
  disabled: boolean;
};

export type SelectorAccount = {
  email: string;
  requiresReauth: boolean;
  hasRefreshToken: boolean;
  multiplier: number;
  weeklyReserve: number;
  priority: number;
  five: QuotaWindow;
  weekly: QuotaWindow;
  thirdFive: QuotaWindow;
  thirdWeekly: QuotaWindow;
};

export type AccountSelection = {
  email: string;
  score: number;
  headroom: number;
  load: number;
  multiplier: number;
  priority: number;
  urgency: number;
};

const MIN_FIVE_HOUR_PCT = 10;
const MIN_WEEKLY_PCT = 5;

export function isThirdPartyModel(model: string | null | undefined): boolean {
  const value = (model ?? "").toLowerCase();
  return value.includes("claude") || value.includes("gpt");
}

export function windowRemaining(window: QuotaWindow, now: number): number | null {
  if (window.disabled || window.value === null) return null;
  // A reset time in the past means the quota window has rolled over even if
  // the cached usage snapshot has not been refreshed yet.
  if (window.reset !== null && window.reset <= now) return 100;
  return Math.max(0, Math.min(100, window.value));
}

export function selectBalancedAccount(
  accounts: SelectorAccount[],
  loads: Record<string, number>,
  model: string | null | undefined,
  allowedEmails: ReadonlySet<string>,
  now: number,
): AccountSelection | null {
  const thirdParty = isThirdPartyModel(model);
  let best: AccountSelection | null = null;

  for (const account of accounts) {
    const email = account.email.trim();
    const key = email.toLowerCase();
    if (!email || !allowedEmails.has(key)) continue;
    if (account.requiresReauth || !account.hasRefreshToken) continue;

    const fiveWindow = thirdParty ? account.thirdFive : account.five;
    const weeklyWindow = thirdParty ? account.thirdWeekly : account.weekly;
    const five = windowRemaining(fiveWindow, now);
    const weekly = windowRemaining(weeklyWindow, now);
    if (five === null || weekly === null) continue;
    const multiplier =
      Number.isFinite(account.multiplier) && account.multiplier > 0
        ? account.multiplier
        : 1;
    const weeklyReserve = Number.isFinite(account.weeklyReserve)
      ? Math.max(0, Math.min(100, account.weeklyReserve))
      : 0;
    const priority =
      Number.isFinite(account.priority) && account.priority > 0
        ? account.priority
        : 1;
    const geminiWeekly = windowRemaining(account.weekly, now);
    if (geminiWeekly !== null && geminiWeekly <= weeklyReserve) continue;
    if (
      five * multiplier < MIN_FIVE_HOUR_PCT ||
      weekly * multiplier < MIN_WEEKLY_PCT
    ) {
      continue;
    }

    const fiveIsBinding = five <= weekly;
    const bindingReset = fiveIsBinding ? fiveWindow.reset : weeklyWindow.reset;
    let urgency = 1;
    if (bindingReset !== null && bindingReset > now) {
      const hoursRemaining = (bindingReset - now) / 3_600_000;
      const periodHours = fiveIsBinding ? 5 : 7 * 24;
      urgency = 1 + 0.5 * Math.max(0, 1 - Math.min(1, hoursRemaining / periodHours));
    }

    const headroom = Math.min(five, weekly) * multiplier;
    const load = loads[key] ?? 0;
    const score = (headroom * priority * urgency) / (1 + load);
    const candidate: AccountSelection = {
      email,
      score,
      headroom,
      load,
      multiplier,
      priority,
      urgency,
    };

    if (
      best === null ||
      candidate.score > best.score ||
      (candidate.score === best.score && candidate.priority > best.priority) ||
      (candidate.score === best.score && candidate.headroom > best.headroom) ||
      (candidate.score === best.score &&
        candidate.headroom === best.headroom &&
        candidate.load < best.load) ||
      (candidate.score === best.score &&
        candidate.headroom === best.headroom &&
        candidate.load === best.load &&
        candidate.email.localeCompare(best.email) < 0)
    ) {
      best = candidate;
    }
  }

  return best;
}
