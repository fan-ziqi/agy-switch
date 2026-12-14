import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import {
  MAX_REFRESH_MINUTES,
  MIN_REFRESH_MINUTES,
  agySettings,
} from "../shared/settings";

const PRESETS = [5, 15, 30, 60, 120, 240];

export function AgySettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(agySettings);
  const saved =
    settings.status === "ready" ? settings.values.refreshIntervalMinutes : null;
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (saved !== null) setDraft(String(saved));
  }, [saved]);

  const save = async (minutes: number) => {
    if (settings.status !== "ready") return;
    if (
      !Number.isFinite(minutes) ||
      minutes < MIN_REFRESH_MINUTES ||
      minutes > MAX_REFRESH_MINUTES
    ) {
      setError(`请输入 ${MIN_REFRESH_MINUTES} 到 ${MAX_REFRESH_MINUTES} 分钟`);
      return;
    }
    setError(null);
    const ok = await settings.save(
      { refreshIntervalMinutes: Math.round(minutes) },
      settings.revision,
    );
    if (!ok) setError(settings.saveError ?? "保存失败");
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.colors.surface0,
        padding: layout.compact ? 16 : 24,
        gap: 14,
      }}
    >
      <View style={{ gap: 4 }}>
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: theme.fontSize?.lg ?? 17,
            fontWeight: "600",
          }}
        >
          额度定时刷新
        </Text>
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: theme.fontSize?.sm ?? 12,
            lineHeight: (theme.fontSize?.sm ?? 12) * 1.5,
          }}
        >
          每隔这么久探测一次所有 Antigravity 账号的额度。账号列表和聊天里的账号胶囊会跟随显示最新结果。
        </Text>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {PRESETS.map((minutes) => {
          const active = saved === minutes;
          return (
            <Pressable
              key={minutes}
              accessibilityRole="button"
              accessibilityLabel={`每 ${minutes} 分钟刷新`}
              onPress={() => void save(minutes)}
              disabled={settings.saving}
              style={({ pressed }) => ({
                borderWidth: 1,
                borderColor: active ? theme.colors.accent : theme.colors.border,
                backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 7,
                opacity: settings.saving ? 0.5 : pressed ? 0.7 : 1,
              })}
            >
              <Text
                style={{
                  color: active ? theme.colors.accent : theme.colors.foreground,
                  fontSize: theme.fontSize?.sm ?? 12,
                  fontWeight: active ? "600" : "400",
                }}
              >
                {minutes} 分钟
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => void save(Number(draft))}
          keyboardType="number-pad"
          returnKeyType="done"
          placeholder="自定义分钟数"
          placeholderTextColor={theme.colors.foregroundMuted}
          selectionColor={theme.colors.accent}
          style={{
            flex: 1,
            maxWidth: 220,
            color: theme.colors.foreground,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 9,
            paddingHorizontal: 12,
            paddingVertical: 8,
            fontSize: theme.fontSize?.base ?? 14,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="保存刷新间隔"
          onPress={() => void save(Number(draft))}
          disabled={settings.saving}
          style={({ pressed }) => ({
            backgroundColor: theme.colors.accent,
            borderRadius: 9,
            paddingHorizontal: 16,
            paddingVertical: 9,
            opacity: settings.saving ? 0.5 : pressed ? 0.7 : 1,
          })}
        >
          <Text
            style={{
              color: theme.colors.accentForeground,
              fontSize: theme.fontSize?.base ?? 14,
              fontWeight: "600",
            }}
          >
            {settings.saving ? "保存中…" : "保存"}
          </Text>
        </Pressable>
      </View>

      {error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: theme.fontSize?.sm ?? 12 }}>
          {error}
        </Text>
      ) : null}

      {settings.status === "ready" ? (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: theme.fontSize?.sm ?? 12,
          }}
        >
          当前：每 {saved} 分钟刷新一次
        </Text>
      ) : settings.status === "error" || settings.status === "invalid" ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: theme.fontSize?.sm ?? 12 }}>
          {settings.error}
        </Text>
      ) : (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: theme.fontSize?.sm ?? 12,
          }}
        >
          正在读取设置…
        </Text>
      )}
    </View>
  );
}
