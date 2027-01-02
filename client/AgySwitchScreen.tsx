import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, Text, TextInput, View } from "react-native";
import {
  accountDeleteRpc,
  accountImportCurrentRpc,
  accountTuningSetRpc,
  accountsListRpc,
  accountsRefreshRpc,
  accountsSwitchRpc,
  autoSetAccountRpc,
  autoStatusRpc,
  modeSetRpc,
  sessionsBindRpc,
  sessionsListRpc,
  sessionsReloadRpc,
  sessionsResumeRpc,
} from "../shared/agy";
import { agySettings } from "../shared/settings";
import { useT, type Translate } from "./messages";
import { AccountHistoryChart } from "./AccountHistoryChart";
import { FIVE_HOUR_MS, WEEK_MS, usagePaceTone, type UsageTone } from "./usage-pace";

const REFRESH_PRESETS = [5, 15, 30, 60, 120, 300, 720, 1440];
const ACCOUNT_CARD_GAP = 12;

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

function fmtAgo(ms: number | null, t: Translate): string {
  if (!ms) return "-";
  const diff = Date.now() - ms;
  if (diff < 60_000) return t("time.justNow");
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return t("time.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("time.hoursAgo", { count: hours });
  return t("time.daysAgo", { count: Math.floor(hours / 24) });
}

function fmtAdded(ms: number | null, t: Translate): string {
  if (!ms) return "";
  const d = new Date(ms);
  return t("account.addedOn", { month: d.getMonth() + 1, day: d.getDate() });
}

function thinkingLevelLabel(level: string, t: Translate): string {
  switch (level.trim().toLowerCase().replace(/[\s_-]+/g, "")) {
    case "minimal":
      return t("session.thinkingMinimal");
    case "low":
      return t("session.thinkingLow");
    case "medium":
      return t("session.thinkingMedium");
    case "high":
      return t("session.thinkingHigh");
    case "xhigh":
    case "extrahigh":
      return t("session.thinkingXHigh");
    case "max":
    case "maximum":
      return t("session.thinkingMax");
    case "none":
    case "off":
      return t("session.thinkingNone");
    case "auto":
      return t("session.thinkingAuto");
    default:
      return level.trim();
  }
}

function baseName(p: string): string {
  const parts = p.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "-";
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
  compact,
  sampledAt,
  durationMs,
}: {
  label: string;
  value: number | null;
  reset: number | null;
  disabled: boolean;
  theme: PluginScreenProps["theme"];
  compact?: boolean;
  sampledAt: number | null;
  durationMs: number;
}) {
  const { t } = useT();
  const expired = !disabled && reset !== null && reset <= Date.now();
  const tone: UsageTone =
    disabled || expired
      ? "default"
      : usagePaceTone({
          remainingPct: value,
          resetsAt: reset,
          sampledAt,
          durationMs,
          now: Date.now(),
        });
  const color = disabled || expired
    ? theme.colors.foregroundMuted
    : tone === "danger"
      ? theme.colors.statusDanger
      : tone === "warning"
        ? theme.colors.statusWarning
        : tone === "ok"
          ? theme.colors.statusSuccess
          : theme.colors.accent;
  const hint = disabled
    ? t("common.unavailable")
    : expired
      ? t("common.reset")
      : reset === null
        ? "—"
        : `${fmtClock(reset)} · ${fmtCompact(reset)}`;

  return (
    <View
      style={{
        flexBasis: 0,
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        gap: compact ? 3 : 4,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 2 }}>
        <Text
          style={{
            flexShrink: 1,
            color: theme.colors.foregroundMuted,
            fontSize: compact ? 9 : 10,
            fontWeight: "500",
          }}
          numberOfLines={1}
        >
          {label}
        </Text>
        <Text
          style={{
            color,
            fontSize: compact ? 11 : 12,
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
        style={{ color: theme.colors.foregroundMuted, fontSize: compact ? 8.5 : 9.5 }}
        numberOfLines={1}
      >
        {hint}
      </Text>
    </View>
  );
}

function AccountDragHandle({
  disabled,
  theme,
  onDragStart,
  onDragMove,
  onDragEnd,
  label,
}: {
  disabled?: boolean;
  theme: PluginScreenProps["theme"];
  onDragStart: () => void;
  onDragMove: (dy: number) => void;
  onDragEnd: (dy: number) => void;
  label: string;
}) {
  const callbacks = useRef({ onDragStart, onDragMove, onDragEnd });
  callbacks.current = { onDragStart, onDragMove, onDragEnd };
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onMoveShouldSetPanResponder: () => !disabled,
        onPanResponderGrant: () => callbacks.current.onDragStart(),
        onPanResponderMove: (_event, gesture) => callbacks.current.onDragMove(gesture.dy),
        onPanResponderRelease: (_event, gesture) => callbacks.current.onDragEnd(gesture.dy),
        onPanResponderTerminate: (_event, gesture) => callbacks.current.onDragEnd(gesture.dy),
        onPanResponderTerminationRequest: () => false,
      }),
    [disabled],
  );
  return (
    <View
      accessibilityRole="button"
      accessibilityLabel={label}
      {...responder.panHandlers}
      style={{
        width: 24,
        height: 32,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Icon name="GripVertical" size={15} color={theme.colors.foregroundMuted} />
    </View>
  );
}

function StatTile({
  label,
  value,
  color,
  theme,
  active,
  onPress,
}: {
  label: string;
  value: number;
  color: string;
  theme: PluginScreenProps["theme"];
  active?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityState={onPress ? { selected: active === true } : undefined}
      accessibilityLabel={onPress ? `${label}：${value}` : undefined}
      disabled={!onPress}
      onPress={(event) => {
        event.stopPropagation?.();
        onPress?.();
      }}
      style={{
        flexGrow: 1,
        flexBasis: "18%",
        minWidth: 88,
        backgroundColor: theme.colors.surface1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 10,
        gap: 2,
        opacity: onPress ? 1 : undefined,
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
    </Pressable>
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
      onPress={(event) => {
        event.stopPropagation?.();
        onChange();
      }}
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
      onPress={(event) => {
        event.stopPropagation?.();
        onPress();
      }}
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

function formatTuningNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function AccountTuningEditor({
  email,
  multiplier,
  weeklyReserve,
  priority,
  planTier,
  metaText,
  compact,
  theme,
  disabled,
  onSave,
}: {
  email: string;
  multiplier: number;
  weeklyReserve: number;
  priority: number;
  planTier: string | null;
  metaText: string;
  compact: boolean;
  theme: PluginScreenProps["theme"];
  disabled?: boolean;
  onSave: (input: {
    email: string;
    weeklyReserve?: number;
    priority?: number;
  }) => void;
}) {
  const { t } = useT();
  const [reserveDraft, setReserveDraft] = useState(formatTuningNumber(weeklyReserve));
  const [priorityDraft, setPriorityDraft] = useState(formatTuningNumber(priority));
  useEffect(() => {
    setReserveDraft(formatTuningNumber(weeklyReserve));
    setPriorityDraft(formatTuningNumber(priority));
  }, [email, weeklyReserve, priority]);

  const save = () => {
    const reserveRaw = Number(reserveDraft);
    const priorityRaw = Number(priorityDraft);
    const nextReserve = Number.isFinite(reserveRaw)
      ? Math.max(0, Math.min(100, reserveRaw))
      : 0;
    const nextPriority =
      Number.isFinite(priorityRaw) && priorityRaw > 0 ? priorityRaw : 1;
    setReserveDraft(formatTuningNumber(nextReserve));
    setPriorityDraft(formatTuningNumber(nextPriority));
    const changedReserve = nextReserve !== weeklyReserve;
    const changedPriority = nextPriority !== priority;
    if (!changedReserve && !changedPriority) return;
    onSave({
      email,
      ...(changedReserve ? { weeklyReserve: nextReserve } : {}),
      ...(changedPriority ? { priority: nextPriority } : {}),
    });
  };

  const inputStyle = {
    width: 46,
    minWidth: 46,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 3,
    backgroundColor: theme.colors.surface2,
    color: theme.colors.foreground,
    fontSize: 10,
    textAlign: "center" as const,
  };

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: compact ? "wrap" : "nowrap",
        gap: compact ? 6 : 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {t("account.tuning.weeklyReserve")}
        </Text>
        <TextInput
          accessibilityLabel={t("account.tuning.weeklyReserveA11y", { email })}
          value={reserveDraft}
          onChangeText={setReserveDraft}
          onBlur={save}
          onSubmitEditing={save}
          editable={!disabled}
          keyboardType="numeric"
          returnKeyType="done"
          style={inputStyle}
        />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>%</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {t("account.tuning.priority")}
        </Text>
        <TextInput
          accessibilityLabel={t("account.tuning.priorityA11y", { email })}
          value={priorityDraft}
          onChangeText={setPriorityDraft}
          onBlur={save}
          onSubmitEditing={save}
          editable={!disabled}
          keyboardType="numeric"
          returnKeyType="done"
          style={inputStyle}
        />
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          flexShrink: 1,
          flexWrap: compact ? "wrap" : "nowrap",
        }}
      >
        <View
          style={{
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 999,
            backgroundColor: theme.colors.surface2,
            paddingHorizontal: 6,
            paddingVertical: 1,
          }}
        >
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: 9,
              fontWeight: "600",
            }}
            numberOfLines={1}
          >
            {planTier ?? t("plan.unknown")}
          </Text>
        </View>
        <View
          style={{
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 999,
            backgroundColor: theme.colors.surface2,
            paddingHorizontal: 6,
            paddingVertical: 1,
          }}
        >
          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: 9,
              fontWeight: "600",
            }}
            numberOfLines={1}
          >
            {`${formatTuningNumber(multiplier)}x`}
          </Text>
        </View>
      </View>
      <Text
        style={{ flexShrink: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize: 9.5 }}
        numberOfLines={compact ? undefined : 1}
      >
        {metaText}
      </Text>
    </View>
  );
}

