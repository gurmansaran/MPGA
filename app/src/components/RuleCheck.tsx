// The weekly check of the city's watering pages: when it last ran, what it
// found, and each difference waiting for a person to approve or decline.
// Nothing about the rules changes until someone taps Approve here.

import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { colors, radius, space } from "@/lib/theme";
import type { PageCheckView, RuleChangeView, RuleWatchView } from "@/lib/types";
import { useYard } from "@/lib/yard";
import { Banner, Button, Muted, Pill, type IconName } from "./ui";

const PAGE_STATUS: Record<PageCheckView["status"], { icon: IconName; color: string; label: (p: PageCheckView) => string }> = {
  read: { icon: "sparkles", color: colors.brand, label: (p) => (p.changed ? "The page changed; Claude read it" : "Claude read it") },
  unchanged: { icon: "checkmark-circle", color: colors.brand, label: () => "Same as last time" },
  fetch_failed: { icon: "cloud-offline-outline", color: colors.danger, label: () => "Couldn't read it" },
  claude_off: { icon: "eye-off-outline", color: colors.warn, label: (p) => (p.changed ? "The page changed, but Claude is off" : "Claude is off") },
  claude_failed: { icon: "alert-circle", color: colors.danger, label: () => "Claude couldn't read it" },
};

const EFFECT: Record<RuleChangeView["effect"], { label: string; color: string; soft: string; icon: IconName }> = {
  stricter: { label: "Stricter: less watering", color: colors.brand, soft: colors.brandSoft, icon: "shield-checkmark-outline" },
  looser: { label: "Lets MPGA water more", color: colors.warn, soft: colors.warnSoft, icon: "warning-outline" },
  different: { label: "Different days", color: colors.water, soft: colors.waterSoft, icon: "swap-horizontal" },
  info: { label: "Needs fresno.yaml", color: colors.muted, soft: "#EEF1EC", icon: "document-text-outline" },
};

