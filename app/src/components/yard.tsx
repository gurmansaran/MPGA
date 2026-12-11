// Pieces of the Yard screen: the player header, zone cards, MPGA's suggestions
// and findings.

import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { getJSON } from "@/lib/api";
import { colors, radius, severityInfo, shadow, space, statusInfo } from "@/lib/theme";
import type { Explanation, Game, Insight, Proposal, Zone } from "@/lib/types";
import { useYard } from "@/lib/yard";
import { MoistureRing, Sparkline } from "./charts";
import { Button, Card, Muted, Pill, ProgressBar, type IconName } from "./ui";

export function PlayerCard({ game }: { game: Game }) {
  const earned = game.badges.filter((b) => b.earned).length;
  const next = game.level.next;
  return (
    <Card style={styles.player}>
      <View style={styles.playerTop}>
        <View style={styles.levelBadge}>
          <Text style={styles.levelNum}>{game.level.index + 1}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.levelName}>{game.level.name}</Text>
          <Text style={styles.levelXp}>{game.xp} XP{next ? ` · ${next.xp - game.xp} to ${next.name}` : " · top level!"}</Text>
        </View>
      </View>
      <ProgressBar value={game.level.progress} />
      <View style={styles.stats}>
        <Stat icon="flame" color={colors.flame} value={`${game.streakDays}`} label={game.streakDays === 1 ? "day keeping the rules" : "days keeping the rules"} />
        <Stat icon="water" color={colors.water} value={`${game.gallonsSaved}`} label="gallons saved" />
        <Stat icon="ribbon" color={colors.gold} value={`${earned}/${game.badges.length}`} label="badges" onPress={() => router.navigate("/quests")} />
      </View>
    </Card>
  );
}

function Stat({ icon, color, value, label, onPress }: { icon: IconName; color: string; value: string; label: string; onPress?: () => void }) {
  return (
    <Pressable style={styles.stat} onPress={onPress} disabled={!onPress}>
      <Ionicons name={icon} size={20} color={color} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </Pressable>
  );
}

export function ZoneCard({ zone }: { zone: Zone }) {
  const s = statusInfo[zone.status];
  return (
    <Pressable onPress={() => router.push({ pathname: "/zone/[id]", params: { id: zone.id } })} style={({ pressed }) => [styles.zone, pressed && { opacity: 0.85 }]}>
      <Text style={styles.zoneName} numberOfLines={2}>{zone.name}</Text>
      <View style={styles.zoneTop}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.zoneMeta} numberOfLines={2}>{zone.plant}{"\n"}{zone.sprinkler}</Text>
          <Pill label={s.label} color={s.color} soft={s.soft} />
        </View>
        <MoistureRing moisture={zone.moisture} full={zone.full} status={zone.status} size={60} />
      </View>
      <Sparkline values={zone.spark} full={zone.full} refill={zone.refill} status={zone.status} width={140} height={34} />
      <View style={styles.zoneFoot}>
        {zone.source === "live" ? <Pill label="LIVE" icon="radio" color={colors.danger} soft={colors.dangerSoft} /> : <Text style={styles.simTag}>simulated</Text>}
        {zone.problems.length > 0 && <Pill label={`${zone.problems.length} to fix`} icon="alert-circle" color={colors.warn} soft={colors.warnSoft} />}
      </View>
      {zone.nextRun && (
        <Text style={styles.zoneNext} numberOfLines={2}>
          Next run: {zone.nextRun.skipped ? "skipped ✓" : zone.nextRun.when}
        </Text>
      )}
    </Pressable>
  );
}

