export type UsageTone = "default" | "ok" | "warning" | "danger";

export const FIVE_HOUR_MS = 5 * 60 * 60 * 1000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function usagePaceTone(input: {
  remainingPct: number | null;
  resetsAt: number | null;
  sampledAt: number | null;
  durationMs: number;
  now: number;
}): UsageTone {
  const { remainingPct, resetsAt, sampledAt, durationMs, now } = input;
  if (remainingPct === null || !Number.isFinite(remainingPct)) return "default";
  const remaining = Math.max(0, Math.min(100, remainingPct));
  if (remaining <= 0) return "danger";
  if (sampledAt === null || !Number.isFinite(sampledAt)) return "default";
  if (resetsAt === null || !Number.isFinite(resetsAt) || resetsAt <= now) {
    return "default";
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "default";

  const used = 100 - remaining;
  const elapsed = sampledAt - (resetsAt - durationMs);
  if (
    sampledAt >= resetsAt ||
    elapsed < Math.max(60_000, durationMs * 0.01)
  ) {
    return "default";
  }

  const projectedAtReset = (used / elapsed) * durationMs;
  if (projectedAtReset > 100) return "danger";
  const remainingAtReset = 100 - projectedAtReset;
  return remainingAtReset <= 10 ? "warning" : "ok";
}
