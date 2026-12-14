import type {
  PluginClientContext,
  PluginComposerPillItemProps,
  PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { accountsListRpc, accountsRefreshRpc, sessionsListRpc } from "../shared/agy";
import { agySettings } from "../shared/settings";

const SESSIONS_KEY = ["agy-switch", "sessions", false] as const;
const ACCOUNTS_KEY = ["agy-switch", "accounts"] as const;

let openAccountScreen: PluginClientContext["openScreen"] | null = null;

/** Fallback for hosts that omit `openScreen` on composer pill surfaces. */
export function setAccountScreenOpener(opener: PluginClientContext["openScreen"]) {
  openAccountScreen = opener;
}

function shortEmail(email: string | null, max = 8): string {
  if (!email) return "账号未知";
  const local = email.split("@")[0];
  return local.length <= max ? local : local.slice(0, max);
}

function fmtPct(value: number | null): string {
  if (value === null) return "—";
  return `${Math.round(value)}%`;
}

function compactPct(value: number | null, disabled: boolean): string {
  if (disabled || value === null) return "—";
  return `${Math.round(value)}`;
}

function fmtReset(reset: number | null): string {
  if (reset === null) return "重置时间未知";
  const ms = reset - Date.now();
  if (ms <= 0) return "已重置";
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes} 分钟后重置`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return `${hours} 小时${rest ? ` ${rest} 分` : ""}后重置`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return `${days} 天${restHours ? ` ${restHours} 小时` : ""}后重置`;
}

function fmtAgo(at: number | null): string {
  if (at === null) return "尚未刷新";
  const diff = Date.now() - at;
  if (diff < 60_000) return "刚刚刷新";
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)} 分钟前刷新`;
  if (diff < 24 * 60 * 60_000) return `${Math.floor(diff / (60 * 60_000))} 小时前刷新`;
  return `${Math.floor(diff / (24 * 60 * 60_000))} 天前刷新`;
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

  return {
    session,
    email,
    account,
    current: accountsQuery.data?.current ?? null,
  };
}

export function AccountQuotaPill({
  agentId,
  openPopover,
}: PluginComposerPillItemProps) {
  const { session, email, account } = usePillData(agentId);
  if (!session) return null;

  // Composer pills truncate at roughly 18 characters, so keep the visible
  // label short; the popover carries the full email and every quota window.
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
    `5h 剩余 ${account ? fmtPct(account.five) : "未知"}`,
    `周剩余 ${account ? fmtPct(account.weekly) : "未知"}`,
    session.quotaError ? "检测到额度报错" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ComposerPill
      icon={session.quotaError ? "TriangleAlert" : session.boundAccount ? "Pin" : "UserRound"}
      label={label}
      title={title}
      onPress={() => openPopover(AccountDetailPopover)}
    />
  );
}

