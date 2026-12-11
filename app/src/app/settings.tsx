// Where the app finds the server. Usually it guesses right; if not, type the
// address the server printed when it started (http://<laptop-ip>:8787), or the
// hosted server's address and its token.

import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { Banner, Button, Card, Muted, SectionTitle } from "@/components/ui";
import { defaultServer, defaultToken } from "@/lib/api";
import { colors, radius, space } from "@/lib/theme";
import { useYard } from "@/lib/yard";

export default function SettingsScreen() {
  const { server, setServer, token, setToken, error, state } = useYard();
  const [value, setValue] = useState(server);
  const [tokenValue, setTokenValue] = useState(token);
  const connect = (url: string, t: string) => { setToken(t); setServer(url.trim().replace(/\/$/, "")); };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={styles.page}>
      <SectionTitle>Server</SectionTitle>
      <Card style={{ gap: space.md }}>
        <Text style={styles.body}>
          The laptop running MPGA's server prints its address when it starts; the phone and the laptop must be on the same Wi-Fi or hotspot.
          For the hosted server, type its address (like http://mpga-edison.fly.dev) and its token.
        </Text>
        <Text style={styles.label}>Address</Text>
        <TextInput style={styles.input} value={value} onChangeText={setValue} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.1.20:8787" />
        <Text style={styles.label}>Server token (hosted server only)</Text>
        <TextInput style={styles.input} value={tokenValue} onChangeText={setTokenValue} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="leave empty for the laptop" />
        <Button label="Connect" icon="link" onPress={() => connect(value, tokenValue)} />
        <Button label="Use the automatic address" variant="ghost" onPress={() => { const d = defaultServer(), t = defaultToken(); setValue(d); setTokenValue(t); connect(d, t); }} />
        {error ? <Banner text={error} /> : state ? <Banner text={`Connected to ${state.yard.name}`} tone="info" /> : null}
      </Card>

      <SectionTitle>Hardware</SectionTitle>
      <Card style={{ gap: space.md }}>
        <Text style={styles.body}>See the gateway, every probe's latest reading and battery, how many readings arrived, and download the data as a spreadsheet.</Text>
        <Button label="Open Sensors" icon="pulse" variant="secondary" onPress={() => router.push("/sensors")} />
      </Card>
      <Muted style={{ marginTop: space.lg }}>MPGA (Make Plants Great Again), built by Edison High School students in Fresno.</Muted>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  label: { fontSize: 12, fontWeight: "700", color: colors.muted, marginBottom: -6 },
  input: { backgroundColor: colors.bg, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, padding: space.md, fontSize: 15, color: colors.ink },
});
