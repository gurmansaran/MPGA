// Where the app finds the server. Usually it guesses right; if not, type the
// address the server printed when it started (http://<laptop-ip>:8787).

import { useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { Banner, Button, Card, Muted, SectionTitle } from "@/components/ui";
import { defaultServer } from "@/lib/api";
import { colors, radius, space } from "@/lib/theme";
import { useYard } from "@/lib/yard";

export default function SettingsScreen() {
  const { server, setServer, error, state } = useYard();
  const [value, setValue] = useState(server);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={styles.page}>
      <SectionTitle>Server</SectionTitle>
      <Card style={{ gap: space.md }}>
        <Text style={styles.body}>The laptop running MPGA's server prints its address when it starts. The phone and the laptop must be on the same Wi-Fi or hotspot.</Text>
        <TextInput style={styles.input} value={value} onChangeText={setValue} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.1.20:8787" />
        <Button label="Connect" icon="link" onPress={() => setServer(value.trim().replace(/\/$/, ""))} />
        <Button label="Use the automatic address" variant="ghost" onPress={() => { const d = defaultServer(); setValue(d); setServer(d); }} />
        {error ? <Banner text={error} /> : state ? <Banner text={`Connected to ${state.yard.name}`} tone="info" /> : null}
      </Card>
      <Muted style={{ marginTop: space.lg }}>MPGA (Make Plants Great Again), built by Edison High School students in Fresno.</Muted>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48, maxWidth: 760, width: "100%", alignSelf: "center" },
  body: { fontSize: 14, lineHeight: 20, color: colors.ink },
  input: { backgroundColor: colors.bg, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, padding: space.md, fontSize: 15, color: colors.ink },
});
