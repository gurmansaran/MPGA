// Small building blocks used by every screen.

import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps, ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, shadow, space } from "@/lib/theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.section}>{children}</Text>
      {right}
    </View>
  );
}

export function Pill({ label, color, soft, icon }: { label: string; color: string; soft: string; icon?: IconName }) {
  return (
    <View style={[styles.pill, { backgroundColor: soft }]}>
      {icon && <Ionicons name={icon} size={12} color={color} />}
      <Text style={[styles.pillText, { color }]}>{label}</Text>
    </View>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ label, onPress, variant = "primary", icon, busy, disabled, small }: {
  label: string; onPress: () => void; variant?: Variant; icon?: IconName; busy?: boolean; disabled?: boolean; small?: boolean;
}) {
  const v = buttonColors[variant];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.button, small && styles.buttonSmall, { backgroundColor: v.bg, borderColor: v.border, opacity: off ? 0.55 : pressed ? 0.8 : 1 }]}
    >
      {busy ? <ActivityIndicator size="small" color={v.fg} /> : icon ? <Ionicons name={icon} size={small ? 14 : 16} color={v.fg} /> : null}
      <Text style={[styles.buttonText, small && styles.buttonTextSmall, { color: v.fg }]}>{label}</Text>
    </Pressable>
  );
}

const buttonColors: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.brand, fg: "#FFFFFF", border: colors.brand },
  secondary: { bg: colors.card, fg: colors.brandDark, border: colors.line },
  ghost: { bg: "transparent", fg: colors.muted, border: "transparent" },
  danger: { bg: colors.dangerSoft, fg: colors.danger, border: colors.dangerSoft },
};

export function ProgressBar({ value, color = colors.gold, height = 12 }: { value: number; color?: string; height?: number }) {
  return (
    <View style={[styles.track, { height, borderRadius: height / 2 }]}>
      <View style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height, borderRadius: height / 2, backgroundColor: color }} />
    </View>
  );
}

export function Banner({ text, tone = "danger" }: { text: string; tone?: "danger" | "warn" | "info" }) {
  const c = tone === "danger" ? [colors.dangerSoft, colors.danger] : tone === "warn" ? [colors.warnSoft, colors.warn] : [colors.waterSoft, colors.water];
  return (
    <View style={[styles.banner, { backgroundColor: c[0] }]}>
      <Ionicons name={tone === "info" ? "information-circle" : "alert-circle"} size={18} color={c[1]} />
      <Text style={[styles.bannerText, { color: c[1] }]}>{text}</Text>
    </View>
  );
}

export function Muted({ children, style }: { children: ReactNode; style?: object }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.md, padding: space.lg, ...shadow },
  sectionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: space.xl, marginBottom: space.sm },
  section: { fontSize: 18, fontWeight: "800", color: colors.ink },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  pillText: { fontSize: 12, fontWeight: "700" },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 11, borderRadius: radius.pill, borderWidth: 1, minHeight: 44 },
  buttonSmall: { paddingHorizontal: 12, paddingVertical: 7, minHeight: 36 },
  buttonText: { fontSize: 15, fontWeight: "700" },
  buttonTextSmall: { fontSize: 13 },
  track: { backgroundColor: "#EDEFE8", overflow: "hidden", width: "100%" },
  banner: { flexDirection: "row", gap: 8, alignItems: "flex-start", padding: space.md, borderRadius: radius.md, marginBottom: space.md },
  bannerText: { flex: 1, fontSize: 14, fontWeight: "600" },
  muted: { color: colors.muted, fontSize: 13 },
});