export function RuleCheck({ watch, onChange }: { watch: RuleWatchView; onChange: (w: RuleWatchView) => void }) {
  const { act, state } = useYard();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (key: string, path: string, timeout?: number) => {
    setBusy(key);
    setError(null);
    try {
      onChange(await act<RuleWatchView>(path, {}, timeout));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const approve = (c: RuleChangeView) => {
    // Anything that would let MPGA water more takes a second tap.
    if (c.effect !== "stricter" && confirm !== c.id) { setConfirm(c.id); return; }
    void call(`a${c.id}`, `/api/rules/changes/${c.id}/approve`);
  };

  return (
    <View style={{ gap: space.md }}>
      <Text style={styles.body}>
        Every week MPGA reads the city's watering page and compares it with the rules above. A difference shows up here; nothing changes until a person approves it.
      </Text>

      {watch.pages.map((p) => {
        const s = p.last && PAGE_STATUS[p.last.status];
        return (
          <View key={p.url} style={styles.page}>
            <Text style={styles.link} onPress={() => Linking.openURL(p.url)}>{p.title ?? p.url}</Text>
            {p.last && s ? (
              <View style={styles.row}>
                <Ionicons name={s.icon} size={16} color={s.color} />
                <Text style={[styles.small, { color: s.color, fontWeight: "700" }]}>{s.label(p.last)}</Text>
                <Muted>· {p.last.checkedText}</Muted>
              </View>
            ) : <Muted>Not checked yet.</Muted>}
            {p.last?.message && <Muted>{p.last.message}</Muted>}
            {p.last?.conflicts.map((c, i) => <Banner key={i} text={`The page disagrees with itself: ${c}`} tone="warn" />)}
          </View>
        );
      })}

      {watch.pending.length === 0 && watch.pages.some((p) => p.last?.status === "read" || p.last?.status === "unchanged") && (
        <Pill label="The city's page matches MPGA's rules" icon="checkmark-circle" color={colors.brand} soft={colors.brandSoft} />
      )}

      {watch.pending.map((c) => {
        const e = EFFECT[c.effect];
        return (
          <View key={c.id} style={styles.change}>
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              <Text style={styles.season}>{c.season}</Text>
              <Pill label={e.label} icon={e.icon} color={e.color} soft={e.soft} />
            </View>
            <Text style={styles.body}>{c.text}</Text>
            {c.quote && <Text style={styles.quote}>“{c.quote}”</Text>}
            {confirm === c.id && (
              <Banner tone="warn" text="This lets MPGA water more than it does now. Check the city's printable schedule (linked on its page) or call the Water Conservation Program first. Tap Approve again to go ahead." />
            )}
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              {c.approvable ? (
                <>
                  <Button small label={confirm === c.id ? "Approve anyway" : "Approve"} icon="checkmark" onPress={() => approve(c)} busy={busy === `a${c.id}`} disabled={busy !== null} />
                  <Button small variant="secondary" label="Decline" onPress={() => void call(`d${c.id}`, `/api/rules/changes/${c.id}/decline`)} busy={busy === `d${c.id}`} disabled={busy !== null} />
                </>
              ) : (
                <>
                  <Muted style={{ flex: 1 }}>MPGA can't make this change in the app: update content/rules/fresno.yaml if it's right.</Muted>
                  <Button small variant="secondary" label="Got it" onPress={() => void call(`d${c.id}`, `/api/rules/changes/${c.id}/decline`)} busy={busy === `d${c.id}`} disabled={busy !== null} />
                </>
              )}
            </View>
          </View>
        );
      })}

      {watch.applied.length > 0 && (
        <View style={{ gap: space.sm }}>
          <Text style={styles.head}>Changed in the app</Text>
          {watch.applied.map((c) => (
            <View key={c.id} style={styles.applied}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.small}>{c.season}: {c.text}</Text>
                <Muted>Approved {c.decidedText}. Copy it into fresno.yaml too.</Muted>
                {c.stale && <Muted>Not in effect: fresno.yaml no longer has this season.</Muted>}
              </View>
              <Button small variant="ghost" label="Undo" icon="arrow-undo" onPress={() => void call(`u${c.id}`, `/api/rules/changes/${c.id}/undo`)} busy={busy === `u${c.id}`} disabled={busy !== null} />
            </View>
          ))}
        </View>
      )}

      {watch.recent.length > 0 && (
        <Muted>Decided earlier: {watch.recent.slice(0, 3).map((c) => `${c.status === "undone" ? "undid" : "declined"} "${c.text}"`).join("; ")}</Muted>
      )}

      {error && <Banner text={error} />}
      <View style={[styles.row, { flexWrap: "wrap" }]}>
        <Button small variant="secondary" label="Check now" icon="refresh" onPress={() => void call("check", "/api/rules/watch/check", 180_000)} busy={busy === "check" || watch.running} disabled={busy !== null} />
        {watch.nextCheckText && <Muted>Next check: {watch.nextCheckText}</Muted>}
      </View>
      {busy === "check" && <Muted>Reading… when the page has changed, Claude can take up to a minute.</Muted>}
      {!state?.ai.available && <Muted>Claude is off on this server, so a changed page can't be compared; MPGA still notices that it changed.</Muted>}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  small: { fontSize: 13, color: colors.ink },
  head: { fontWeight: "800", color: colors.ink },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  page: { gap: 4, backgroundColor: colors.bg, padding: space.md, borderRadius: radius.sm },
  link: { fontSize: 14, color: colors.water, fontWeight: "700" },
  change: { gap: space.sm, padding: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  season: { fontSize: 15, fontWeight: "800", color: colors.ink },
  quote: { fontSize: 13, fontStyle: "italic", color: colors.muted, lineHeight: 19 },
  applied: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.bg, padding: space.sm, borderRadius: radius.sm },
});
