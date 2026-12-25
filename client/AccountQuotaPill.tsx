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
import { useT, type Translate } from "./messages";
import { FIVE_HOUR_MS, WEEK_MS, usagePaceTone } from "./usage-pace";

const SESSIONS_KEY = ["agy-switch", "sessions", false] as const;
const ACCOUNTS_KEY = ["agy-switch", "accounts"] as const;

let openAccountScreen: PluginClientContext["openScreen"] | null = null;

/** Fallback for hosts that omit `openScreen` on composer pill surfaces. */
export function setAccountScreenOpener(opener: PluginClientContext["openScreen"]) {
  openAccountScreen = opener;
}

function shortEmail(email: string | null, max = 8, t: Translate): string {
  if (!email) return t("common.unknownAccount");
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

function fmtReset(reset: number | null, t: Translate): string {
  if (reset === null) return t("pill.resetUnknown");
  const ms = reset - Date.now();
  if (ms <= 0) return t("common.reset");
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return t("pill.resetMinutes", { minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) {
    return rest
      ? t("pill.resetHoursMinutes", { hours, minutes: rest })
      : t("pill.resetHours", { hours });
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours
    ? t("pill.resetDaysHours", { days, hours: restHours })
    : t("pill.resetDays", { days });
}

function fmtAgo(at: number | null, t: Translate): string {
  if (at === null) return t("pill.agoNever");
  const diff = Date.now() - at;
  if (diff < 60_000) return t("pill.agoJustNow");
  if (diff < 60 * 60_000) {
    return t("pill.agoMinutes", { count: Math.floor(diff / 60_000) });
  }
  if (diff < 24 * 60 * 60_000) {
    return t("pill.agoHours", { count: Math.floor(diff / (60 * 60_000)) });
  }
  return t("pill.agoDays", { count: Math.floor(diff / (24 * 60 * 60_000)) });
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
  const { t } = useT();
  const { session, email, account } = usePillData(agentId);
  if (!session) return null;

  // Composer pills truncate at roughly 18 characters, so keep the visible
  // label short; the popover carries the full email and every quota window.
  const quota = account
    ? t("pill.compactQuota", {
        five: compactPct(account.five, account.fiveDisabled),
        weekly: compactPct(account.weekly, account.weeklyDisabled),
      })
    : t("pill.quotaUnknown");
  const label = `${shortEmail(email, 8, t)} ${quota}`;
  const title = [
    email ?? t("common.unknownAccount"),
    session.boundAccount ? t("pill.fixedBind") : null,
    t("pill.remaining5h", {
      value: account ? fmtPct(account.five) : t("common.unknown"),
    }),
    t("pill.remainingWeekly", {
      value: account ? fmtPct(account.weekly) : t("common.unknown"),
    }),
    session.quotaError ? t("pill.quotaError") : null,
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
  sampledAt,
  durationMs,
  theme,
}: {
  label: string;
  value: number | null;
  disabled: boolean;
  reset: number | null;
  sampledAt: number | null;
  durationMs: number;
  theme: PluginComposerPillPopoverProps["theme"];
}) {
  const { t } = useT();
  const remaining = value === null ? 0 : Math.max(0, Math.min(100, value));
  const tone = disabled
    ? "default"
    : usagePaceTone({
        remainingPct: value,
        resetsAt: reset,
        sampledAt,
        durationMs,
        now: Date.now(),
      });
  const color = disabled
    ? theme.colors.foregroundMuted
    : tone === "danger"
      ? theme.colors.statusDanger
      : tone === "warning"
        ? theme.colors.statusWarning
        : tone === "ok"
          ? theme.colors.statusSuccess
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
          {disabled
            ? t("common.unavailable")
            : value === null
              ? "—"
              : t("pill.remaining", { value: Math.round(value) })}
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
        {disabled ? t("pill.windowUnavailable") : fmtReset(reset, t)}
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
  const { t } = useT();
  const { session, email, account, current } = usePillData(agentId);
  const settings = useSettings(agySettings);
  const showClaudeUsage =
    settings.status === "ready" ? settings.values.showClaudeUsage : true;
  const refreshAccount = useRpc(accountsRefreshRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const refreshMutation = useMutation({
    mutationFn: (target: string) => refreshAccount({ email: target, refreshPlan: true }),
    onSuccess: (data) => {
      queryClient.setQueryData(ACCOUNTS_KEY, data);
      toast.show(t("pill.refreshed"), { variant: "success" });
    },
    onError: (error) => toast.error(t("toast.refreshFailed", { error: String(error) })),
  });

  const navigate = (input: Parameters<NonNullable<typeof openScreen>>[0]) => {
    if (typeof openScreen === "function") openScreen(input);
    else openAccountScreen?.(input);
  };

  if (!session) {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          {t("pill.notAntigravity")}
        </Text>
      </View>
    );
  }

  const source = session.boundAccount
    ? t("pill.sourcePinned")
    : session.account
      ? t("pill.sourceSession")
      : t("pill.sourceUnknown");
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
            {email ?? t("common.unknownAccount")}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {source}
            {mismatch ? t("pill.logShows", { account: session.account }) : ""}
            {session.quotaError ? t("pill.quotaErrorSuffix") : ""}
            {account ? ` · ${fmtAgo(account.at, t)}` : ""}
          </Text>
          {!email && current ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {t("pill.currentGlobal", { account: current })}
            </Text>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            email
              ? t("pill.refreshA11yEmail", { email })
              : t("pill.refreshA11y")
          }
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
          label={t("pill.gemini5h")}
          value={account?.five ?? null}
          disabled={account?.fiveDisabled ?? false}
          reset={account?.fiveReset ?? null}
          sampledAt={account?.at ?? null}
          durationMs={FIVE_HOUR_MS}
          theme={theme}
        />
        <QuotaBar
          label={t("pill.geminiWeekly")}
          value={account?.weekly ?? null}
          disabled={account?.weeklyDisabled ?? false}
          reset={account?.weeklyReset ?? null}
          sampledAt={account?.at ?? null}
          durationMs={WEEK_MS}
          theme={theme}
        />
        {showClaudeUsage ? (
          <>
            <QuotaBar
              label={t("pill.claude5h")}
              value={account?.thirdFive ?? null}
              disabled={account?.thirdFiveDisabled ?? false}
              reset={account?.thirdFiveReset ?? null}
              sampledAt={account?.at ?? null}
              durationMs={FIVE_HOUR_MS}
              theme={theme}
            />
            <QuotaBar
              label={t("pill.claudeWeekly")}
              value={account?.thirdWeekly ?? null}
              disabled={account?.thirdWeeklyDisabled ?? false}
              reset={account?.thirdWeeklyReset ?? null}
              sampledAt={account?.at ?? null}
              durationMs={WEEK_MS}
              theme={theme}
            />
          </>
        ) : null}
      </View>

      {!account ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          {t("pill.noData")}
        </Text>
      ) : null}

      <View style={{ flexDirection: "row", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pill.pinCurrentA11y")}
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
            {t("pill.pinAccount")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("pill.openPanelA11y")}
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
          <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
            {t("pill.accountPanel")}
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