const reasonIcon: Record<Proposal["reason"], IconName> = {
  rule: "hammer", wet: "water", rain: "rainy", asked: "chatbubbles",
  thirsty: "leaf", too_long: "timer", too_short: "timer", poor_data: "pulse",
};
const reasonTitle: Record<Proposal["reason"], string> = {
  rule: "Follow the city rule", wet: "Soil is still wet", rain: "Rain is coming", asked: "From your chat",
  thirsty: "Needs water soon", too_long: "Shorter timer runs", too_short: "Longer timer runs", poor_data: "Check the probe first",
};
const approveLabel: Record<Proposal["kind"], string> = {
  skip: "Approve skip", water: "Approve watering", set_minutes: "Approve change", delay: "Approve pause", check_sensor: "",
};

export function ProposalCard({ p }: { p: Proposal }) {
  const { act, celebrate } = useYard();
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async (yes: boolean) => {
    setBusy(yes ? "yes" : "no");
    setError(null);
    try {
      const r = await act<{ ok?: boolean; command?: { status: string; note: string | null } }>(`/api/proposals/${encodeURIComponent(p.id)}/${yes ? "approve" : "decline"}`);
      if (yes && r.ok === false) setError(`Not sent: ${r.command?.note ?? "the safety checks said no"}`);
      else if (yes) celebrate("+10 XP");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card style={styles.proposal}>
      <View style={styles.proposalHead}>
        <View style={styles.proposalIcon}><Ionicons name={reasonIcon[p.reason]} size={18} color={colors.brandDark} /></View>
        <Text style={styles.proposalTitle}>{reasonTitle[p.reason]}</Text>
        {p.kind !== "check_sensor" && p.gallons !== 0 && (
          p.gallons > 0
            ? <Pill label={`saves ${p.gallons} gal${p.perWeek ? "/week" : ""}`} icon="water" color={colors.water} soft={colors.waterSoft} />
            : <Pill label={`uses ${-p.gallons} gal`} icon="water-outline" color={colors.warn} soft={colors.warnSoft} />
        )}
      </View>
      {p.change && (
        <View style={styles.change}>
          <Text style={styles.changeFrom}>{p.change.from} min</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.brandDark} />
          <Text style={styles.changeTo}>{p.change.to} min</Text>
        </View>
      )}
      <Text style={styles.body}>{p.text}</Text>
      {p.cycles && p.cycles.count > 1 && (
        <View style={styles.rounds}>
          {Array.from({ length: p.cycles.count }, (_, i) => (
            <View key={i} style={styles.roundRow}>
              <View style={[styles.roundBar, { flex: p.cycles!.minutes }]} />
              {i < p.cycles!.count - 1 && <View style={[styles.soakBar, { flex: p.cycles!.soakMinutes }]} />}
            </View>
          ))}
        </View>
      )}
      {p.basis && <Muted>Based on: {p.basis}</Muted>}
      {error && <Text style={styles.error}>{error}</Text>}
      <View style={styles.row}>
        {p.kind === "check_sensor"
          ? <Button label="Open Sensors" icon="pulse" onPress={() => router.push("/sensors")} small />
          : <Button label={approveLabel[p.kind]} icon="checkmark" onPress={() => go(true)} busy={busy === "yes"} disabled={!!busy} small />}
        <Button label="Not now" variant="ghost" onPress={() => go(false)} busy={busy === "no"} disabled={!!busy} small />
      </View>
    </Card>
  );
}

