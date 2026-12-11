// Buttons for the presenter: jump ahead in time, make it rain, start over.
// They only exist for the demo; the real yard runs on real time and weather.

import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, radius, space } from "@/lib/theme";
import { useYard } from "@/lib/yard";
import { Button, Muted } from "./ui";

export function DemoControls() {
  const { act, state } = useYard();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rainOn = state?.forecast[1]?.source === "demo";
  if (state?.demo === false) return null;   // the hosted server has them off

  const run = async (key: string, action: string, body?: object) => {
    setBusy(key);
    setError(null);
    try { await act(`/api/demo/${action}`, body); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <View style={styles.box}>
      <Pressable onPress={() => setOpen(!open)} style={styles.head} accessibilityRole="button">
        <Ionicons name="game-controller" size={18} color={colors.muted} />
        <Text style={styles.title}>Demo controls</Text>
        {state && state.demoOffsetHours > 0 && <Text style={styles.offset}>+{state.demoOffsetHours} h</Text>}
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
      </Pressable>
      {open && (
        <View style={styles.body}>
          <Muted>Yard time: {state?.nowText}</Muted>
          <View style={styles.row}>
            <Button small variant="secondary" icon="play-forward" label="+2 hours" busy={busy === "2h"} onPress={() => run("2h", "fast-forward", { hours: 2 })} />
            <Button small variant="secondary" icon="play-skip-forward" label="+1 day" busy={busy === "1d"} onPress={() => run("1d", "fast-forward", { hours: 24 })} />
            <Button small variant="secondary" icon="rainy" label={rainOn ? "Cancel rain" : "Rain tomorrow"} busy={busy === "rain"} onPress={() => run("rain", "rain-tomorrow", { off: rainOn })} />
          </View>
          <View style={styles.row}>
            <Button small variant="danger" icon="refresh" label="Reset demo" busy={busy === "reset"} onPress={() => run("reset", "reset")} />
          </View>
          {error && <Text style={styles.error}>{error}</Text>}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: space.xl, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, borderStyle: "dashed" },
  head: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md },
  title: { flex: 1, fontWeight: "700", color: colors.muted },
  offset: { fontWeight: "700", color: colors.flame },
  body: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  error: { color: colors.danger, fontSize: 13 },
});