export function AgySwitchScreen({ theme, layout, params }: PluginScreenProps) {
  const listAccounts = useRpc(accountsListRpc);
  const refreshAccounts = useRpc(accountsRefreshRpc);
  const switchAccount = useRpc(accountsSwitchRpc);
  const setAccountTuning = useRpc(accountTuningSetRpc);
  const importCurrentAccount = useRpc(accountImportCurrentRpc);
  const deleteAccount = useRpc(accountDeleteRpc);
  const listSessions = useRpc(sessionsListRpc);
  const reloadSessions = useRpc(sessionsReloadRpc);
  const resumeSessions = useRpc(sessionsResumeRpc);
  const bindSession = useRpc(sessionsBindRpc);
  const getAutoStatus = useRpc(autoStatusRpc);
  const setMode = useRpc(modeSetRpc);
  const setAutoAccount = useRpc(autoSetAccountRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const { t } = useT();

  const [showClosed, setShowClosed] = useState(false);
  const [sessionFilter, setSessionFilter] = useState("all");
  const [showControlInfo, setShowControlInfo] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [resume, setResume] = useState(true);
  const [draggingAccount, setDraggingAccount] = useState<{
    email: string;
    dy: number;
    startY: number;
    height: number;
    targetIndex: number;
  } | null>(null);
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const cardHeightsRef = useRef<Record<string, number>>({});
  const dragLayoutsRef = useRef<Record<string, { y: number; height: number }>>({});
  const [bindingSessionId, setBindingSessionId] = useState<string | null>(
    params.bindAgentId ?? null,
  );
  const [deleteConfirmEmail, setDeleteConfirmEmail] = useState<string | null>(null);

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
  const reloadPrompt =
    settings.status === "ready" ? settings.values.reloadPrompt : t("common.continue");
  const accountOrderSetting =
    settings.status === "ready" ? settings.values.accountOrder : [];
  const mode = autoQuery.data?.mode ?? "manual";
  const [promptDraft, setPromptDraft] = useState(reloadPrompt);
  useEffect(() => {
    setPromptDraft(reloadPrompt);
  }, [reloadPrompt]);
  const accountOrderKey = accountOrderSetting.join("|");
  useEffect(() => {
    setDragOrder(null);
  }, [accountOrderKey]);
  const saveInterval = (minutes: number) => {
    if (settings.status !== "ready" || settings.saving) return;
    void settings
      .save({ ...settings.values, refreshIntervalMinutes: minutes }, settings.revision)
      .then((ok) => {
        if (ok) {
          toast.show(t("toast.intervalSet", { minutes }), { variant: "success" });
        } else {
          toast.error(settings.saveError ?? t("toast.intervalSaveFailed"));
        }
      });
  };
  const saveShowClaudeUsage = (value: boolean) => {
    if (settings.status !== "ready" || settings.saving) return;
    void settings
      .save({ ...settings.values, showClaudeUsage: value }, settings.revision)
      .then((ok) => {
        if (ok) {
          toast.show(value ? t("toast.claudeShown") : t("toast.claudeHidden"), {
            variant: "success",
          });
        } else {
          toast.error(settings.saveError ?? t("toast.claudeSaveFailed"));
        }
      });
  };
  const persistReloadPrompt = (value: string) => {
    if (settings.status !== "ready" || settings.saving) return;
    const next = value.trim() || t("common.continue");
    if (next === settings.values.reloadPrompt) return;
    void settings
      .save({ ...settings.values, reloadPrompt: next }, settings.revision)
      .then((ok) => {
        if (!ok) toast.error(settings.saveError ?? t("toast.reloadPromptSaveFailed"));
      });
  };
  const saveAccountOrder = (emails: string[]) => {
    setDragOrder(emails);
    if (settings.status !== "ready") return;
    void settings
      .save({ ...settings.values, accountOrder: emails }, settings.revision)
      .then((ok) => {
        if (!ok) {
          setDragOrder(null);
          toast.error(settings.saveError ?? t("toast.orderSaveFailed"));
        }
      });
  };

  const refreshMutation = useMutation({
    mutationFn: async (email: string | null) => {
      if (email) return refreshAccounts({ email, refreshPlan: true });
      const emails = (accountsQuery.data?.accounts ?? []).map((account) => account.email);
      let data = await listAccounts({});
      for (const target of emails) {
        data = await refreshAccounts({ email: target, refreshPlan: true });
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "accounts"], data);
      toast.show(t("toast.refreshSuccess"), { variant: "success" });
    },
    onError: (error) => toast.error(t("toast.refreshFailed", { error: String(error) })),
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
            const outcome = await resumeSessions({
              ids: resumeIds.slice(i, i + 3),
              prompt: reloadPrompt,
            });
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
        const quota =
          quotaFive !== null
            ? t("toast.switchQuota", { value: Math.round(quotaFive) })
            : "";
        const reload =
          reloaded > 0 ? t("toast.switchReloaded", { count: reloaded }) : "";
        const resumeText =
          resumed > 0 ? t("toast.switchResumed", { count: resumed }) : "";
        const staleHint =
          runningStale > 0
            ? t("toast.switchRunningStale", { count: runningStale })
            : "";
        const warn = quotaFailed ? t("toast.switchQuotaTimeout") : "";
        toast.show(
          t("toast.switchSuccess", {
            current: result.current ?? "",
            quota,
            reload,
            resume: resumeText,
            stale: staleHint,
            warn,
          }),
          { variant: quotaFailed ? "warning" : "success" },
        );
      } else {
        toast.error(t("toast.switchFailed", { error: result.error ?? t("common.unknown") }));
      }
    },
    onError: (error) => toast.error(t("toast.switchFailed", { error: String(error) })),
  });

  const modeMutation = useMutation({
    mutationFn: (input: {
      mode: "manual" | "auto" | "loadbalance";
      guardEnabled?: boolean;
    }) => setMode(input),
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "auto"], data);
      const labels: Record<string, string> = {
        manual: t("mode.manualFull"),
        auto: t("mode.autoFull"),
        loadbalance: t("mode.loadbalanceFull"),
      };
      toast.show(t("toast.modeSwitched", { mode: labels[data.mode] ?? data.mode }), {
        variant: "success",
      });
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "auto"] });
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
    },
    onError: (error) => toast.error(t("toast.modeSwitchFailed", { error: String(error) })),
  });

  const participationMutation = useMutation({
    mutationFn: (input: { email: string; enabled: boolean }) => setAutoAccount(input),
    onSuccess: (data) => {
      queryClient.setQueryData(["agy-switch", "auto"], data);
      toast.show(t("toast.participationUpdated"), { variant: "success" });
    },
    onError: (error) => toast.error(t("toast.updateFailed", { error: String(error) })),
  });
  const accountTuningMutation = useMutation({
    mutationFn: (input: {
      email: string;
      weeklyReserve?: number;
      priority?: number;
    }) => setAccountTuning(input),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "accounts"] });
      toast.show(t("toast.tuningSaved", { account: data.email.split("@")[0] }), {
        variant: "success",
      });
    },
    onError: (error) =>
      toast.error(t("toast.tuningSaveFailed", { error: String(error) })),
  });
  const importAccountMutation = useMutation({
    mutationFn: () => importCurrentAccount({}),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(
          t("account.importFailed", {
            error: result.error ?? t("common.unknown"),
          }),
        );
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "accounts"] });
      toast.show(
        result.added
          ? t("account.imported", { account: result.email ?? "" })
          : t("account.importUpdated", { account: result.email ?? "" }),
        { variant: "success" },
      );
    },
    onError: (error) =>
      toast.error(t("account.importFailed", { error: String(error) })),
  });
  const deleteAccountMutation = useMutation({
    mutationFn: (email: string) => deleteAccount({ email }),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(
          t("account.deleteFailed", {
            error: result.error ?? t("common.unknown"),
          }),
        );
        return;
      }
      setDeleteConfirmEmail(null);
      setSessionFilter((current) =>
        current === `account:${result.email}` ? "all" : current,
      );
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "accounts"] });
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "auto"] });
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
      toast.show(t("account.deleted", { account: result.email }), {
        variant: "success",
      });
    },
    onError: (error) =>
      toast.error(t("account.deleteFailed", { error: String(error) })),
  });

  const reloadMutation = useMutation({
    mutationFn: async (payload: { ids: string[]; resume: boolean; prompt: string }) => {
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
            prompt: payload.prompt,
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
      const parts = [
        t("toast.reloadSummary", {
          done: result.reloaded.length,
          total: result.reloaded.length + result.failed.length,
        }),
      ];
      if (result.resumed.length) {
        parts.push(t("toast.reloadResumed", { count: result.resumed.length }));
      }
      const failures = result.failed.length + result.resumeFailed.length;
      if (failures) parts.push(t("toast.reloadFailedCount", { count: failures }));
      const text = parts.join(" · ");
      if (failures) toast.show(text, { variant: "warning" });
      else toast.show(text, { variant: "success" });
      setSelected(new Set());
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
    },
    onError: (error) => toast.error(t("toast.reloadFailed", { error: String(error) })),
  });

  const bindMutation = useMutation({
    mutationFn: (input: { id: string; email: string | null }) =>
      bindSession({ id: input.id, email: input.email, reload: true }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "sessions"] });
      queryClient.invalidateQueries({ queryKey: ["agy-switch", "auto"] });
      if (!result.ok) {
        toast.error(t("toast.bindFailed", { error: result.error ?? t("common.unknown") }));
        return;
      }
      setBindingSessionId(null);
      if (result.error) {
        toast.show(
          result.boundAccount
            ? t("toast.bindFailedWithReload", {
                account: result.boundAccount,
                error: result.error,
              })
            : t("toast.unbindFailedWithReload", { error: result.error }),
          { variant: "warning" },
        );
        return;
      }
      if (result.boundAccount) {
        if (result.reloaded) {
          toast.show(t("toast.pinnedReloaded", { account: result.boundAccount }), {
            variant: "success",
          });
        } else if (result.pendingReload) {
          toast.show(t("toast.pinnedPending", { account: result.boundAccount }), {
            variant: "success",
          });
        } else {
          toast.show(t("toast.pinned", { account: result.boundAccount }), {
            variant: "success",
          });
        }
      } else if (result.reloaded) {
        toast.show(t("toast.unpinnedReloaded"), { variant: "success" });
      } else if (result.pendingReload) {
        toast.show(t("toast.unpinnedPending"), {
          variant: "success",
        });
      } else {
        toast.show(t("toast.unpinned"), { variant: "success" });
      }
    },
    onError: (error) => toast.error(t("toast.bindFailed", { error: String(error) })),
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
      modelBadge: {
        maxWidth: 180,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 999,
        backgroundColor: theme.colors.surface2,
        paddingHorizontal: 6,
        paddingVertical: 1,
      },
      modelBadgeText: {
        color: theme.colors.foregroundMuted,
        fontSize: 9,
        fontWeight: "600" as const,
      },
      thinkingBadge: {
        maxWidth: 180,
        borderColor: theme.colors.accent,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 6,
        paddingVertical: 1,
      },
      thinkingBadgeText: {
        color: theme.colors.accent,
        fontSize: 9,
        fontWeight: "600" as const,
      },
      badgeActive: {
        backgroundColor: theme.colors.accent,
      },
      badgeActiveText: {
        color: theme.colors.accentForeground,
      },
      deleteConfirm: {
        borderWidth: 1,
        borderRadius: 12,
        backgroundColor: theme.colors.surface1,
        padding: 10,
        gap: 8,
      },
      deleteConfirmText: {
        color: theme.colors.foreground,
        fontSize: 11,
        lineHeight: 16,
      },
      deleteConfirmActions: {
        flexDirection: "row" as const,
        justifyContent: "flex-end" as const,
        gap: 8,
      },
      deleteConfirmCancel: {
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 6,
      },
      deleteConfirmCancelText: {
        color: theme.colors.foregroundMuted,
        fontSize: 11,
        fontWeight: "600" as const,
      },
      deleteConfirmButton: {
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 6,
      },
      deleteConfirmButtonText: {
        color: theme.colors.accentForeground,
        fontSize: 11,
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
      accountStack: { gap: ACCOUNT_CARD_GAP, position: "relative" as const },
      dropPlaceholder: {
        borderWidth: 2,
        borderStyle: "dashed" as const,
        borderColor: theme.colors.accent,
        borderRadius: 14,
        backgroundColor: "transparent",
        zIndex: 40,
      },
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
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 4,
      },
      statChipActive: {
        backgroundColor: theme.colors.accent,
        borderColor: theme.colors.accent,
      },
      statChipText: { color: theme.colors.foregroundMuted, fontSize: 10 },
      statChipTextActive: { color: theme.colors.accentForeground },
      quotaGrid: {
        flexDirection: "row" as const,
        flexWrap: "nowrap" as const,
        alignItems: "stretch" as const,
        gap: layout.compact ? 5 : 8,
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
      resumeInput: {
        minWidth: 80,
        maxWidth: 260,
        flexGrow: 1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 7,
        paddingHorizontal: 8,
        paddingVertical: 4,
        backgroundColor: theme.colors.surface2,
        color: theme.colors.foreground,
        fontSize: 11,
      },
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
  const effectiveAccountOrder = dragOrder ?? accountOrderSetting;
  const orderIndex = new Map(
    effectiveAccountOrder.map((email, index) => [email.toLowerCase(), index]),
  );
  const ordered = [...accounts].sort((a, b) => {
    const ai = orderIndex.get(a.email.toLowerCase());
    const bi = orderIndex.get(b.email.toLowerCase());
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    if (a.email === current) return -1;
    if (b.email === current) return 1;
    return a.email.localeCompare(b.email);
  });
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
      const email = session.boundAccount ?? session.account ?? t("common.unrecognized");
      counts.set(email, (counts.get(email) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  })();
  const boundCountByEmail = useMemo(() => {
    const counts = new Map<string, number>();
    for (const session of sessions) {
      if (!session.boundAccount) continue;
      const email = session.boundAccount.trim().toLowerCase();
      counts.set(email, (counts.get(email) ?? 0) + 1);
    }
    return counts;
  }, [sessions]);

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
  const guardEnabled = autoQuery.data?.guardEnabled === true;
  const pinnedAccount = autoQuery.data?.pinnedAccount ?? null;
  const lastGuardRestore = autoQuery.data?.lastGuardRestore ?? null;
  const targetAccount = pinnedAccount ?? current;
  const isBoundPending = (session: (typeof sessions)[number]) =>
    Boolean(session.boundAccount && session.account && session.account !== session.boundAccount);
  const isUnboundStale = (session: (typeof sessions)[number]) =>
    Boolean(
      !session.boundAccount &&
        session.account &&
        targetAccount &&
        session.account !== targetAccount,
    );
  const filteredSessions = sessions.filter((session) => {
    if (sessionFilter === "all") return true;
    if (sessionFilter === "bound") return Boolean(session.boundAccount);
    if (sessionFilter === "bound:loadbalance") {
      return Boolean(session.boundAccount) && session.bindingSource === "loadbalance";
    }
    if (sessionFilter === "bound:manual") {
      return Boolean(session.boundAccount) && session.bindingSource !== "loadbalance";
    }
    if (sessionFilter.startsWith("model:")) {
      return (
        (session.model ?? t("session.modelUnknown")) ===
        sessionFilter.slice("model:".length)
      );
    }
    if (sessionFilter === "quotaError") return session.quotaError;
    if (sessionFilter === "pending") return isBoundPending(session);
    if (sessionFilter === "stale") return isUnboundStale(session);
    if (sessionFilter.startsWith("status:")) {
      return session.status === sessionFilter.slice("status:".length);
    }
    if (sessionFilter.startsWith("account:")) {
      return (
        (session.boundAccount ?? session.account ?? t("common.unrecognized")) ===
        sessionFilter.slice("account:".length)
      );
    }
    return true;
  });
  const sessionFilterActive = sessionFilter !== "all";
  const conflictingExternals = externalProcesses.filter(
    (proc) => proc.email !== null && targetAccount !== null && proc.email !== targetAccount,
  );
  const busy =
    modeMutation.isPending ||
    refreshMutation.isPending ||
    switchMutation.isPending ||
    reloadMutation.isPending ||
    bindMutation.isPending ||
    deleteAccountMutation.isPending;

  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleSessionFilter = (value: string) => {
    setSessionFilter((current) => (current === value ? "all" : value));
  };
  const startAccountDrag = (email: string) => {
    const startIndex = ordered.findIndex((account) => account.email === email);
    if (startIndex < 0) return;
    const slots: Record<string, { y: number; height: number }> = {};
    let cursor = 0;
    for (const account of ordered) {
      const height = cardHeightsRef.current[account.email] ?? 0;
      if (height <= 0) return;
      slots[account.email] = { y: cursor, height };
      cursor += height + ACCOUNT_CARD_GAP;
    }
    const layout = slots[email];
    if (!layout) return;
    dragLayoutsRef.current = slots;
    setDeleteConfirmEmail(null);
    setDraggingAccount({
      email,
      dy: 0,
      startY: layout.y,
      height: layout.height,
      targetIndex: startIndex,
    });
  };
  const dragTargetIndex = (
    active: NonNullable<typeof draggingAccount>,
    dy: number,
  ) => {
    const layouts = dragLayoutsRef.current;
    const draggedTop = active.startY + dy;
    let target = 0;
    let bestDistance = Infinity;
    ordered.forEach((account, index) => {
      const layout = layouts[account.email];
      if (!layout) return;
      const distance = Math.abs(draggedTop - layout.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        target = index;
      }
    });
    return Math.max(0, Math.min(ordered.length - 1, target));
  };
  const moveAccountDrag = (dy: number) => {
    setDraggingAccount((current) =>
      current
        ? { ...current, dy, targetIndex: dragTargetIndex(current, dy) }
        : current,
    );
  };
  const finishAccountDrag = (dy: number) => {
    const active = draggingAccount;
    const targetIndex = active ? dragTargetIndex(active, dy) : -1;
    setDraggingAccount(null);
    dragLayoutsRef.current = {};
    if (!active) return;
    const fromIndex = ordered.findIndex((account) => account.email === active.email);
    if (fromIndex < 0) return;
    if (targetIndex === fromIndex) return;
    const emails = ordered.map((account) => account.email);
    const [moved] = emails.splice(fromIndex, 1);
    emails.splice(targetIndex, 0, moved);
    saveAccountOrder(emails);
  };

  const previewOrder = draggingAccount
    ? (() => {
        const emails = ordered.map((account) => account.email);
        const fromIndex = emails.indexOf(draggingAccount.email);
        if (fromIndex < 0) return emails;
        const [moved] = emails.splice(fromIndex, 1);
        const targetIndex = Math.max(
          0,
          Math.min(emails.length, draggingAccount.targetIndex),
        );
        emails.splice(targetIndex, 0, moved);
        return emails;
      })()
    : ordered.map((account) => account.email);
  const targetTopByEmail = new Map<string, number>();
  if (draggingAccount) {
    let cursor = 0;
    for (const email of previewOrder) {
      targetTopByEmail.set(email, cursor);
      const layout = dragLayoutsRef.current[email];
      cursor += (layout?.height ?? 0) + ACCOUNT_CARD_GAP;
    }
  }

  const statusTone = (status: string) =>
    status === "running"
      ? theme.colors.statusSuccess
      : status === "idle"
        ? theme.colors.statusWarning
        : theme.colors.foregroundMuted;

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        scrollEnabled={!draggingAccount}
      >
        <Pressable
          style={styles.inner}
          onPress={() => {
            if (sessionFilter.startsWith("account:")) setSessionFilter("all");
          }}
        >
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={styles.title}>{t("app.title")}</Text>
              <Text style={styles.faint}>
                {lastProbe
                  ? t("header.lastProbe", {
                      time: `${fmtClock(lastProbe)} · ${fmtAgo(lastProbe, t)}`,
                    })
                  : t("header.neverProbed")}
                {" · "}
                {t("header.autoRefreshEvery", { minutes: refreshMinutes })}
              </Text>
            </View>
          </View>

          <View style={styles.controlBar}>
            <View style={styles.controlItem}>
              <Icon
                name="SlidersHorizontal"
                size={14}
                color={theme.colors.accent}
              />
              <Text style={styles.controlLabel}>{t("control.mode")}</Text>
              <View style={styles.segment}>
                {(
                  [
                    ["manual", t("mode.manual")],
                    ["auto", t("mode.auto")],
                    ["loadbalance", t("mode.loadbalance")],
                  ] as const
                ).map(([value, label]) => {
                  const active = mode === value;
                  return (
                    <Pressable
                      key={value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={t("control.switchModeA11y", { mode: label })}
                      disabled={modeMutation.isPending}
                      onPress={() => {
                        if (active) return;
                        modeMutation.mutate({ mode: value });
                      }}
                      style={[styles.segmentItem, active ? styles.segmentItemActive : null]}
                    >
                      <Text
                        style={[styles.segmentText, active ? styles.segmentTextActive : null]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {mode === "manual" ? (
              <>
                <View style={styles.controlDivider} />
                <View style={styles.controlItem}>
                  <Icon
                    name="ShieldCheck"
                    size={14}
                    color={guardEnabled ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                  <Text style={styles.controlLabel}>{t("control.lockCurrent")}</Text>
                  <Toggle
                    checked={guardEnabled}
                    disabled={modeMutation.isPending}
                    onChange={() =>
                      modeMutation.mutate({
                        mode: "manual",
                        guardEnabled: !guardEnabled,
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
              </>
            ) : null}

            <View style={styles.controlDivider} />

            <View style={styles.controlItem}>
              <Icon
                name="BarChart3"
                size={14}
                color={showClaudeUsage ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={styles.controlLabel}>{t("control.claudeUsage")}</Text>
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

            <View style={styles.controlDivider} />

            <View style={styles.refreshControl}>
              <Text style={styles.faint}>{t("control.autoRefresh")}</Text>
              <View style={styles.segment}>
                {REFRESH_PRESETS.map((minutes) => {
                  const active = refreshMinutes === minutes;
                  return (
                    <Pressable
                      key={minutes}
                      accessibilityRole="button"
                      accessibilityLabel={t("control.refreshEveryA11y", { minutes })}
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
              label={t("control.refreshAll")}
              disabled={busy}
              color={theme.colors.foreground}
              background={theme.colors.surface2}
              onPress={() => refreshMutation.mutate(null)}
              size={28}
            />

            <View style={{ flex: 1 }} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                showControlInfo ? t("control.detailsCollapse") : t("control.detailsExpand")
              }
              onPress={() => setShowControlInfo((value) => !value)}
              style={({ pressed }) => [styles.controlInfoBtn, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Text style={styles.controlInfoText}>
                {showControlInfo ? t("control.collapse") : t("control.details")}
              </Text>
              <Icon
                name={showControlInfo ? "ChevronUp" : "ChevronDown"}
                size={13}
                color={theme.colors.foregroundMuted}
              />
            </Pressable>
          </View>

          {showControlInfo ? (
            <View style={styles.controlInfo}>
              {mode === "manual" ? (
                <>
                  <Text style={styles.faint}>
                    {t("info.manual")}
                    {guardEnabled ? t("info.manualGuardOn") : t("info.manualGuardOff")}
                    {guardEnabled && pinnedAccount
                      ? t("info.fixedPinned", { account: pinnedAccount })
                      : ""}
                  </Text>
                  {guardEnabled && lastGuardRestore ? (
                    <Text style={[styles.faint, { color: theme.colors.statusWarning }]}>
                      {t("info.recentRestore", {
                        from: lastGuardRestore.overwrittenBy ?? "?",
                        to: lastGuardRestore.restoredTo,
                        ago: fmtAgo(lastGuardRestore.at, t),
                      })}
                    </Text>
                  ) : null}
                </>
              ) : mode === "auto" ? (
                <>
                  <Text style={styles.faint}>
                    {t("info.autoDesc")}
                    {excludedCount > 0
                      ? t("info.autoExcluded", { count: excludedCount })
                      : ""}
                  </Text>
                  <Text style={styles.faint}>
                    {autoQuery.data?.lastSwitch
                      ? t("info.lastSwitch", {
                          from: autoQuery.data.lastSwitch.from ?? "?",
                          to: autoQuery.data.lastSwitch.to,
                          ago: fmtAgo(autoQuery.data.lastSwitch.at, t),
                        })
                      : autoQuery.data?.lastEvent ?? t("info.autoNotTriggered")}
                  </Text>
                  {lastGuardRestore ? (
                    <Text style={[styles.faint, { color: theme.colors.statusWarning }]}>
                      {t("info.recentRestore", {
                        from: lastGuardRestore.overwrittenBy ?? "?",
                        to: lastGuardRestore.restoredTo,
                        ago: fmtAgo(lastGuardRestore.at, t),
                      })}
                    </Text>
                  ) : null}
                </>
              ) : (
                <Text style={styles.faint}>
                  {t("info.loadBalance")}
                </Text>
              )}
            </View>
          ) : null}

          {mode !== "loadbalance" && conflictingExternals.length > 0 ? (
            <View style={styles.warnBox}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="TriangleAlert" size={14} color={theme.colors.statusWarning} />
                <Text style={styles.warnTitle}>
                  {t("warning.externalTitle", { count: conflictingExternals.length })}
                </Text>
              </View>
              <Text style={styles.faint}>
                {t("warning.externalDesc")}
              </Text>
              {conflictingExternals.map((proc) => (
                <Text key={proc.pid} style={styles.faint} numberOfLines={1}>
                  {t("warning.externalLine", {
                    pid: proc.pid,
                    email: proc.email ?? t("common.unknownAccount"),
                    cwd: baseName(proc.cwd),
                  })}
                </Text>
              ))}
            </View>
          ) : null}

          <View style={styles.columns}>
            <View style={styles.accountsColumn}>
              <View style={styles.columnHeader}>
                <View style={{ gap: 2 }}>
                  <Text style={styles.sectionTitle}>{t("account.title")}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("account.importCurrentA11y")}
                  disabled={importAccountMutation.isPending}
                  onPress={() => importAccountMutation.mutate()}
                  style={({ pressed }) => [
                    styles.pill,
                    { opacity: importAccountMutation.isPending ? 0.45 : pressed ? 0.7 : 1 },
                  ]}
                >
                  <Text style={styles.pillText}>{t("account.importCurrent")}</Text>
                </Pressable>
              </View>
              {ordered.length === 0 ? (
                <Text style={styles.empty}>{t("account.empty")}</Text>
              ) : (
                <View style={styles.accountStack}>
                  {ordered.map((account) => {
                const isCurrent = account.email === current;
                const participating = !excludedEmails.has(account.email.toLowerCase());
                const boundCount =
                  boundCountByEmail.get(account.email.trim().toLowerCase()) ?? 0;
                const isDragging = draggingAccount?.email === account.email;
                const baseLayout = draggingAccount
                  ? dragLayoutsRef.current[account.email]
                  : undefined;
                const targetTop = targetTopByEmail.get(account.email);
                const shift =
                  draggingAccount &&
                  !isDragging &&
                  baseLayout &&
                  targetTop !== undefined
                    ? targetTop - baseLayout.y
                    : 0;
                const accountFilter = `account:${account.email}`;
                const accountSelected = sessionFilter === accountFilter;
                return (
                  <View
                    key={account.email}
                    style={{
                      position: "relative",
                      zIndex: isDragging ? 20 : undefined,
                      height:
                        isDragging && draggingAccount
                          ? draggingAccount.height
                          : undefined,
                    }}
                  >
                    <View
                      style={[
                        { gap: 8 },
                        isDragging && draggingAccount
                          ? {
                              position: "absolute",
                              left: 0,
                              right: 0,
                              top: 0,
                              height: draggingAccount.height,
                              zIndex: 30,
                              elevation: 12,
                              opacity: 0.97,
                              transform: [
                                { translateY: draggingAccount.dy },
                                { scale: 0.98 },
                              ],
                            }
                          : shift !== 0
                            ? { transform: [{ translateY: shift }] }
                            : null,
                      ]}
                    >
                  <Pressable
                    onLayout={(event) => {
                      const height = event.nativeEvent.layout.height;
                      if (height > 0) cardHeightsRef.current[account.email] = height;
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: accountSelected }}
                    accessibilityLabel={t("account.filterA11y", { email: account.email })}
                    onPress={(event) => {
                      event.stopPropagation?.();
                      toggleSessionFilter(accountFilter);
                    }}
                    style={[
                      styles.card,
                      accountSelected ? { borderColor: theme.colors.accent } : null,
                      isDragging
                        ? {
                            borderColor: theme.colors.accent,
                          }
                        : null,
                    ]}
                  >
                    <View style={styles.cardHeader}>
                      <AccountDragHandle
                        disabled={settings.status !== "ready" || settings.saving}
                        theme={theme}
                        label={t("account.dragA11y", { email: account.email })}
                        onDragStart={() => startAccountDrag(account.email)}
                        onDragMove={moveAccountDrag}
                        onDragEnd={finishAccountDrag}
                      />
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
                              <Text style={styles.usingText}>{t("account.inUse")}</Text>
                            </View>
                          ) : null}
                          {boundCount > 0 ? (
                            <View style={styles.boundBadge}>
                              <Text style={styles.boundBadgeText}>
                                {t("account.boundCount", { count: boundCount })}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </View>
                      <View style={styles.cardActions}>
                        {mode !== "manual" ? (
                          <View style={styles.autoInline}>
                            <Toggle
                              checked={participating}
                              disabled={participationMutation.isPending}
                              onChange={() =>
                                participationMutation.mutate({
                                  email: account.email,
                                  enabled: !participating,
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
                          label={t("account.refreshA11y", { email: account.email })}
                          disabled={busy}
                          color={theme.colors.foregroundMuted}
                          background={theme.colors.surface2}
                          onPress={() => refreshMutation.mutate(account.email)}
                          size={26}
                        />
                        {!isCurrent && mode !== "loadbalance" ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t("account.switchA11y", {
                              email: account.email,
                            })}
                            disabled={busy}
                            onPress={() => switchMutation.mutate(account.email)}
                            style={({ pressed }) => [
                              styles.switchBtn,
                              { opacity: busy ? 0.45 : pressed ? 0.6 : 1 },
                            ]}
                          >
                            <Text style={styles.switchBtnText}>{t("account.switch")}</Text>
                          </Pressable>
                        ) : null}
                        <IconButton
                          icon="Trash2"
                          label={t("account.deleteA11y", { email: account.email })}
                          disabled={busy}
                          color={theme.colors.statusDanger}
                          background={theme.colors.surface2}
                          onPress={() => setDeleteConfirmEmail(account.email)}
                          size={26}
                        />
                      </View>
                    </View>

                    <AccountTuningEditor
                      email={account.email}
                      multiplier={account.multiplier ?? 1}
                      weeklyReserve={account.weeklyReserve ?? 0}
                      priority={account.priority ?? 1}
                      planTier={account.planTier ?? null}
                      metaText={`${fmtAdded(account.addedAt, t)}${account.fresh ? "" : t("account.cachedSuffix")} · ${fmtAgo(account.at, t)}`}
                      compact={layout.compact}
                      theme={theme}
                      disabled={accountTuningMutation.isPending}
                      onSave={(input) => accountTuningMutation.mutate(input)}
                    />

                    <View style={styles.quotaGrid}>
                      <QuotaTile
                        label={t("quota.gemini5h")}
                        value={account.five}
                        reset={account.fiveReset}
                        disabled={account.fiveDisabled}
                        theme={theme}
                        compact={layout.compact}
                        sampledAt={account.at}
                        durationMs={FIVE_HOUR_MS}
                      />
                      <QuotaTile
                        label={t("quota.geminiWeekly")}
                        value={account.weekly}
                        reset={account.weeklyReset}
                        disabled={account.weeklyDisabled}
                        theme={theme}
                        compact={layout.compact}
                        sampledAt={account.at}
                        durationMs={WEEK_MS}
                      />
                      {showClaudeUsage ? (
                        <>
                          <QuotaTile
                            label={t("quota.claude5h")}
                            value={account.thirdFive}
                            reset={account.thirdFiveReset}
                            disabled={account.thirdFiveDisabled}
                            theme={theme}
                            compact={layout.compact}
                            sampledAt={account.at}
                            durationMs={FIVE_HOUR_MS}
                          />
                          <QuotaTile
                            label={t("quota.claudeWeekly")}
                            value={account.thirdWeekly}
                            reset={account.thirdWeeklyReset}
                            disabled={account.thirdWeeklyDisabled}
                            theme={theme}
                            compact={layout.compact}
                            sampledAt={account.at}
                            durationMs={WEEK_MS}
                          />
                        </>
                      ) : null}
                    </View>
                  </Pressable>
                  {deleteConfirmEmail === account.email && !draggingAccount ? (
                    <View
                      style={[
                        styles.deleteConfirm,
                        { borderColor: theme.colors.statusDanger },
                      ]}
                    >
                      <Text style={styles.deleteConfirmText}>
                        {t("account.deleteConfirm", { email: account.email })}
                      </Text>
                      <View style={styles.deleteConfirmActions}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setDeleteConfirmEmail(null)}
                          style={styles.deleteConfirmCancel}
                        >
                          <Text style={styles.deleteConfirmCancelText}>
                            {t("account.deleteCancel")}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={deleteAccountMutation.isPending}
                          onPress={() =>
                            deleteAccountMutation.mutate(account.email)
                          }
                          style={[
                            styles.deleteConfirmButton,
                            {
                              backgroundColor: theme.colors.statusDanger,
                              opacity: deleteAccountMutation.isPending ? 0.45 : 1,
                            },
                          ]}
                        >
                          <Text style={styles.deleteConfirmButtonText}>
                            {t("account.deleteConfirmButton")}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                  {accountSelected &&
                  !draggingAccount &&
                  deleteConfirmEmail !== account.email ? (
                    <AccountHistoryChart
                      email={account.email}
                      theme={theme}
                      layout={layout}
                    />
                  ) : null}
                  </View>
                  </View>
                );
              })}
                  {draggingAccount &&
                  targetTopByEmail.has(draggingAccount.email) ? (
                    <View
                      pointerEvents="none"
                      style={[
                        styles.dropPlaceholder,
                        {
                          position: "absolute",
                          left: 0,
                          right: 0,
                          top: targetTopByEmail.get(draggingAccount.email),
                          height: draggingAccount.height,
                        },
                      ]}
                    />
                  ) : null}
                </View>
              )}
              {accountsQuery.error ? (
                <Text style={styles.error}>
                  {t("account.loadFailed", { error: String(accountsQuery.error) })}
                </Text>
              ) : null}
            </View>

            <View style={styles.sessionsColumn}>
              <View style={styles.columnHeader}>
                <View style={{ gap: 2 }}>
                  <Text style={styles.sectionTitle}>{t("session.title")}</Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {sessionFilterActive ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("session.clearFilterA11y")}
                      onPress={() => setSessionFilter("all")}
                      style={[styles.pill, styles.pillActive]}
                    >
                      <Text style={[styles.pillText, styles.pillTextActive]}>
                        {t("session.clearFilter")}
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      showClosed ? t("session.hideClosedA11y") : t("session.showClosedA11y")
                    }
                    onPress={() => setShowClosed((value) => !value)}
                    style={[styles.pill, showClosed ? styles.pillActive : null]}
                  >
                    <Text style={[styles.pillText, showClosed ? styles.pillTextActive : null]}>
                      {t("session.closed")}
                    </Text>
                  </Pressable>
                  <IconButton
                    icon="RefreshCw"
                    label={t("session.refreshList")}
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
                  label={t("session.statAll")}
                  value={sessions.length}
                  color={theme.colors.foreground}
                  theme={theme}
                  active={sessionFilter === "all"}
                  onPress={() => setSessionFilter("all")}
                />
                <StatTile
                  label={t("session.statRunning")}
                  value={runningCount}
                  color={theme.colors.statusSuccess}
                  theme={theme}
                  active={sessionFilter === "status:running"}
                  onPress={() => toggleSessionFilter("status:running")}
                />
                <StatTile
                  label={t("session.statIdle")}
                  value={idleCount}
                  color={theme.colors.statusWarning}
                  theme={theme}
                  active={sessionFilter === "status:idle"}
                  onPress={() => toggleSessionFilter("status:idle")}
                />
                <StatTile
                  label={t("session.statBound")}
                  value={boundSessionCount}
                  color={theme.colors.accent}
                  theme={theme}
                  active={sessionFilter === "bound"}
                  onPress={() => toggleSessionFilter("bound")}
                />
                <StatTile
                  label={t("session.statQuotaError")}
                  value={quotaErrorCount}
                  color={theme.colors.statusDanger}
                  theme={theme}
                  active={sessionFilter === "quotaError"}
                  onPress={() => toggleSessionFilter("quotaError")}
                />
              </View>

              {sessionCountByAccount.length > 0 ? (
                <View style={styles.statChips}>
                  {sessionCountByAccount.map(([email, count]) => {
                    const key = `account:${email}`;
                    const active = sessionFilter === key;
                    return (
                      <Pressable
                        key={email}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={t("session.accountFilterA11y", { email })}
                        onPress={() => toggleSessionFilter(key)}
                        style={[styles.statChip, active ? styles.statChipActive : null]}
                      >
                        <Text
                          style={[
                            styles.statChipText,
                            active ? styles.statChipTextActive : null,
                          ]}
                          numberOfLines={1}
                        >
                          {email === t("common.unrecognized") ? email : email.split("@")[0]} ·{" "}
                          {count}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

          {sessions.length === 0 ? (
            <Text style={styles.empty}>{t("session.noSessions")}</Text>
          ) : filteredSessions.length === 0 ? (
            <Text style={styles.empty}>{t("session.noFilterMatch")}</Text>
          ) : (
            <View style={styles.sessionGrid}>
              {filteredSessions.map((session) => {
              const picked = selected.has(session.id);
              const pickerOpen = bindingSessionId === session.id;
              const bound = session.boundAccount;
              const loadBalanceAssigned = session.bindingSource === "loadbalance";
              const boundPending = isBoundPending(session);
              const unboundStale = isUnboundStale(session);
              const statusFilter = `status:${session.status}`;
              const statusActive = sessionFilter === statusFilter;
              const modelLabel = session.model ?? t("session.modelUnknown");
              const modelFilter = `model:${modelLabel}`;
              const modelFilterActive = sessionFilter === modelFilter;
              const boundFilter = loadBalanceAssigned ? "bound:loadbalance" : "bound:manual";
              const boundFilterActive =
                sessionFilter === "bound" || sessionFilter === boundFilter;
              const pendingFilterActive = sessionFilter === "pending";
              const staleFilterActive = sessionFilter === "stale";
              const accountLine = bound
                ? session.account === bound
                  ? t("session.fixedAccount", { account: bound })
                  : session.account
                    ? t("session.fixedCurrent", {
                        bound,
                        account: session.account,
                      })
                    : t("session.fixedStatus", {
                        bound,
                        status:
                          session.status === "running"
                            ? t("session.unknown")
                            : t("session.unloaded"),
                      })
                : t("session.accountLine", {
                    account:
                      session.account ??
                      (session.status === "running"
                        ? t("session.unknown")
                        : t("session.unloaded")),
                  });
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
                      accessibilityLabel={t("session.selectA11y", { short: session.short })}
                      onPress={(event) => {
                        event.stopPropagation?.();
                        toggleSelected(session.id);
                      }}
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
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: statusActive }}
                            accessibilityLabel={t("session.filterStatusA11y", {
                              status: session.status,
                            })}
                            onPress={(event) => {
                              event.stopPropagation();
                              toggleSessionFilter(statusFilter);
                            }}
                            style={[
                              styles.statusPill,
                              { borderColor: statusTone(session.status) },
                              statusActive ? styles.badgeActive : null,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusText,
                                {
                                  color: statusActive
                                    ? theme.colors.accentForeground
                                    : statusTone(session.status),
                                },
                              ]}
                            >
                              {session.status.toUpperCase()}
                            </Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ selected: modelFilterActive }}
                            accessibilityLabel={t("session.filterModelA11y", {
                              model: modelLabel,
                            })}
                            onPress={(event) => {
                              event.stopPropagation();
                              toggleSessionFilter(modelFilter);
                            }}
                            style={[
                              styles.modelBadge,
                              modelFilterActive ? styles.badgeActive : null,
                            ]}
                          >
                            <Text
                              style={[
                                styles.modelBadgeText,
                                modelFilterActive ? styles.badgeActiveText : null,
                              ]}
                              numberOfLines={1}
                            >
                              {modelLabel}
                            </Text>
                          </Pressable>
                          {session.thinking ? (
                            <View style={styles.thinkingBadge}>
                              <Text style={styles.thinkingBadgeText} numberOfLines={1}>
                                {t("session.thinkingBadge", {
                                  level: thinkingLevelLabel(session.thinking, t),
                                })}
                              </Text>
                            </View>
                          ) : null}
                          <Text style={styles.faint} numberOfLines={1}>
                            {baseName(session.cwd)} · {fmtAgo(session.last, t)}
                          </Text>
                          {bound ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ selected: boundFilterActive }}
                              accessibilityLabel={
                                loadBalanceAssigned
                                  ? t("session.filterBalanceA11y")
                                  : t("session.filterPinnedA11y")
                              }
                              onPress={(event) => {
                                event.stopPropagation();
                                toggleSessionFilter(boundFilter);
                              }}
                              style={[
                                styles.boundBadge,
                                boundFilterActive ? styles.badgeActive : null,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.boundBadgeText,
                                  boundFilterActive ? styles.badgeActiveText : null,
                                ]}
                              >
                                {loadBalanceAssigned
                                  ? t("session.badgeLoadBalance")
                                  : t("session.badgePinned")}
                              </Text>
                            </Pressable>
                          ) : null}
                          {boundPending ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ selected: pendingFilterActive }}
                              accessibilityLabel={t("session.filterPendingA11y")}
                              onPress={(event) => {
                                event.stopPropagation();
                                toggleSessionFilter("pending");
                              }}
                              style={[
                                styles.staleBadge,
                                pendingFilterActive ? styles.badgeActive : null,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.staleBadgeText,
                                  pendingFilterActive ? styles.badgeActiveText : null,
                                ]}
                              >
                                {t("session.badgePending")}
                              </Text>
                            </Pressable>
                          ) : null}
                          {unboundStale ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityState={{ selected: staleFilterActive }}
                              accessibilityLabel={t("session.filterStaleA11y")}
                              onPress={(event) => {
                                event.stopPropagation();
                                toggleSessionFilter("stale");
                              }}
                              style={[
                                styles.staleBadge,
                                staleFilterActive ? styles.badgeActive : null,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.staleBadgeText,
                                  staleFilterActive ? styles.badgeActiveText : null,
                                ]}
                              >
                                {t("session.badgeStale")}
                              </Text>
                            </Pressable>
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
                      accessibilityLabel={t("session.setPinA11y", {
                        short: session.short,
                      })}
                      disabled={bindMutation.isPending}
                      onPress={(event) => {
                        event.stopPropagation?.();
                        setBindingSessionId(pickerOpen ? null : session.id);
                      }}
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
                        {bound ? t("session.rebind") : t("session.pin")}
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
                          {t("session.bindHint")}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t("session.closePickerA11y")}
                          onPress={(event) => {
                            event.stopPropagation?.();
                            setBindingSessionId(null);
                          }}
                        >
                          <Text style={styles.faint}>{t("session.collapse")}</Text>
                        </Pressable>
                      </View>

                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("session.followGlobalA11y")}
                        disabled={bindMutation.isPending}
                        onPress={(event) => {
                          event.stopPropagation?.();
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
                          <Text style={styles.bindOptionTitle}>
                            {t("session.followGlobal")}
                          </Text>
                          <Text style={styles.faint} numberOfLines={1}>
                            {t("session.currentGlobal", {
                              account: targetAccount ?? t("session.unknown"),
                            })}
                          </Text>
                        </View>
                        {!bound ? (
                          <Icon name="Check" size={14} color={theme.colors.accent} />
                        ) : null}
                      </Pressable>

                      {ordered.map((account) => {
                        const active = bound === account.email;
                        const fiveLabel = account.fiveDisabled
                          ? t("common.unavailable")
                          : fmtPct(account.five);
                        const weeklyLabel = account.weeklyDisabled
                          ? t("common.unavailable")
                          : fmtPct(account.weekly);
                        return (
                          <Pressable
                            key={account.email}
                            accessibilityRole="button"
                            accessibilityLabel={t("session.pinToA11y", {
                              email: account.email,
                            })}
                            disabled={bindMutation.isPending}
                            onPress={(event) => {
                              event.stopPropagation?.();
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
                                {t("session.pinOptionQuota", {
                                  five: fiveLabel,
                                  weekly: weeklyLabel,
                                })}
                                {account.email === current
                                  ? t("session.currentGlobalSuffix")
                                  : ""}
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
                  {t("session.loadFailed", { error: String(sessionsQuery.error) })}
                </Text>
              ) : null}
            </View>
          </View>
        </Pressable>
      </ScrollView>

      {selected.size > 0 ? (
        <View style={styles.bottomBar}>
          <View style={styles.bottomInner}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.bottomCount}>
                {t("session.selectedCount", { count: selected.size })}
              </Text>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: resume }}
                  accessibilityLabel={t("session.sendAfterReloadA11y")}
                  onPress={() => setResume((value) => !value)}
                >
                  <Text style={styles.resumeToggle}>
                    {resume ? "☑" : "☐"} {t("session.sendAfterReload")}
                  </Text>
                </Pressable>
                {resume ? (
                  <TextInput
                    accessibilityLabel={t("session.customReloadA11y")}
                    value={promptDraft}
                    onChangeText={setPromptDraft}
                    onBlur={() => persistReloadPrompt(promptDraft)}
                    placeholder={t("session.reloadPlaceholder")}
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={styles.resumeInput}
                  />
                ) : null}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("session.reloadSelectedA11y")}
              disabled={busy || selected.size === 0}
              onPress={() => {
                persistReloadPrompt(promptDraft);
                reloadMutation.mutate({
                  ids: Array.from(selected),
                  resume,
                  prompt: promptDraft.trim() || t("common.continue"),
                });
              }}
              style={({ pressed }) => [
                styles.primary,
                busy || selected.size === 0 ? styles.primaryDisabled : null,
                pressed ? { opacity: 0.8 } : null,
              ]}
            >
              <Text style={styles.primaryText}>
              {reloadMutation.isPending ? t("session.reloading") : t("session.reload")}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}
