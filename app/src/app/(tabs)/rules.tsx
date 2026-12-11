// Fresno's watering rules, both seasons, with their sources. Once a week MPGA
// reads the city's page and shows any difference for a person to approve.

import { useCallback, useEffect, useState } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { RuleCheck } from "@/components/RuleCheck";
import { Banner, Button, Card, Muted, Pill, SectionTitle } from "@/components/ui";
import { getJSON } from "@/lib/api";
import { colors, radius, space } from "@/lib/theme";
import type { ExtractResponse, RulesResponse, Season } from "@/lib/types";
import { useYard } from "@/lib/yard";

const DAY_LABEL: Record<string, string> = { sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat" };
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (s: string) => `${MONTHS[+s.slice(0, 2) - 1]} ${+s.slice(3)}`;
const clock = (s: string) => { const [h, m] = s.split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "am" : "pm"}`; };

export default function RulesScreen() {
  const { server, state, act } = useYard();
  const [data, setData] = useState<RulesResponse | null>(null);
  const [check, setCheck] = useState<ExtractResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await getJSON<RulesResponse>(server, "/api/rules")); } catch (e) { setError((e as Error).message); }
  }, [server]);
  useEffect(() => { void load(); }, [load]);

  const runCheck = async () => {
    setBusy(true);
    setError(null);
    try { setCheck(await act<ExtractResponse>("/api/rules/extract", {}, 120_000)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  if (!data || !state) return <View style={styles.page}><Muted>Loading…</Muted>{error && <Banner text={error} />}</View>;
  const parity = state.yard.parity;
  const today = state.rules;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={styles.page}>
      <Card style={{ gap: 6, borderWidth: 2, borderColor: today.allowedNow ? colors.brand : colors.line }}>
        <Text style={styles.headline}>{today.headline}</Text>
        <Text style={styles.body}>{today.detail}</Text>
        {!today.allowedNow && today.nextText && <Text style={styles.next}>Next allowed: {today.nextText}</Text>}
        <Muted>{state.yard.address} is an {parity}-numbered address.</Muted>
      </Card>

      <SectionTitle right={<Muted>checked {data.rules.checked}</Muted>}>{data.rules.city}, {data.rules.state}</SectionTitle>
      <View style={{ gap: space.md }}>
        {data.rules.seasons.map((s) => <SeasonCard key={s.id} s={s} parity={parity} current={today.season.id === s.id} />)}
      </View>
      {data.rules.applies_to && <Muted style={{ marginTop: space.sm }}>{data.rules.applies_to}</Muted>}

      <SectionTitle>Check with the city</SectionTitle>
      {data.watch && data.watch.pages.length > 0 && (
        <Card style={{ gap: space.md, marginBottom: space.md }}>
          <RuleCheck watch={data.watch} onChange={(w) => { setData((d) => d && { ...d, watch: w }); void load(); }} />
        </Card>
      )}
      <Card style={{ gap: space.md }}>
        <Text style={styles.body}>Try it by hand: Claude reads the city's text saved with MPGA (content/rules/fresno-source.txt) and compares it with the rules above.</Text>
        <Button variant="secondary" label="Read the saved city text with Claude" icon="sparkles" onPress={runCheck} busy={busy} disabled={!state.ai.available} />
        {!state.ai.available && <Muted>Claude is off: set ANTHROPIC_API_KEY on the laptop running the server.</Muted>}
        {busy && <Muted>Reading… this can take up to a minute.</Muted>}
        {error && <Banner text={error} />}
        {check?.message && <Banner text={check.message} tone="warn" />}
        {check?.comparison?.map((c) => (
          <View key={c.season} style={styles.result}>
            <Text style={styles.resultHead}>{c.season}</Text>
            {c.differences.length === 0
              ? <Pill label="Matches MPGA's rules" icon="checkmark-circle" color={colors.brand} soft={colors.brandSoft} />
              : c.differences.map((d, i) => <Text key={i} style={styles.diff}>• {d}</Text>)}
          </View>
        ))}
        {check?.extracted?.conflicts.map((c, i) => <Banner key={i} text={`The page disagrees with itself: ${c}`} tone="warn" />)}
        {check?.extracted?.other_rules?.map((c, i) => <Banner key={i} text={`Also on the page: ${c}`} tone="info" />)}
      </Card>
    </ScrollView>
  );
}

function SeasonCard({ s, parity, current }: { s: Season; parity: "odd" | "even"; current: boolean }) {
  return (
    <Card style={[{ gap: space.sm }, current && { borderWidth: 2, borderColor: colors.brand }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flexWrap: "wrap" }}>
        <Text style={styles.season}>{s.name}</Text>
        {current && <Pill label="Now" color={colors.brand} soft={colors.brandSoft} />}
        {s.note?.startsWith("Changed in the app") && <Pill label="Changed in the app" icon="create-outline" color={colors.warn} soft={colors.warnSoft} />}
      </View>
      <Muted>{md(s.from)} to {md(s.to)}</Muted>
      {(["odd", "even"] as const).map((p) => (
        <View key={p} style={styles.daysRow}>
          <Text style={[styles.parity, p === parity && { color: colors.brandDark, fontWeight: "800" }]}>{p === "odd" ? "Odd" : "Even"}{p === parity ? " (us)" : ""}</Text>
          <View style={styles.week}>
            {WEEK.map((d) => {
              const on = s.days[p].includes(d);
              return <Text key={d} style={[styles.dayChip, on ? styles.dayOn : styles.dayOff]}>{DAY_LABEL[d]}</Text>;
            })}
          </View>
        </View>
      ))}
      <Text style={styles.body}>Never between {clock(s.banned_hours.from)} and {clock(s.banned_hours.to)}.</Text>
      {s.quote && <Text style={styles.quote}>“{s.quote}”</Text>}
      {s.note && <Muted>{s.note}</Muted>}
      <Text style={styles.link} onPress={() => Linking.openURL(s.source)}>Source: fresno.gov</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  headline: { fontSize: 18, fontWeight: "800", color: colors.ink },
  next: { fontSize: 15, fontWeight: "700", color: colors.brandDark },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  season: { fontSize: 17, fontWeight: "800", color: colors.ink },
  daysRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  parity: { width: 64, fontSize: 13, color: colors.muted },
  week: { flexDirection: "row", gap: 3, flex: 1, flexWrap: "wrap" },
  dayChip: { fontSize: 11, fontWeight: "700", paddingHorizontal: 3, paddingVertical: 4, borderRadius: radius.sm, overflow: "hidden", minWidth: 30, textAlign: "center" },
  dayOn: { backgroundColor: colors.brand, color: "#FFFFFF" },
  dayOff: { backgroundColor: "#EEF1EC", color: "#9AA39C" },
  quote: { fontSize: 13, fontStyle: "italic", color: colors.muted, lineHeight: 19 },
  link: { fontSize: 13, color: colors.water, fontWeight: "700" },
  result: { gap: 4, backgroundColor: colors.bg, padding: space.md, borderRadius: radius.sm },
  resultHead: { fontWeight: "800", color: colors.ink },
  diff: { fontSize: 13, color: colors.warn },
});
