// Quests: jobs MPGA hands to people, with XP. Some pay a bonus once the
// sensors prove the fix worked. Badges and recent XP live here too.

import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, Card, Muted, Pill, ProgressBar, SectionTitle } from "@/components/ui";
import { colors, radius, space } from "@/lib/theme";
import type { Quest } from "@/lib/types";
import { useYard } from "@/lib/yard";

export default function QuestsScreen() {
  const { state } = useYard();
  if (!state) return <View style={styles.page}><Muted>Loading…</Muted></View>;
  const open = state.quests.filter((q) => q.status === "open");
  const finished = state.quests.filter((q) => q.status !== "open");
  const g = state.game;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={styles.page}>
      <Card style={{ gap: space.sm }}>
        <Text style={styles.level}>Level {g.level.index + 1}: {g.level.name}</Text>
        <ProgressBar value={g.level.progress} />
        <Muted>{g.xp} XP{g.level.next ? `, ${g.level.next.xp - g.xp} more to ${g.level.next.name}` : ""}</Muted>
      </Card>

      <SectionTitle right={<Muted>{open.length} open</Muted>}>Quests</SectionTitle>
      {open.length === 0 && <Card><Muted>No open quests. MPGA will hand you one when it spots a problem.</Muted></Card>}
      <View style={{ gap: space.md }}>{open.map((q) => <QuestCard key={q.id} q={q} />)}</View>

      {finished.length > 0 && (
        <>
          <SectionTitle>Finished</SectionTitle>
          <View style={{ gap: space.md }}>{finished.map((q) => <QuestCard key={q.id} q={q} />)}</View>
        </>
      )}

      <SectionTitle>Badges</SectionTitle>
      <View style={styles.badges}>
        {g.badges.map((b) => (
          <View key={b.id} style={[styles.badge, !b.earned && styles.badgeLocked]}>
            <View style={[styles.badgeIcon, { backgroundColor: b.earned ? colors.gold : "#E4E7E0" }]}>
              <Ionicons name={b.earned ? "ribbon" : "lock-closed"} size={22} color={b.earned ? colors.ink : colors.muted} />
            </View>
            <Text style={styles.badgeName}>{b.name}</Text>
            <Text style={styles.badgeDesc}>{b.description}</Text>
          </View>
        ))}
      </View>

      <SectionTitle>Where your XP came from</SectionTitle>
      <Card style={{ gap: 6 }}>
        <Row label={`Healthy soil (${g.breakdown.healthyZoneDays} zone-days)`} xp={g.breakdown.fromSoil} />
        <Row label={`Water saved (${g.gallonsSaved} gal)`} xp={g.breakdown.fromWater} />
        {g.recent.map((e, i) => <Row key={i} label={e.text} xp={e.xp} />)}
      </Card>
    </ScrollView>
  );
}

function Row({ label, xp }: { label: string; xp: number }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowXp}>+{xp}</Text>
    </View>
  );
}

function QuestCard({ q }: { q: Quest }) {
  const { act, celebrate } = useYard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = async () => {
    setBusy(true);
    setError(null);
    try {
      await act(`/api/quests/${encodeURIComponent(q.id)}/done`);
      celebrate(`+${q.xp} XP`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card style={[styles.quest, q.status !== "open" && { opacity: 0.85 }]}>
      <View style={styles.questHead}>
        <Text style={styles.questTitle}>{q.title}</Text>
        <Pill label={`+${q.xp} XP`} color={colors.ink} soft={colors.goldSoft} />
      </View>
      {q.status === "open" && q.steps.map((s, i) => (
        <View key={i} style={styles.step}>
          <Text style={styles.stepNum}>{i + 1}</Text>
          <Text style={styles.stepText}>{s}</Text>
        </View>
      ))}
      {q.verifyBonus ? (
        <Muted>{q.status === "verified" ? `Sensors confirmed the fix: +${q.verifyBonus} bonus XP earned.` : `+${q.verifyBonus} bonus XP when the sensors confirm the fix.`}</Muted>
      ) : null}
      {q.status === "open" && <Button label="I did it" icon="checkmark-circle" onPress={done} busy={busy} />}
      {q.status === "done" && <Pill label={q.verifyBonus ? "Done · waiting for the sensors" : "Done"} icon="time" color={colors.water} soft={colors.waterSoft} />}
      {q.status === "verified" && <Pill label="Verified by sensors" icon="checkmark-done" color={colors.brand} soft={colors.brandSoft} />}
      {error && <Text style={{ color: colors.danger }}>{error}</Text>}
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  level: { fontSize: 18, fontWeight: "800", color: colors.ink },
  quest: { gap: space.sm },
  questHead: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  questTitle: { flex: 1, fontSize: 16, fontWeight: "800", color: colors.ink },
  step: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  stepNum: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.brandSoft, color: colors.brandDark, textAlign: "center", lineHeight: 22, fontSize: 12, fontWeight: "800", overflow: "hidden" },
  stepText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.ink },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  badge: { flexBasis: 150, flexGrow: 1, backgroundColor: colors.card, borderRadius: radius.md, padding: space.md, alignItems: "center", gap: 4 },
  badgeLocked: { opacity: 0.6 },
  badgeIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  badgeName: { fontSize: 14, fontWeight: "800", color: colors.ink, textAlign: "center" },
  badgeDesc: { fontSize: 12, color: colors.muted, textAlign: "center" },
  row: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  rowLabel: { flex: 1, fontSize: 13, color: colors.ink },
  rowXp: { fontSize: 13, fontWeight: "800", color: colors.brandDark },
});