function QuotaBar({
  label,
  value,
  disabled,
  reset,
  theme,
}: {
  label: string;
  value: number | null;
  disabled: boolean;
  reset: number | null;
  theme: PluginComposerPillPopoverProps["theme"];
}) {
  const remaining = value === null ? 0 : Math.max(0, Math.min(100, value));
  const color = disabled
    ? theme.colors.foregroundMuted
    : remaining <= 10
      ? theme.colors.statusDanger
      : remaining <= 30
        ? theme.colors.statusWarning
        : theme.colors.accent;

  return (
    <View style={{ gap: 5 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
          {label}
        </Text>
        <Text
          style={{
            color: disabled ? theme.colors.foregroundMuted : color,
            fontSize: 12,
            fontWeight: "700",
          }}
        >
          {disabled ? "不可用" : value === null ? "—" : `剩余 ${Math.round(value)}%`}
        </Text>
      </View>
      <View
        style={{
          height: 7,
          borderRadius: 999,
          backgroundColor: theme.colors.surface2,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            width: `${remaining}%`,
            height: "100%",
            borderRadius: 999,
            backgroundColor: color,
            opacity: disabled ? 0.3 : 1,
          }}
        />
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
        {disabled ? "该窗口当前不可用" : fmtReset(reset)}
      </Text>
    </View>
  );
}

export function AccountDetailPopover({
  agentId,
  theme,
  layout,
  openScreen,
}: PluginComposerPillPopoverProps) {
  const { session, email, account, current } = usePillData(agentId);
  const settings = useSettings(agySettings);
  const showClaudeUsage =
    settings.status === "ready" ? settings.values.showClaudeUsage : true;
  const refreshAccount = useRpc(accountsRefreshRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const refreshMutation = useMutation({
    mutationFn: (target: string) => refreshAccount({ email: target }),
    onSuccess: (data) => {
      queryClient.setQueryData(ACCOUNTS_KEY, data);
      toast.show("额度已刷新", { variant: "success" });
    },
    onError: (error) => toast.error(`刷新失败：${String(error)}`),
  });

  const navigate = (input: Parameters<NonNullable<typeof openScreen>>[0]) => {
    if (typeof openScreen === "function") openScreen(input);
    else openAccountScreen?.(input);
  };

  if (!session) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          这不是 Antigravity 会话。
        </Text>
      </View>
    );
  }

  const source = session.boundAccount
    ? "固定绑定"
    : session.account
      ? "会话账号"
      : "会话账号未识别";
  const mismatch =
    session.boundAccount && session.account && session.boundAccount !== session.account;

  return (
    <ScrollView
      style={{ maxHeight: 420 }}
      contentContainerStyle={{ padding: layout.compact ? 14 : 16, gap: 12 }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text
            style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }}
            numberOfLines={2}
          >
            {email ?? "账号未知"}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {source}
            {mismatch ? ` · 日志显示 ${session.account}` : ""}
            {session.quotaError ? " · 检测到额度报错" : ""}
            {account ? ` · ${fmtAgo(account.at)}` : ""}
          </Text>
          {!email && current ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              当前全局登录：{current}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={email ? `刷新 ${email} 的额度` : "刷新额度"}
          disabled={!email || refreshMutation.isPending}
          onPress={() => {
            if (email) refreshMutation.mutate(email);
          }}
          style={({ pressed }) => ({
            width: 30,
            height: 30,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.colors.surface2,
            opacity: !email ? 0.4 : refreshMutation.isPending ? 0.6 : pressed ? 0.7 : 1,
          })}
        >
          {refreshMutation.isPending ? (
            <ActivityIndicator size="small" color={theme.colors.foreground} />
          ) : (
            <Icon name="RotateCw" size={15} color={theme.colors.foreground} />
          )}
        </Pressable>
      </View>

      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 10,
          padding: 12,
          gap: 12,
        }}
      >
        <QuotaBar
          label="Gemini 5 小时"
          value={account?.five ?? null}
          disabled={account?.fiveDisabled ?? false}
          reset={account?.fiveReset ?? null}
          theme={theme}
        />
        <QuotaBar
          label="Gemini 每周"
          value={account?.weekly ?? null}
          disabled={account?.weeklyDisabled ?? false}
          reset={account?.weeklyReset ?? null}
          theme={theme}
        />
        {showClaudeUsage ? (
          <>
            <QuotaBar
              label="Claude/GPT 5 小时"
              value={account?.thirdFive ?? null}
              disabled={account?.thirdFiveDisabled ?? false}
              reset={account?.thirdFiveReset ?? null}
              theme={theme}
            />
            <QuotaBar
              label="Claude/GPT 每周"
              value={account?.thirdWeekly ?? null}
              disabled={account?.thirdWeeklyDisabled ?? false}
              reset={account?.thirdWeeklyReset ?? null}
              theme={theme}
            />
          </>
        ) : null}
      </View>

      {!account ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          这个账号还没有额度数据，可在账号面板刷新后再看。
        </Text>
      ) : null}

      <View style={{ flexDirection: "row", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="为当前会话固定账号"
          onPress={() =>
            navigate({ screenId: "main", params: { bindAgentId: agentId } })
          }
          style={({ pressed }) => ({
            flex: 1,
            alignItems: "center",
            backgroundColor: theme.colors.accent,
            borderRadius: 8,
            paddingVertical: 8,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text
            style={{
              color: theme.colors.accentForeground,
              fontSize: 12,
              fontWeight: "700",
            }}
          >
            固定账号
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="打开 Antigravity 账号面板"
          onPress={() => navigate({ screenId: "main" })}
          style={({ pressed }) => ({
            flex: 1,
            alignItems: "center",
            backgroundColor: theme.colors.surface2,
            borderRadius: 8,
            paddingVertical: 8,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>账号面板</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
