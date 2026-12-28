import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { accountHistoryRpc } from "../shared/agy";
import { useT } from "./messages";

const CHART_HEIGHT = 88;

function formatHistoryTime(ms: number): string {
  const date = new Date(ms);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${month}/${day} ${hours}:${minutes}`;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export function AccountHistoryChart({
  email,
  theme,
  layout,
}: {
  email: string;
  theme: PluginScreenProps["theme"];
  layout: PluginScreenProps["layout"];
}) {
  const fetchHistory = useRpc(accountHistoryRpc);
  const { t } = useT();
  const [plotWidth, setPlotWidth] = useState(0);
  const historyQuery = useQuery({
    queryKey: ["agy-switch", "account-history", email],
    queryFn: () => fetchHistory({ email }),
    refetchInterval: 30000,
    staleTime: 15000,
  });
  const samples = (historyQuery.data?.samples ?? []).filter(
    (sample) => sample.five !== null || sample.weekly !== null,
  );
  const count = samples.length;
  const xFor = (index: number) =>
    count <= 1 ? plotWidth / 2 : (index / (count - 1)) * plotWidth;
  const yFor = (used: number) =>
    (1 - clampPct(used) / 100) * CHART_HEIGHT;
  const series = [
    {
      key: "five" as const,
      resetKey: "fiveReset" as const,
      color: theme.colors.accent,
      label: t("account.history.five"),
    },
    {
      key: "weekly" as const,
      resetKey: "weeklyReset" as const,
      color: theme.colors.statusWarning,
      label: t("account.history.weekly"),
    },
  ];
  const segments: Array<{
    key: string;
    color: string;
    left: number;
    top: number;
    width: number;
    angle: number;
  }> = [];
  const dots: Array<{ key: string; color: string; left: number; top: number }> = [];
  if (plotWidth > 0 && count > 0) {
    for (const item of series) {
      let previous: { x: number; y: number; reset: number | null } | null = null;
      let lastPoint: { x: number; y: number } | null = null;
      for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index];
        const remaining = sample[item.key];
        if (remaining === null || !Number.isFinite(remaining)) {
          previous = null;
          continue;
        }
        const current = {
          x: xFor(index),
          y: yFor(100 - remaining),
          reset: sample[item.resetKey],
        };
        if (previous && previous.reset === current.reset) {
          const dx = current.x - previous.x;
          const dy = current.y - previous.y;
          const length = Math.hypot(dx, dy);
          if (length > 0.1) {
            segments.push({
              key: `${item.key}-${index}`,
              color: item.color,
              left: (previous.x + current.x) / 2 - length / 2,
              top: (previous.y + current.y) / 2 - 1,
              width: length,
              angle: Math.atan2(dy, dx),
            });
          }
        }
        lastPoint = { x: current.x, y: current.y };
        previous = current;
      }
      if (lastPoint) {
        const point = lastPoint;
        dots.push({
          key: `${item.key}-dot`,
          color: item.color,
          left: point.x - 3,
          top: point.y - 3,
        });
      }
    }
  }
  const compact = layout.compact;
  return (
    <View
      style={{
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        backgroundColor: theme.colors.surface1,
        padding: compact ? 10 : 12,
        gap: 8,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: 12,
            fontWeight: "600",
          }}
        >
          {t("account.history.title")}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {series.map((item) => (
            <View
              key={item.key}
              style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
            >
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: item.color,
                }}
              />
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: 9,
                }}
              >
                {item.label}
              </Text>
            </View>
          ))}
        </View>
      </View>
      {historyQuery.isLoading ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {t("account.history.loading")}
        </Text>
      ) : historyQuery.error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 10 }}>
          {t("account.history.loadFailed", {
            error: String(historyQuery.error),
          })}
        </Text>
      ) : count === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {t("account.history.empty")}
        </Text>
      ) : (
        <>
          <View
            style={{
              height: CHART_HEIGHT,
              flexDirection: "row",
              gap: 6,
            }}
          >
            <View
              style={{
                width: 28,
                justifyContent: "space-between",
                alignItems: "flex-end",
              }}
            >
              {["100%", "50%", "0%"].map((label) => (
                <Text
                  key={label}
                  style={{
                    color: theme.colors.foregroundMuted,
                    fontSize: 8,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {label}
                </Text>
              ))}
            </View>
            <View
              style={{ flex: 1, height: CHART_HEIGHT, position: "relative" }}
              onLayout={(event) =>
                setPlotWidth(event.nativeEvent.layout.width)
              }
            >
              {[0, 0.5, 1].map((ratio) => (
                <View
                  key={ratio}
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: ratio * CHART_HEIGHT,
                    height: 1,
                    backgroundColor: theme.colors.border,
                    opacity: ratio === 0.5 ? 0.6 : 0.9,
                  }}
                />
              ))}
              {segments.map((segment) => (
                <View
                  key={segment.key}
                  style={{
                    position: "absolute",
                    left: segment.left,
                    top: segment.top,
                    width: segment.width,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: segment.color,
                    transform: [{ rotate: `${segment.angle}rad` }],
                  }}
                />
              ))}
              {dots.map((dot) => (
                <View
                  key={dot.key}
                  style={{
                    position: "absolute",
                    left: dot.left,
                    top: dot.top,
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: dot.color,
                  }}
                />
              ))}
            </View>
          </View>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              marginLeft: 34,
              gap: 8,
            }}
          >
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 8.5,
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatHistoryTime(samples[0].at)}
            </Text>
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 8.5,
                textAlign: "center",
              }}
            >
              {t("account.history.samples", { count })}
            </Text>
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 8.5,
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatHistoryTime(samples[count - 1].at)}
            </Text>
          </View>
          {count < 2 ? (
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 9,
              }}
            >
              {t("account.history.collecting")}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}
