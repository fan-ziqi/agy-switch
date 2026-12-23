import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
  autoSetAccountRpc,
  autoSetRpc,
  autoStatusRpc,
  guardSetRpc,
  sessionsBindRpc,
  sessionsListRpc,
  sessionsReloadRpc,
  sessionsResumeRpc,
} from "../shared/agy";
import { agySettings } from "../shared/settings";

const REFRESH_PRESETS = [15, 30, 60, 120, 240];

function fmtPct(value: number | null): string {
  return value === null || value === undefined ? "?" : `${Math.round(value)}%`;
}

function fmtClock(ms: number | null): string {
  if (!ms) return "-";
  const d = new Date(ms);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === now.toDateString()
    ? clock
    : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock}`;
}

function fmtCompact(ms: number | null): string {
  if (!ms) return "";
  const diff = ms - Date.now();
  if (diff <= 0) return "";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d${hours % 24}h`;
}

function fmtAgo(ms: number | null): string {
  if (!ms) return "-";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "刚刚";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function fmtAdded(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日添加`;
}

function baseName(p: string): string {
  const parts = p.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "-";
}

function initialOf(email: string | null): string {
  return (email || "?").slice(0, 1).toUpperCase();
}

function QuotaBar({
  value,
  color,
  track,
  height,
}: {
  value: number | null;
  color: string;
  track: string;
  height: number;
}) {
  const width = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: track, overflow: "hidden" }}>
      <View style={{ height, width: `${width}%`, backgroundColor: color, borderRadius: height / 2 }} />
    </View>
  );
}

function QuotaTile({
  label,
  value,
  reset,
  disabled,
  theme,
  columns = 2,
}: {
  label: string;
  value: number | null;
  reset: number | null;
  disabled: boolean;
  theme: PluginScreenProps["theme"];
  columns?: number;
}) {
  const expired = !disabled && reset !== null && reset <= Date.now();
  const empty = !disabled && !expired && value !== null && value <= 0;
  const color = disabled || expired
    ? theme.colors.foregroundMuted
    : empty || (value !== null && value <= 10)
      ? theme.colors.statusDanger
      : value !== null && value <= 30
        ? theme.colors.statusWarning
        : theme.colors.accent;
  const hint = disabled
    ? "不可用"
    : expired
      ? "已重置"
      : reset === null
        ? "—"
        : `${fmtClock(reset)} · ${fmtCompact(reset)}`;

  return (
    <View
      style={{
        flexBasis: columns >= 4 ? "22%" : "47%",
        flexGrow: 1,
        minWidth: columns >= 4 ? 88 : 130,
        gap: 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text
          style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "500" }}
          numberOfLines={1}
        >
          {label}
        </Text>
        <Text
          style={{
            color,
            fontSize: 12,
            fontWeight: "600",
            fontVariant: ["tabular-nums"],
          }}
        >
          {disabled || expired || value === null ? "—" : `${Math.round(value)}%`}
        </Text>
      </View>
      <QuotaBar
        value={disabled || expired ? 0 : value}
        color={color}
        track={theme.colors.surface2}
        height={4}
      />
      <Text
        style={{ color: theme.colors.foregroundMuted, fontSize: 9.5 }}
        numberOfLines={1}
      >
        {hint}
      </Text>
    </View>
  );
}

function StatTile({
  label,
  value,
  color,
  theme,
}: {
  label: string;
  value: number;
  color: string;
  theme: PluginScreenProps["theme"];
}) {
  return (
    <View
      style={{
        flexGrow: 1,
        flexBasis: "18%",
        minWidth: 88,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 10,
        gap: 2,
      }}
    >
      <Text
        style={{
          color,
          fontSize: 18,
          fontWeight: "600",
          fontVariant: ["tabular-nums"],
        }}
      >
        {value}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{label}</Text>
    </View>
  );
}

function Toggle({
  checked,
  onChange,
  disabled,
  onColor,
  offColor,
  knobOn,
  knobOff,
  width = 44,
  height = 24,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  onColor: string;
  offColor: string;
  knobOn: string;
  knobOff: string;
  width?: number;
  height?: number;
}) {
  const knob = height - 4;
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked }}
      disabled={disabled}
      onPress={onChange}
      style={{
        width,
        height,
        borderRadius: height / 2,
        padding: 2,
        justifyContent: "center",
        backgroundColor: checked ? onColor : offColor,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <View
        style={{
          width: knob,
          height: knob,
          borderRadius: knob / 2,
          backgroundColor: checked ? knobOn : knobOff,
          alignSelf: checked ? "flex-end" : "flex-start",
        }}
      />
    </Pressable>
  );
}

function IconButton({
  icon,
  label,
  onPress,
  disabled,
  color,
  background,
  size = 32,
}: {
  icon: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  color: string;
  background: string;
  size?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: background,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={size * 0.5} color={color} />
    </Pressable>
  );
}

export function AgySwitchScreen({ theme, layout, params }: PluginScreenProps) {
  const listAccounts = useRpc(accountsListRpc);
  const refreshAccounts = useRpc(accountsRefreshRpc);
  const switchAccount = useRpc(accountsSwitchRpc);
  const listSessions = useRpc(sessionsListRpc);
  const reloadSessions = useRpc(sessionsReloadRpc);
  const resumeSessions = useRpc(sessionsResumeRpc);
  const bindSession = useRpc(sessionsBindRpc);
  const getAutoStatus = useRpc(autoStatusRpc);
  const setAutoEnabled = useRpc(autoSetRpc);
  const setAutoAccount = useRpc(autoSetAccountRpc);
  const setGuard = useRpc(guardSetRpc);
  const queryClient = useQueryClient();
  const toast = useToast();

  const [showClosed, setShowClosed] = useState(false);
  const [showControlInfo, setShowControlInfo] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [resume, setResume] = useState(true);
  const [bindingSessionId, setBindingSessionId] = useState<string | null>(
    params.bindAgentId ?? null,
  );

  useEffect(() => {
    if (params.bindAgentId) {
      setBindingSessionId(params.bindAgentId);
    }
  }, [params.bindAgentId]);

  const accountsQuery = useQuery({
    queryKey: ["agy-switch", "accounts"],
    queryFn: () => listAccounts({}),
    refetchInterval: 30000,
  });
  const sessionsQuery = useQuery({
    queryKey: ["agy-switch", "sessions", showClosed],
    queryFn: () => listSessions({ includeClosed: showClosed }),
    refetchInterval: 15000,
  });
  const autoQuery = useQuery({
    queryKey: ["agy-switch", "auto"],
    queryFn: () => getAutoStatus({}),
    refetchInterval: 10000,
  });
  const settings = useSettings(agySettings);
  const refreshMinutes =
    settings.status === "ready" ? settings.values.refreshIntervalMinutes : 60;
  const showClaudeUsage =
    settings.status === "ready" ? settings.values.showClaudeUsage : true;
  const loadBalanceEnabled =
    settings.status === "ready" ? settings.values.loadBalanceEnabled : false;
  const loadBalanceAccounts =
    settings.status === "ready" ? settings.values.loadBalanceAccounts : [];
  const saveInterval = (minutes: number) => {
    if (settings.status !== "ready" || settings.saving) return;
    void settings
      .save({ ...settings.values, refreshIntervalMinutes: minutes }, settings.revision)
      .then((ok) => {
        if (ok) {
          toast.show(`自动刷新间隔已设为 ${minutes} 分钟`, { variant: "success" });
        } else {
          toast.error(settings.saveError ?? "刷新间隔保存失败");
        }
      });
  };
  const saveShowClaudeUsage = (value: boolean) => {
    if (settings.status !== "ready" || settings.saving) return;
    void settings
      .save({ ...settings.values, showClaudeUsage: value }, settings.revision)
      .then((ok) => {
        if (ok) {
          toast.show(value ? "已显示 Claude 用量" : "已隐藏 Claude 用量", {
            variant: "success",
          });
        } else {
          toast.error(settings.saveError ?? "Claude 用量开关保存失败");
        }
      });
  };
  const saveLoadBalance = (patch: {
    loadBalanceEnabled?: boolean;
    loadBalanceAccounts?: string[];
  }) => {
    if (settings.status !== "ready" || settings.saving) return;
    const nextEnabled = patch.loadBalanceEnabled ?? settings.values.loadBalanceEnabled;
    let nextAccounts = patch.loadBalanceAccounts ?? settings.values.loadBalanceAccounts;
    if (
      nextEnabled &&
      nextAccounts.length === 0 &&
      patch.loadBalanceEnabled === true
    ) {
      nextAccounts = (accountsQuery.data?.accounts ?? []).map((account) => account.email);
    }
    void settings
      .save(
        {
          ...settings.values,
          loadBalanceEnabled: nextEnabled,
          loadBalanceAccounts: nextAccounts,
        },
        settings.revision,
      )
      .then((ok) => {
        if (ok) {
          toast.show(
            nextEnabled
              ? `已开启负载均衡（${nextAccounts.length} 个账号）`
              : "已关闭负载均衡",
            { variant: "success" },
          );
        } else {
          toast.error(settings.saveError ?? "负载均衡设置保存失败");
        }
      });
  };
  const toggleLoadBalanceAccount = (email: string) => {
    if (settings.status !== "ready" || settings.saving) return;
    const key = email.toLowerCase();
    const exists = settings.values.loadBalanceAccounts.some(
      (item) => item.toLowerCase() === key,
    );
    const next = exists
      ? settings.values.loadBalanceAccounts.filter((item) => item.toLowerCase() !== key)
      : [...settings.values.loadBalanceAccounts, email];
    saveLoadBalance({ loadBalanceAccounts: next });
  };

  const refreshMutation = useMutation({
    mutationFn: async (email: string | null) => {
      if (email) return refreshAccounts({ email });
      const emails = (accountsQuery.data?.accounts ?? []).map((account) => account.email);
      let data = await listAccounts({});
      for (const target of emails) {
        data = await refreshAccounts({ email: target });
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "accounts"], data);
      toast.show("额度已刷新", { variant: "success" });
    },
    onError: (error) => toast.error(`刷新失败：${String(error)}`),
  });

  const switchMutation = useMutation({
    mutationFn: async (email: string) => {
      // keyring write returns fast; quota check and reload happen in separate
      // RPCs so none of them can exceed the plugin RPC timeout on its own
      const result = await switchAccount({ email });
      let quotaFive: number | null = null;
      let reloadedIds: string[] = [];
      let resumed = 0;
      let runningStale = 0;
      let quotaFailed = false;
      if (result.ok) {
        try {
          const data = await refreshAccounts({ email });
          queryClient.setQueryData(["agy-switch", "accounts"], data);
          quotaFive = data.accounts.find((account) => account.email === email)?.five ?? null;
        } catch {
          quotaFailed = true;
        }
        let resumeIds: string[] = [];
        try {
          const rows = await listSessions({ includeClosed: false });
          const staleRows = rows.sessions.filter(
            (session) =>
              !session.boundAccount &&
              session.account !== null &&
              session.account !== result.current,
          );
          // Reload both quota-errored sessions and idle sessions on the old
          // account so idle agy acp processes cannot overwrite the keyring on
          // their next token refresh. Active non-errored running turns are left
          // untouched and will be reloaded once idle.
          const reloadTargets = staleRows.filter(
            (session) => session.quotaError || session.status === "idle",
          );
          const quotaTargetIds = new Set(
            staleRows.filter((session) => session.quotaError).map((session) => session.id),
          );
          runningStale = staleRows.filter(
            (session) => !session.quotaError && session.status === "running",
          ).length;
          for (let i = 0; i < reloadTargets.length; i += 2) {
            const outcome = await reloadSessions({
              ids: reloadTargets.slice(i, i + 2).map((session) => session.id),
              resume: false,
            });
            reloadedIds.push(...outcome.reloaded);
          }
          resumeIds = reloadedIds.filter((id) => quotaTargetIds.has(id));
        } catch {
          // the switch itself succeeded; reload can be retried manually
        }
        try {
          for (let i = 0; i < resumeIds.length; i += 3) {
            const outcome = await resumeSessions({ ids: resumeIds.slice(i, i + 3) });
            resumed += outcome.resumed.length;
          }
        } catch {
          // reload succeeded but resume failed; the user can retry from the list
        }
      }
      return { result, quotaFive, quotaFailed, reloaded: reloadedIds.length, resumed, runningStale };
    },
    onSuccess: ({ result, quotaFive, quotaFailed, reloaded, resumed, runningStale }) => {
      if (result.ok) {
        queryClient.invalidateQueries({ queryKey: ["agy-switch", "accounts"] });
        queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
        queryClient.invalidateQueries({ queryKey: ["agy-switch", "auto"] });
        const quota = quotaFive !== null ? ` · 5h ${Math.round(quotaFive)}%` : "";
        const reload = reloaded > 0 ? `，重载 ${reloaded}` : "";
        const resumeText = resumed > 0 ? `，继续 ${resumed}` : "";
        const staleHint =
          runningStale > 0 ? `（另有 ${runningStale} 个运行中旧账号会话，空闲后将自动重载）` : "";
        const warn = quotaFailed ? "（额度校验超时，可手动刷新）" : "";
        toast.show(`已切换：${result.current}${quota}${reload}${resumeText}${staleHint}${warn}`, {
          variant: quotaFailed ? "warning" : "success",
        });
      } else {
        toast.error(`切换失败：${result.error ?? "unknown"}`);
      }
    },
    onError: (error) => toast.error(`切换失败：${String(error)}`),
  });

  const autoMutation = useMutation({
    mutationFn: (enabled: boolean) => setAutoEnabled({ enabled }),
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "auto"], data);
      toast.show(data.enabled ? "已开启自动切号" : "已关闭自动切号", { variant: "success" });
    },
    onError: (error) => toast.error(`切换失败：${String(error)}`),
  });

  const autoAccountMutation = useMutation({
    mutationFn: (input: { email: string; enabled: boolean }) => setAutoAccount(input),
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "auto"], data);
      toast.show("自动切号候选已更新", { variant: "success" });
    },
    onError: (error) => toast.error(`更新失败：${String(error)}`),
  });

  const guardMutation = useMutation({
    mutationFn: (input: { enabled: boolean; pinnedAccount?: string | null }) => setGuard(input),
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "auto"], data);
      toast.show(
        data.lockEnabled
          ? `已开启账号锁定${data.pinnedAccount ? `（${data.pinnedAccount}）` : ""}`
          : "已关闭账号锁定",
        { variant: "success" },
      );
    },
    onError: (error) => toast.error(`更新锁定失败：${String(error)}`),
  });

  const reloadMutation = useMutation({
    mutationFn: async (payload: { ids: string[]; resume: boolean }) => {
      const aggregate = {
        reloaded: [] as string[],
        failed: [] as Array<{ id: string; error: string }>,
        resumed: [] as string[],
        resumeFailed: [] as Array<{ id: string; error: string }>,
      };
      // small batches keep every RPC below the daemon's 30s plugin timeout
      for (let i = 0; i < payload.ids.length; i += 2) {
        try {
          const outcome = await reloadSessions({
            ids: payload.ids.slice(i, i + 2),
            resume: payload.resume,
          });
          aggregate.reloaded.push(...outcome.reloaded);
          aggregate.failed.push(...outcome.failed);
          aggregate.resumed.push(...outcome.resumed);
          aggregate.resumeFailed.push(...outcome.resumeFailed);
        } catch (error) {
          for (const id of payload.ids.slice(i, i + 2)) {
            aggregate.failed.push({ id, error: String(error) });
          }
        }
      }
      return aggregate;
    },
    onSuccess: (result) => {
      const parts = [`重载 ${result.reloaded.length}/${result.reloaded.length + result.failed.length}`];
      if (result.resumed.length) parts.push(`继续 ${result.resumed.length}`);
      const failures = result.failed.length + result.resumeFailed.length;
      if (failures) parts.push(`失败 ${failures}`);
      const text = parts.join(" · ");
      if (failures) toast.show(text, { variant: "warning" });
      else toast.show(text, { variant: "success" });
      setSelected(new Set());
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
    },
    onError: (error) => toast.error(`重载失败：${String(error)}`),
  });

  const bindMutation = useMutation({
    mutationFn: (input: { id: string; email: string | null }) =>
      bindSession({ id: input.id, email: input.email, reload: true }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "auto"] });
      if (!result.ok) {
        toast.error(`绑定失败：${result.error ?? "unknown"}`);
        return;
      }
      setBindingSessionId(null);
      if (result.error) {
        toast.show(
          result.boundAccount
            ? `已固定到 ${result.boundAccount}，但重载失败：${result.error}`
            : `已取消固定，但重载失败：${result.error}`,
          { variant: "warning" },
        );
        return;
      }
      if (result.boundAccount) {
        if (result.reloaded) {
          toast.show(`已固定到 ${result.boundAccount} 并重载会话`, { variant: "success" });
        } else if (result.pendingReload) {
          toast.show(`已固定到 ${result.boundAccount}（会话运行中，空闲后将自动重载）`, {
            variant: "success",
          });
        } else {
          toast.show(`已固定到 ${result.boundAccount}`, { variant: "success" });
        }
      } else if (result.reloaded) {
        toast.show("已取消固定并重载回全局账号", { variant: "success" });
      } else if (result.pendingReload) {
        toast.show("已取消固定（会话运行中，空闲后将自动切回全局账号）", {
          variant: "success",
        });
      } else {
        toast.show("已取消固定，恢复跟随全局账号", { variant: "success" });
      }
    },
    onError: (error) => toast.error(`绑定失败：${String(error)}`),
  });

  const styles = useMemo(
    () => ({
      screen: { flex: 1, backgroundColor: theme.colors.surface0 },
      content: { padding: layout.compact ? 14 : 28, paddingBottom: 32 },
      inner: { width: "100%" as const, maxWidth: 1180, alignSelf: "center" as const, gap: 16 },
      header: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 20,
      },
      headerActions: {
        flexDirection: layout.compact ? ("column" as const) : ("row" as const),
        alignItems: layout.compact ? ("flex-start" as const) : ("center" as const),
        gap: 10,
      },
      refreshControl: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
      segment: {
        flexDirection: "row" as const,
        backgroundColor: theme.colors.surface2,
        borderRadius: 9,
        padding: 2,
        gap: 1,
      },
      segmentItem: {
        borderRadius: 7,
        paddingHorizontal: 9,
        paddingVertical: 5,
      },
      segmentItemActive: {
        backgroundColor: theme.colors.surface1,
      },
      segmentText: {
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        fontWeight: "500" as const,
      },
      segmentTextActive: {
        color: theme.colors.foreground,
        fontWeight: "600" as const,
      },
      eyebrow: {
        color: theme.colors.foregroundMuted,
        fontSize: 10,
        letterSpacing: 1.6,
        fontWeight: "600" as const,
      },
      title: {
        color: theme.colors.foreground,
        fontSize: layout.compact ? 24 : 30,
        fontWeight: "600" as const,
        letterSpacing: -0.4,
      },
      faint: { color: theme.colors.foregroundMuted, fontSize: 11.5 },
      controlBar: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 12,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 14,
        paddingHorizontal: layout.compact ? 10 : 14,
        paddingVertical: 8,
      },
      controlItem: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 7,
      },
      controlLabel: {
        color: theme.colors.foreground,
        fontSize: 12,
        fontWeight: "500" as const,
      },
      controlDivider: {
        width: 1,
        height: 16,
        backgroundColor: theme.colors.border,
      },
      controlInfoBtn: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 3,
        paddingHorizontal: 6,
        paddingVertical: 3,
      },
      controlInfoText: {
        color: theme.colors.foregroundMuted,
        fontSize: 11,
      },
      controlInfo: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 12,
        gap: 4,
      },
      warnBox: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.statusWarning,
        borderWidth: 1,
        borderRadius: 10,
        padding: layout.compact ? 10 : 12,
        gap: 6,
      },
      warnTitle: {
        color: theme.colors.statusWarning,
        fontSize: 12,
        fontWeight: "700" as const,
      },
      staleBadge: {
        borderColor: theme.colors.statusWarning,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 6,
        paddingVertical: 1,
      },
      staleBadgeText: {
        color: theme.colors.statusWarning,
        fontSize: 9,
        fontWeight: "700" as const,
      },
      boundBadge: {
        borderColor: theme.colors.accent,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 6,
        paddingVertical: 1,
      },
      boundBadgeText: {
        color: theme.colors.accent,
        fontSize: 9,
        fontWeight: "700" as const,
      },
      card: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 14,
        padding: layout.compact ? 10 : 12,
        gap: 8,
      },
      columns: {
        flexDirection: layout.compact ? ("column" as const) : ("row" as const),
        alignItems: "flex-start" as const,
        gap: 16,
      },
      accountsColumn: {
        flex: layout.compact ? undefined : 1,
        width: layout.compact ? ("100%" as const) : undefined,
        minWidth: 0,
        gap: 12,
      },
      sessionsColumn: {
        flex: layout.compact ? undefined : 1,
        width: layout.compact ? ("100%" as const) : undefined,
        minWidth: 0,
        gap: 12,
      },
      columnHeader: {
        flexDirection: "row" as const,
        alignItems: "flex-end" as const,
        justifyContent: "space-between" as const,
        gap: 12,
      },
      accountStack: { gap: 12 },
      statsRow: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      statTile: {
        flexGrow: 1,
        flexBasis: "18%" as const,
        minWidth: 88,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 10,
        gap: 2,
      },
      statValue: {
        fontSize: 18,
        fontWeight: "600" as const,
        fontVariant: ["tabular-nums"] as const,
      },
      statLabel: { color: theme.colors.foregroundMuted, fontSize: 10 },
      statChips: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        gap: 6,
      },
      statChip: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 5,
        backgroundColor: theme.colors.surface2,
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 4,
      },
      statChipText: { color: theme.colors.foregroundMuted, fontSize: 10 },
      quotaGrid: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        gap: 8,
      },
      cardHeader: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
      cardActions: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        flexShrink: 0,
      },
      autoInline: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 3,
      },
      autoMiniLabel: {
        color: theme.colors.foregroundMuted,
        fontSize: 9.5,
      },
      avatar: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: theme.colors.surface2,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      avatarText: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      email: { color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" as const },
      usingBadge: {
        borderColor: theme.colors.statusSuccess,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 7,
        paddingVertical: 1,
      },
      usingText: { color: theme.colors.statusSuccess, fontSize: 10, fontWeight: "600" as const },
      switchBtn: {
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 7,
        paddingHorizontal: 10,
        paddingVertical: 4,
      },
      switchBtnText: { color: theme.colors.accent, fontSize: 11.5, fontWeight: "600" as const },
      sectionTitle: {
        color: theme.colors.foreground,
        fontSize: 18,
        fontWeight: "600" as const,
        letterSpacing: -0.2,
      },
      pill: {
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 4,
      },
      pillActive: { borderColor: theme.colors.accent },
      pillText: { color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" as const },
      pillTextActive: { color: theme.colors.accent },
      session: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 14,
        padding: layout.compact ? 12 : 14,
        gap: 8,
      },
      sessionGrid: {
        gap: 12,
      },
      sessionRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 10,
      },
      sessionSelectArea: {
        flex: 1,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 10,
      },
      bindBtn: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 4,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 4,
      },
      bindBtnActive: {
        borderColor: theme.colors.accent,
      },
      bindBtnText: {
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        fontWeight: "600" as const,
      },
      bindBtnTextActive: {
        color: theme.colors.accent,
      },
      bindPicker: {
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        paddingTop: 8,
        gap: 6,
      },
      bindOption: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
        backgroundColor: theme.colors.surface0,
      },
      bindOptionActive: {
        borderColor: theme.colors.accent,
        backgroundColor: theme.colors.surface2,
      },
      bindOptionTitle: {
        color: theme.colors.foreground,
        fontSize: 12,
        fontWeight: "600" as const,
      },
      sessionPicked: { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface2 },
      check: {
        width: 18,
        height: 18,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: theme.colors.border,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      checkOn: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accent },
      sessionId: { color: theme.colors.foreground, fontSize: 12, fontWeight: "700" as const },
      statusPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
      statusText: { fontSize: 9, fontWeight: "700" as const, letterSpacing: 0.5 },
      sessionTitle: { color: theme.colors.foreground, fontSize: 13, marginTop: 2 },
      empty: {
        color: theme.colors.foregroundMuted,
        fontSize: 12,
        paddingVertical: 8,
        textAlign: "center" as const,
      },
      bottomBar: {
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        paddingHorizontal: layout.compact ? 14 : 22,
        paddingVertical: 10,
      },
      bottomInner: {
        width: "100%" as const,
        maxWidth: 1180,
        alignSelf: "center" as const,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 12,
      },
      bottomCount: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
      resumeToggle: { color: theme.colors.foregroundMuted, fontSize: 11, marginTop: 1 },
      primary: {
        backgroundColor: theme.colors.accent,
        borderRadius: 9,
        paddingHorizontal: layout.compact ? 16 : 20,
        paddingVertical: 9,
      },
      primaryDisabled: { opacity: 0.45 },
      primaryText: { color: theme.colors.accentForeground, fontSize: 13, fontWeight: "700" as const },
      error: { color: theme.colors.statusDanger, fontSize: 12 },
    }),
    [theme, layout.compact],
  );

  const accounts = accountsQuery.data?.accounts ?? [];
  const current = accountsQuery.data?.current ?? null;
  const lastProbe = accountsQuery.data?.lastProbe ?? null;
  const disabledAccounts = autoQuery.data?.disabledAccounts ?? [];
  const ordered = [...accounts].sort((a, b) => {
    if (a.email === current) return -1;
    if (b.email === current) return 1;
    return a.email.localeCompare(b.email);
  });
  const loadBalanceSelected = new Set(
    loadBalanceAccounts.map((email) => email.toLowerCase()),
  );
  const excludedEmails = useMemo(
    () => new Set(disabledAccounts.map((email) => email.toLowerCase())),
    [disabledAccounts],
  );
  // Count only accounts that are actually listed. The persisted list can hold
  // emails of accounts removed from CC Switch; they must not inflate the label.
  const excludedCount = ordered.filter((account) =>
    excludedEmails.has(account.email.toLowerCase()),
  ).length;
  const sessions = sessionsQuery.data?.sessions ?? [];
  const externalProcesses = sessionsQuery.data?.externalProcesses ?? [];
  const runningCount = sessions.filter((session) => session.status === "running").length;
  const idleCount = sessions.filter((session) => session.status === "idle").length;
  const boundSessionCount = sessions.filter((session) => session.boundAccount).length;
  const quotaErrorCount = sessions.filter((session) => session.quotaError).length;
  const sessionCountByAccount = (() => {
    const counts = new Map<string, number>();
    for (const session of sessions) {
      const email = session.boundAccount ?? session.account ?? "未识别";
      counts.set(email, (counts.get(email) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  })();
  const sessionBindings = autoQuery.data?.sessionBindings ?? {};
  const boundCountByEmail = useMemo(() => {
    const counts = new Map<string, number>();
    for (const email of Object.values(sessionBindings)) {
      counts.set(email, (counts.get(email) ?? 0) + 1);
    }
    return counts;
  }, [sessionBindings]);

  useEffect(() => {
    if (
      params.bindAgentId &&
      !showClosed &&
      sessionsQuery.data &&
      !sessionsQuery.data.sessions.some((session) => session.id === params.bindAgentId)
    ) {
      setShowClosed(true);
    }
  }, [params.bindAgentId, showClosed, sessionsQuery.data]);

  const lockEnabled = autoQuery.data?.lockEnabled !== false;
  const pinnedAccount = autoQuery.data?.pinnedAccount ?? null;
  const lastGuardRestore = autoQuery.data?.lastGuardRestore ?? null;
  const targetAccount = pinnedAccount ?? current;
  const conflictingExternals = externalProcesses.filter(
    (proc) => proc.email !== null && targetAccount !== null && proc.email !== targetAccount,
  );
  const busy =
    refreshMutation.isPending ||
    switchMutation.isPending ||
    reloadMutation.isPending ||
    bindMutation.isPending;

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const statusTone = (status: string) =>
    status === "running"
      ? theme.colors.statusSuccess
      : status === "idle"
        ? theme.colors.statusWarning
        : theme.colors.foregroundMuted;

  const autoEnabled = autoQuery.data?.enabled === true;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.inner}>
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={styles.eyebrow}>ANTIGRAVITY</Text>
              <Text style={styles.title}>账号与额度</Text>
              <Text style={styles.faint}>
                上次探测 {lastProbe ? `${fmtClock(lastProbe)} · ${fmtAgo(lastProbe)}` : "尚未探测"}
                {" · "}
                自动刷新每 {refreshMinutes} 分钟
              </Text>
            </View>
            <View style={styles.headerActions}>
              <View style={styles.refreshControl}>
                <Text style={styles.faint}>自动刷新</Text>
                <View style={styles.segment}>
                  {REFRESH_PRESETS.map((minutes) => {
                    const active = refreshMinutes === minutes;
                    return (
                      <Pressable
                        key={minutes}
                        accessibilityRole="button"
                        accessibilityLabel={`每 ${minutes} 分钟自动刷新`}
                        disabled={settings.status !== "ready" || settings.saving}
                        onPress={() => saveInterval(minutes)}
                        style={[styles.segmentItem, active ? styles.segmentItemActive : null]}
                      >
                        <Text
                          style={[
                            styles.segmentText,
                            active ? styles.segmentTextActive : null,
                          ]}
                        >
                          {minutes < 60 ? `${minutes}m` : `${minutes / 60}h`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <IconButton
                icon="RotateCw"
                label="刷新所有账号额度"
                disabled={busy}
                color={theme.colors.foreground}
                background={theme.colors.surface2}
                onPress={() => refreshMutation.mutate(null)}
                size={36}
              />
            </View>
          </View>

          <View style={styles.controlBar}>
            <View style={styles.controlItem}>
              <Icon
                name="ShieldCheck"
                size={14}
                color={lockEnabled ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={styles.controlLabel}>锁定守护</Text>
              <Toggle
                checked={lockEnabled}
                disabled={guardMutation.isPending}
                onChange={() =>
                  guardMutation.mutate({
                    enabled: !lockEnabled,
                    pinnedAccount: !lockEnabled ? (current ?? pinnedAccount) : undefined,
                  })
                }
                onColor={theme.colors.accent}
                offColor={theme.colors.surface2}
                knobOn={theme.colors.accentForeground}
                knobOff={theme.colors.foregroundMuted}
                width={32}
                height={17}
              />
            </View>

            <View style={styles.controlDivider} />

            <View style={styles.controlItem}>
              <Icon
                name="Scale"
                size={14}
                color={loadBalanceEnabled ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={styles.controlLabel}>负载均衡</Text>
              <Toggle
                checked={loadBalanceEnabled}
                disabled={settings.status !== "ready" || settings.saving}
                onChange={() =>
                  saveLoadBalance({ loadBalanceEnabled: !loadBalanceEnabled })
                }
                onColor={theme.colors.accent}
                offColor={theme.colors.surface2}
                knobOn={theme.colors.accentForeground}
                knobOff={theme.colors.foregroundMuted}
                width={32}
                height={17}
              />
            </View>

            <View style={styles.controlDivider} />

            <View style={styles.controlItem}>
              <Icon
                name="Zap"
                size={14}
                color={autoEnabled ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={styles.controlLabel}>自动切号</Text>
              <Toggle
                checked={autoEnabled}
                disabled={autoMutation.isPending}
                onChange={() => autoMutation.mutate(!autoEnabled)}
                onColor={theme.colors.accent}
                offColor={theme.colors.surface2}
                knobOn={theme.colors.accentForeground}
                knobOff={theme.colors.foregroundMuted}
                width={32}
                height={17}
              />
            </View>

            <View style={styles.controlDivider} />

            <View style={styles.controlItem}>
              <Icon
                name="BarChart3"
                size={14}
                color={showClaudeUsage ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={styles.controlLabel}>Claude 用量</Text>
              <Toggle
                checked={showClaudeUsage}
                disabled={settings.status !== "ready" || settings.saving}
                onChange={() => saveShowClaudeUsage(!showClaudeUsage)}
                onColor={theme.colors.accent}
                offColor={theme.colors.surface2}
                knobOn={theme.colors.accentForeground}
                knobOff={theme.colors.foregroundMuted}
                width={32}
                height={17}
              />
            </View>

            <View style={{ flex: 1 }} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showControlInfo ? "收起控制详情" : "展开控制详情"}
              onPress={() => setShowControlInfo((value) => !value)}
              style={({ pressed }) => [styles.controlInfoBtn, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Text style={styles.controlInfoText}>{showControlInfo ? "收起" : "详情"}</Text>
              <Icon
                name={showControlInfo ? "ChevronUp" : "ChevronDown"}
                size={13}
                color={theme.colors.foregroundMuted}
              />
            </Pressable>
          </View>

          {loadBalanceEnabled ? (
            <View style={styles.controlBar}>
              <Text style={styles.controlLabel}>均衡账号</Text>
              {ordered.map((account) => {
                const active = loadBalanceSelected.has(account.email.toLowerCase());
                return (
                  <Pressable
                    key={account.email}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: active }}
                    accessibilityLabel={`${active ? "取消" : "选择"}负载均衡账号 ${account.email}`}
                    disabled={settings.status !== "ready" || settings.saving}
                    onPress={() => toggleLoadBalanceAccount(account.email)}
                    style={[
                      styles.pill,
                      active ? styles.pillActive : null,
                      { opacity: settings.saving ? 0.5 : 1 },
                    ]}
                  >
                    <Text
                      style={[styles.pillText, active ? styles.pillTextActive : null]}
                      numberOfLines={1}
                    >
                      {account.email.split("@")[0]}
                    </Text>
                  </Pressable>
                );
              })}
              <Text style={styles.faint}>
                已选 {loadBalanceAccounts.length}/{ordered.length}
                {loadBalanceEnabled && loadBalanceAccounts.length === 0
                  ? " · 请至少选择一个账号"
                  : ""}
              </Text>
            </View>
          ) : null}

          {showControlInfo ? (
            <View style={styles.controlInfo}>
              <Text style={styles.faint}>
                锁定守护：每 30 秒检查 Keyring，防旧 agy 覆写并清理旧账号空闲会话
                {lockEnabled && pinnedAccount ? ` · 固定 ${pinnedAccount}` : ""}
              </Text>
              {lastGuardRestore ? (
                <Text style={[styles.faint, { color: theme.colors.statusWarning }]}>
                  最近恢复 {lastGuardRestore.overwrittenBy ?? "?"} →{" "}
                  {lastGuardRestore.restoredTo} · {fmtAgo(lastGuardRestore.at)}
                </Text>
              ) : null}
              <Text style={styles.faint}>
                自动切号：每分钟检查额度与本地报错，额度低才探测并切换
                {excludedCount > 0 ? ` · 已排除 ${excludedCount} 个` : ""}
              </Text>
              <Text style={styles.faint}>
                负载均衡：创建 Antigravity agent/subagent 时，按模型额度与当前会话负载在选中账号间自动分配；Antigravity 原生子 Agent 继承父账号
              </Text>
              <Text style={styles.faint}>
                {autoQuery.data?.lastSwitch
                  ? `最近切换 ${autoQuery.data.lastSwitch.from ?? "?"} → ${autoQuery.data.lastSwitch.to} · ${fmtAgo(autoQuery.data.lastSwitch.at)}`
                  : autoQuery.data?.lastEvent ?? "自动切号尚未触发"}
              </Text>
            </View>
          ) : null}

          {conflictingExternals.length > 0 ? (
            <View style={styles.warnBox}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="TriangleAlert" size={14} color={theme.colors.statusWarning} />
                <Text style={styles.warnTitle}>
                  检测到 {conflictingExternals.length} 个使用其他账号的外部 agy 进程
                </Text>
              </View>
              <Text style={styles.faint}>
                这些非 Paseo 启动的 agy 进程每约 55 分钟刷新 token 时会覆写 Keyring，建议退出对应终端或保持“账号锁定守护”开启：
              </Text>
              {conflictingExternals.map((proc) => (
                <Text key={proc.pid} style={styles.faint} numberOfLines={1}>
                  • PID {proc.pid} · {proc.email ?? "未知账号"} · {baseName(proc.cwd)}
                </Text>
              ))}
            </View>
          ) : null}

          <View style={styles.columns}>
            <View style={styles.accountsColumn}>
              <View style={styles.columnHeader}>
                <View style={{ gap: 2 }}>
                  <Text style={styles.sectionTitle}>账号</Text>
                  <Text style={styles.faint} numberOfLines={1}>
                    {ordered.length} 个账号{current ? ` · 当前 ${current}` : ""}
                  </Text>
                </View>
              </View>
              {ordered.length === 0 ? (
                <Text style={styles.empty}>没有账号</Text>
              ) : (
                <View style={styles.accountStack}>
                  {ordered.map((account) => {
                const isCurrent = account.email === current;
                const autoAllowed = !excludedEmails.has(account.email.toLowerCase());
                const boundCount = boundCountByEmail.get(account.email) ?? 0;
                return (
                  <View key={account.email} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{initialOf(account.email)}</Text>
                      </View>
                      <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 6,
                          }}
                        >
                          <Text style={styles.email} numberOfLines={1}>
                            {account.email}
                          </Text>
                          {isCurrent ? (
                            <View style={styles.usingBadge}>
                              <Text style={styles.usingText}>agy 在用</Text>
                            </View>
                          ) : null}
                          {boundCount > 0 ? (
                            <View style={styles.boundBadge}>
                              <Text style={styles.boundBadgeText}>固定 {boundCount}</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.faint} numberOfLines={1}>
                          {fmtAdded(account.addedAt)}
                          {account.fresh ? "" : " · 缓存"} · {fmtAgo(account.at)}
                        </Text>
                      </View>
                      <View style={styles.cardActions}>
                        {!isCurrent ? (
                          <View style={styles.autoInline}>
                            <Text style={styles.autoMiniLabel}>自动</Text>
                            <Toggle
                              checked={autoAllowed}
                              disabled={autoAccountMutation.isPending}
                              onChange={() =>
                                autoAccountMutation.mutate({
                                  email: account.email,
                                  enabled: !autoAllowed,
                                })
                              }
                              onColor={theme.colors.accent}
                              offColor={theme.colors.surface2}
                              knobOn={theme.colors.accentForeground}
                              knobOff={theme.colors.foregroundMuted}
                              width={30}
                              height={16}
                            />
                          </View>
                        ) : null}
                        <IconButton
                          icon="RotateCw"
                          label={`刷新 ${account.email} 的额度`}
                          disabled={busy}
                          color={theme.colors.foregroundMuted}
                          background={theme.colors.surface2}
                          onPress={() => refreshMutation.mutate(account.email)}
                          size={26}
                        />
                        {!isCurrent ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`切换到 ${account.email}`}
                            disabled={busy}
                            onPress={() => switchMutation.mutate(account.email)}
                            style={({ pressed }) => [
                              styles.switchBtn,
                              { opacity: busy ? 0.45 : pressed ? 0.6 : 1 },
                            ]}
                          >
                            <Text style={styles.switchBtnText}>切换</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>

                    <View style={styles.quotaGrid}>
                      <QuotaTile
                        label="Gemini 5h"
                        value={account.five}
                        reset={account.fiveReset}
                        disabled={account.fiveDisabled}
                        theme={theme}
                        columns={showClaudeUsage ? 4 : 2}
                      />
                      <QuotaTile
                        label="Gemini 周"
                        value={account.weekly}
                        reset={account.weeklyReset}
                        disabled={account.weeklyDisabled}
                        theme={theme}
                        columns={showClaudeUsage ? 4 : 2}
                      />
                      {showClaudeUsage ? (
                        <>
                          <QuotaTile
                            label="Claude/GPT 5h"
                            value={account.thirdFive}
                            reset={account.thirdFiveReset}
                            disabled={account.thirdFiveDisabled}
                            theme={theme}
                            columns={4}
                          />
                          <QuotaTile
                            label="Claude/GPT 周"
                            value={account.thirdWeekly}
                            reset={account.thirdWeeklyReset}
                            disabled={account.thirdWeeklyDisabled}
                            theme={theme}
                            columns={4}
                          />
                        </>
                      ) : null}
                    </View>
                  </View>
                );
              })}
                </View>
              )}
              {accountsQuery.error ? (
                <Text style={styles.error}>
                  读取账号失败：{String(accountsQuery.error)}
                </Text>
              ) : null}
            </View>

            <View style={styles.sessionsColumn}>
              <View style={styles.columnHeader}>
                <View style={{ gap: 2 }}>
                  <Text style={styles.sectionTitle}>会话</Text>
                  <Text style={styles.faint} numberOfLines={1}>
                    {sessions.length} 个会话 · 运行 {runningCount} · 空闲 {idleCount}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={showClosed ? "隐藏已关闭会话" : "显示已关闭会话"}
                    onPress={() => setShowClosed((value) => !value)}
                    style={[styles.pill, showClosed ? styles.pillActive : null]}
                  >
                    <Text style={[styles.pillText, showClosed ? styles.pillTextActive : null]}>
                      已关闭
                    </Text>
                  </Pressable>
                  <IconButton
                    icon="RefreshCw"
                    label="刷新会话列表"
                    disabled={sessionsQuery.isFetching}
                    color={theme.colors.foreground}
                    background={theme.colors.surface2}
                    onPress={() => sessionsQuery.refetch()}
                    size={30}
                  />
                </View>
              </View>

              <View style={styles.statsRow}>
                <StatTile
                  label="全部会话"
                  value={sessions.length}
                  color={theme.colors.foreground}
                  theme={theme}
                />
                <StatTile
                  label="运行中"
                  value={runningCount}
                  color={theme.colors.statusSuccess}
                  theme={theme}
                />
                <StatTile
                  label="空闲"
                  value={idleCount}
                  color={theme.colors.statusWarning}
                  theme={theme}
                />
                <StatTile
                  label="固定账号"
                  value={boundSessionCount}
                  color={theme.colors.accent}
                  theme={theme}
                />
                <StatTile
                  label="额度报错"
                  value={quotaErrorCount}
                  color={theme.colors.statusDanger}
                  theme={theme}
                />
              </View>

              {sessionCountByAccount.length > 0 ? (
                <View style={styles.statChips}>
                  {sessionCountByAccount.map(([email, count]) => (
                    <View key={email} style={styles.statChip}>
                      <Text style={styles.statChipText} numberOfLines={1}>
                        {email === "未识别" ? email : email.split("@")[0]} · {count}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

          {sessions.length === 0 ? (
            <Text style={styles.empty}>没有会话</Text>
          ) : (
            <View style={styles.sessionGrid}>
              {sessions.map((session) => {
              const picked = selected.has(session.id);
              const pickerOpen = bindingSessionId === session.id;
              const bound = session.boundAccount;
              const boundPending = Boolean(bound && session.account && session.account !== bound);
              const unboundStale = Boolean(
                !bound && session.account && targetAccount && session.account !== targetAccount,
              );
              const accountLine = bound
                ? session.account === bound
                  ? `固定账号 ${bound}`
                  : session.account
                    ? `固定 ${bound} · 当前 ${session.account}`
                    : `固定 ${bound} · ${session.status === "running" ? "未知" : "未加载"}`
                : `账号 ${session.account ?? (session.status === "running" ? "未知" : "未加载")}`;
              return (
                <View
                  key={session.id}
                  style={[
                    styles.session,
                    picked ? styles.sessionPicked : null,
                  ]}
                >
                  <View style={styles.sessionRow}>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: picked }}
                      accessibilityLabel={`选择会话 ${session.short}`}
                      onPress={() => toggleSelected(session.id)}
                      style={({ pressed }) => [
                        styles.sessionSelectArea,
                        pressed ? { opacity: 0.85 } : null,
                      ]}
                    >
                      <View style={[styles.check, picked ? styles.checkOn : null]}>
                        {picked ? (
                          <Icon name="Check" size={11} color={theme.colors.accentForeground} />
                        ) : null}
                      </View>
                      <View style={{ flex: 1, gap: 1 }}>
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            flexWrap: "wrap",
                            gap: 6,
                          }}
                        >
                          <Text style={styles.sessionId}>{session.short}</Text>
                          <View
                            style={[styles.statusPill, { borderColor: statusTone(session.status) }]}
                          >
                            <Text style={[styles.statusText, { color: statusTone(session.status) }]}>
                              {session.status.toUpperCase()}
                            </Text>
                          </View>
                          <Text style={styles.faint} numberOfLines={1}>
                            {baseName(session.cwd)} · {fmtAgo(session.last)}
                          </Text>
                          {bound ? (
                            <View style={styles.boundBadge}>
                              <Text style={styles.boundBadgeText}>已固定</Text>
                            </View>
                          ) : null}
                          {boundPending ? (
                            <View style={styles.staleBadge}>
                              <Text style={styles.staleBadgeText}>待切换</Text>
                            </View>
                          ) : null}
                          {unboundStale ? (
                            <View style={styles.staleBadge}>
                              <Text style={styles.staleBadgeText}>旧账号</Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.sessionTitle} numberOfLines={1}>
                          {session.title || "(untitled)"}
                        </Text>
                        <Text
                          style={[
                            styles.faint,
                            {
                              color:
                                bound || session.account
                                  ? theme.colors.accent
                                  : theme.colors.foregroundMuted,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {accountLine}
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`为会话 ${session.short} 设置固定账号`}
                      disabled={bindMutation.isPending}
                      onPress={() => setBindingSessionId(pickerOpen ? null : session.id)}
                      style={({ pressed }) => [
                        styles.bindBtn,
                        bound || pickerOpen ? styles.bindBtnActive : null,
                        { opacity: bindMutation.isPending ? 0.45 : pressed ? 0.7 : 1 },
                      ]}
                    >
                      <Icon
                        name="Pin"
                        size={12}
                        color={
                          bound || pickerOpen
                            ? theme.colors.accent
                            : theme.colors.foregroundMuted
                        }
                      />
                      <Text
                        style={[
                          styles.bindBtnText,
                          bound || pickerOpen ? styles.bindBtnTextActive : null,
                        ]}
                      >
                        {bound ? "改绑" : "固定"}
                      </Text>
                    </Pressable>
                  </View>

                  {pickerOpen ? (
                    <View style={styles.bindPicker}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <Text style={[styles.faint, { flex: 1 }]}>
                          固定后该会话将独立使用指定账号，不受全局切号和自动切号影响
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="关闭账号选择"
                          onPress={() => setBindingSessionId(null)}
                        >
                          <Text style={styles.faint}>收起</Text>
                        </Pressable>
                      </View>

                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="跟随全局账号"
                        disabled={bindMutation.isPending}
                        onPress={() => {
                          if (!bound) {
                            setBindingSessionId(null);
                            return;
                          }
                          bindMutation.mutate({ id: session.id, email: null });
                        }}
                        style={({ pressed }) => [
                          styles.bindOption,
                          !bound ? styles.bindOptionActive : null,
                          { opacity: bindMutation.isPending ? 0.5 : pressed ? 0.75 : 1 },
                        ]}
                      >
                        <View style={{ flex: 1, gap: 1 }}>
                          <Text style={styles.bindOptionTitle}>跟随全局账号（取消固定）</Text>
                          <Text style={styles.faint} numberOfLines={1}>
                            当前全局：{targetAccount ?? "未知"}
                          </Text>
                        </View>
                        {!bound ? (
                          <Icon name="Check" size={14} color={theme.colors.accent} />
                        ) : null}
                      </Pressable>

                      {ordered.map((account) => {
                        const active = bound === account.email;
                        const fiveLabel = account.fiveDisabled ? "不可用" : fmtPct(account.five);
                        const weeklyLabel = account.weeklyDisabled
                          ? "不可用"
                          : fmtPct(account.weekly);
                        return (
                          <Pressable
                            key={account.email}
                            accessibilityRole="button"
                            accessibilityLabel={`固定会话到 ${account.email}`}
                            disabled={bindMutation.isPending}
                            onPress={() => {
                              if (active) {
                                setBindingSessionId(null);
                                return;
                              }
                              bindMutation.mutate({ id: session.id, email: account.email });
                            }}
                            style={({ pressed }) => [
                              styles.bindOption,
                              active ? styles.bindOptionActive : null,
                              { opacity: bindMutation.isPending ? 0.5 : pressed ? 0.75 : 1 },
                            ]}
                          >
                            <View style={{ flex: 1, gap: 1 }}>
                              <Text style={styles.bindOptionTitle} numberOfLines={1}>
                                {account.email}
                              </Text>
                              <Text style={styles.faint} numberOfLines={1}>
                                Gemini 5h {fiveLabel} · 周 {weeklyLabel}
                                {account.email === current ? " · 当前全局" : ""}
                              </Text>
                            </View>
                            {active ? (
                              <Icon name="Check" size={14} color={theme.colors.accent} />
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              );
              })}
            </View>
          )}

              {sessionsQuery.error ? (
                <Text style={styles.error}>
                  读取会话失败：{String(sessionsQuery.error)}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      </ScrollView>

      <View style={styles.bottomBar}>
        <View style={styles.bottomInner}>
          <View style={{ flex: 1 }}>
            <Text style={styles.bottomCount}>{selected.size} 个已选</Text>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: resume }}
              accessibilityLabel="重载后发送继续"
              onPress={() => setResume((value) => !value)}
            >
              <Text style={styles.resumeToggle}>{resume ? "☑" : "☐"} 发送“继续”</Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重载选中的会话"
            disabled={busy || selected.size === 0}
            onPress={() => reloadMutation.mutate({ ids: Array.from(selected), resume })}
            style={({ pressed }) => [
              styles.primary,
              busy || selected.size === 0 ? styles.primaryDisabled : null,
              pressed ? { opacity: 0.8 } : null,
            ]}
          >
            <Text style={styles.primaryText}>{reloadMutation.isPending ? "重载中…" : "重载"}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
