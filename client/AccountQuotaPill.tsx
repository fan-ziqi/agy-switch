import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { accountsListRpc, sessionsListRpc } from "../shared/agy";

const SESSIONS_KEY = ["agy-switch", "sessions", false] as const;
const ACCOUNTS_KEY = ["agy-switch", "accounts"] as const;

let openAccountScreen: PluginClientContext["openScreen"] | null = null;

/** Use the client context as a fallback when a host omits `openScreen` on pills. */
export function setAccountScreenOpener(opener: PluginClientContext["openScreen"]) {
  openAccountScreen = opener;
}

function shortEmail(email: string | null, max = 8): string {
  if (!email) return "账号未知";
  const local = email.split("@")[0];
  return local.length <= max ? local : local.slice(0, max);
}

function fmtPct(value: number | null, disabled: boolean): string {
  if (disabled) return "不可用";
  if (value === null) return "—";
  return `${Math.round(value)}%`;
}

function compactPct(value: number | null, disabled: boolean): string {
  if (disabled || value === null) return "—";
  return `${Math.round(value)}`;
}

function usePillData(agentId: string) {
  const listSessions = useRpc(sessionsListRpc);
  const listAccounts = useRpc(accountsListRpc);
  const sessionsQuery = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: () => listSessions({ includeClosed: false }),
    refetchInterval: 20_000,
    staleTime: 10_000,
  });
  const accountsQuery = useQuery({
    queryKey: ACCOUNTS_KEY,
    queryFn: () => listAccounts({}),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const session = sessionsQuery.data?.sessions.find((row) => row.id === agentId) ?? null;
  const email = session?.boundAccount ?? session?.account ?? null;
  const account = email
    ? (accountsQuery.data?.accounts.find(
        (row) => row.email.toLowerCase() === email.toLowerCase(),
      ) ?? null)
    : null;
  return { session, email, account };
}

export function AccountQuotaPill({
  agentId,
  openScreen,
}: PluginComposerPillItemProps) {
  const { session, email, account } = usePillData(agentId);
  if (!session) return null;

  // Composer pills truncate at roughly 18 characters, so keep the visible
  // label short and put the full email and reset times in the popover.
  const quota = account
    ? `5h${compactPct(account.five, account.fiveDisabled)} 周${compactPct(
        account.weekly,
        account.weeklyDisabled,
      )}`
    : "额度未知";
  const label = `${shortEmail(email)} ${quota}`;
  const title = [
    email ?? "账号未知",
    session.boundAccount ? "固定绑定" : null,
    `5h 剩余 ${account ? fmtPct(account.five, account.fiveDisabled) : "未知"}`,
    `周剩余 ${account ? fmtPct(account.weekly, account.weeklyDisabled) : "未知"}`,
    session.quotaError ? "检测到额度报错" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ComposerPill
      icon={session.quotaError ? "TriangleAlert" : session.boundAccount ? "Pin" : "UserRound"}
      label={label}
      title={title}
      onPress={() => {
        if (typeof openScreen === "function") openScreen({ screenId: "main" });
        else openAccountScreen?.({ screenId: "main" });
      }}
    />
  );
}