export function FindingCard({ insight, zoneName }: { insight: Insight; zoneName?: string }) {
  const { server } = useYard();
  const [open, setOpen] = useState(false);
  const [exp, setExp] = useState<Explanation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sev = severityInfo[insight.severity];
  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next || exp) return;
    setLoading(true);
    setError(null);
    try {
      setExp(await getJSON<Explanation>(server, `/api/insights/${encodeURIComponent(insight.key)}/explain`, 70_000));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Card style={[styles.finding, { borderLeftColor: sev.color }]}>
      <View style={styles.row}>
        <Pill label={sev.label} color={sev.color} soft={sev.soft} />
        {zoneName && <Text style={styles.findingZone}>{zoneName}</Text>}
      </View>
      <Text style={styles.body}>{insight.summary}</Text>
      <Pressable onPress={toggle} style={styles.explainToggle} accessibilityRole="button">
        <Ionicons name={open ? "chevron-up" : "sparkles"} size={14} color={colors.brand} />
        <Text style={styles.explainText}>{open ? "Hide" : "Explain this"}</Text>
      </Pressable>
      {open && (
        <View style={styles.explain}>
          {loading && <Muted>MPGA is looking at the numbers…</Muted>}
          {error && <Text style={styles.error}>{error}</Text>}
          {exp && (
            <>
              <Text style={styles.expHead}>{exp.headline}</Text>
              <Text style={styles.body}>{exp.why}</Text>
              {exp.steps.map((s, i) => <Text key={i} style={styles.step}>{i + 1}. {s}</Text>)}
              <Muted style={{ marginTop: 6 }}>{exp.by === "claude" ? "Explained by Claude from the sensor data" : exp.note ?? "From the quest text"}</Muted>
            </>
          )}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  player: { gap: space.md },
  playerTop: { flexDirection: "row", alignItems: "center", gap: space.md },
  levelBadge: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.gold, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: colors.goldSoft },
  levelNum: { fontSize: 22, fontWeight: "900", color: colors.ink },
  levelName: { fontSize: 20, fontWeight: "800", color: colors.ink },
  levelXp: { fontSize: 13, color: colors.muted, marginTop: 2 },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, backgroundColor: colors.bg, borderRadius: radius.sm, padding: space.sm, alignItems: "center", gap: 2 },
  statValue: { fontSize: 18, fontWeight: "800", color: colors.ink },
  statLabel: { fontSize: 11, color: colors.muted, textAlign: "center" },
  zone: { backgroundColor: colors.card, borderRadius: radius.md, padding: space.md, gap: space.sm, flexGrow: 1, flexBasis: 160, maxWidth: "100%", ...shadow },
  zoneTop: { flexDirection: "row", gap: space.sm, alignItems: "flex-start" },
  zoneName: { fontSize: 16, fontWeight: "800", color: colors.ink },
  zoneMeta: { fontSize: 12, color: colors.muted },
  zoneFoot: { flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap" },
  simTag: { fontSize: 11, color: colors.muted, fontStyle: "italic" },
  zoneNext: { fontSize: 12, color: colors.muted },
  proposal: { gap: space.sm, borderWidth: 2, borderColor: colors.brandSoft },
  proposalHead: { flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" },
  proposalIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.brandSoft, alignItems: "center", justifyContent: "center" },
  proposalTitle: { fontSize: 15, fontWeight: "800", color: colors.ink, flexShrink: 1 },
  change: { flexDirection: "row", alignItems: "center", gap: space.sm },
  changeFrom: { fontSize: 18, fontWeight: "700", color: colors.muted, textDecorationLine: "line-through" },
  changeTo: { fontSize: 22, fontWeight: "900", color: colors.brandDark },
  rounds: { flexDirection: "row", gap: 0, height: 10, borderRadius: 5, overflow: "hidden" },
  roundRow: { flex: 1, flexDirection: "row" },
  roundBar: { backgroundColor: colors.water },
  soakBar: { backgroundColor: colors.waterSoft },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  row: { flexDirection: "row", gap: space.sm, alignItems: "center", flexWrap: "wrap" },
  error: { color: colors.danger, fontSize: 13 },
  finding: { gap: space.sm, borderLeftWidth: 4 },
  findingZone: { fontSize: 13, fontWeight: "700", color: colors.muted },
  explainToggle: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: 4 },
  explainText: { color: colors.brand, fontWeight: "700", fontSize: 13 },
  explain: { backgroundColor: colors.bg, borderRadius: radius.sm, padding: space.md, gap: 6 },
  expHead: { fontSize: 15, fontWeight: "800", color: colors.ink },
  step: { fontSize: 14, color: colors.ink, lineHeight: 20 },
});
