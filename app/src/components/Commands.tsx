// What MPGA has asked the sprinkler timer to do, and two buttons a person can
// press at any time: pause the timer (for rain) and stop all watering.

import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, space } from "@/lib/theme";
import type { CommandStatus, CommandView } from "@/lib/types";
import { useYard } from "@/lib/yard";
import { Button, Muted, type IconName } from "./ui";

const STATUS: Record<CommandStatus, { label: string; icon: IconName; color: string }> = {
  scheduled: { label: "Waiting for its time", icon: "time-outline", color: colors.muted },
  sent: { label: "Sent to the timer", icon: "paper-plane-outline", color: colors.water },
  verified: { label: "Confirmed", icon: "checkmark-circle", color: colors.brand },
  not_verified: { label: "Didn't check out", icon: "alert-circle", color: colors.warn },
  blocked: { label: "Blocked by a safety check", icon: "shield-outline", color: colors.danger },
  failed: { label: "The timer refused", icon: "close-circle", color: colors.danger },
  cancelled: { label: "Cancelled", icon: "remove-circle-outline", color: colors.muted },
};

export function Commands({ commands }: { commands: CommandView[] }) {
  const { act } = useYard();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (key: string, body: object, path = "/api/commands") => {
    setBusy(key);
    setError(null);
    try {
      const r = await act<{ ok: boolean; command: { note: string | null } }>(path, body);
      if (!r.ok) setError(r.command.note ?? "Not sent");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setConfirmStop(false);
    }
  };

  return (
    <View style={{ gap: space.sm }}>
      <Text style={styles.title}>Timer commands</Text>
      {commands.length === 0 && <Muted>Nothing sent yet. Approve a suggestion and it shows up here.</Muted>}
      {commands.slice(0, 5).map((c) => {
        const s = STATUS[c.status];
        return (
          <View key={c.id} style={styles.item}>
            <Ionicons name={s.icon} size={16} color={s.color} style={{ marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>{c.text}</Text>
              <Text style={[styles.status, { color: s.color }]}>{s.label}{c.note ? `: ${c.note}` : ""}</Text>
            </View>
            {c.status === "scheduled" && (
              <Button small variant="ghost" label="Cancel" busy={busy === c.id} disabled={!!busy} onPress={() => void send(c.id, {}, `/api/commands/${encodeURIComponent(c.id)}/cancel`)} />
            )}
          </View>
        );
      })}
      {error && <Text style={styles.error}>{error}</Text>}
      <View style={styles.row}>
        <Button small variant="secondary" icon="rainy-outline" label="Pause 48 h" busy={busy === "pause"} disabled={!!busy} onPress={() => void send("pause", { kind: "rain_delay", hours: 48 })} />
        <Button small variant="danger" icon="stop-circle-outline" label={confirmStop ? "Tap again to stop" : "Stop all watering"} busy={busy === "stop"} disabled={!!busy}
          onPress={() => (confirmStop ? void send("stop", { kind: "stop_all" }) : setConfirmStop(true))} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 13, fontWeight: "800", color: colors.ink, marginTop: 4 },
  item: { flexDirection: "row", gap: 8 },
  text: { fontSize: 13, color: colors.ink },
  status: { fontSize: 12, marginTop: 1 },
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  error: { fontSize: 12, color: colors.danger },
});
