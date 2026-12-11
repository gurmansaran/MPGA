// Ask MPGA: a chat with Claude, which looks up the yard's real data before it
// answers. It can suggest a skip, but a person approves it on the Yard tab.

import Ionicons from "@expo/vector-icons/Ionicons";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { Banner, Muted } from "@/components/ui";
import { colors, radius, space } from "@/lib/theme";
import { useYard } from "@/lib/yard";

interface Turn { role: "user" | "assistant"; text: string; note?: string }

const SUGGESTIONS = [
  "Why is the quad lawn so dry?",
  "Can we water today?",
  "Which zone wastes the most water?",
  "How much water have we saved?",
];

export default function AskScreen() {
  const { state, act } = useYard();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);

  const send = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    const history = turns.map(({ role, text }) => ({ role, text }));
    setTurns((t) => [...t, { role: "user", text: q }]);
    setText("");
    setBusy(true);
    try {
      const r = await act<{ answer: string; proposals: string[] }>("/api/ask", { question: q, history }, 120_000);
      setTurns((t) => [...t, { role: "assistant", text: r.answer, note: r.proposals.length ? "MPGA suggested a change. Approve it on the Yard tab." : undefined }]);
    } catch (e) {
      setTurns((t) => [...t, { role: "assistant", text: (e as Error).message }]);
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <ScrollView ref={scroll} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {state && !state.ai.available && <Banner text="Claude is off: set ANTHROPIC_API_KEY on the laptop running the server." tone="warn" />}
        {turns.length === 0 && (
          <View style={{ gap: space.sm }}>
            <Text style={styles.intro}>Ask about the yard. MPGA checks the sensors, the weather and Fresno's rules before it answers.</Text>
            {SUGGESTIONS.map((s) => (
              <Pressable key={s} onPress={() => send(s)} style={styles.suggestion}>
                <Ionicons name="chatbubble-ellipses-outline" size={16} color={colors.brand} />
                <Text style={styles.suggestionText}>{s}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {turns.map((t, i) => (
          <View key={i} style={[styles.bubble, t.role === "user" ? styles.mine : styles.theirs]}>
            <Text style={[styles.bubbleText, t.role === "user" && { color: "#FFFFFF" }]}>{t.text}</Text>
            {t.note && <Text style={styles.note}>{t.note}</Text>}
          </View>
        ))}
        {busy && <Muted>MPGA is checking the yard…</Muted>}
      </ScrollView>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="Ask MPGA…"
          placeholderTextColor={colors.muted}
          onSubmitEditing={() => send(text)}
          returnKeyType="send"
          editable={!busy}
        />
        <Pressable onPress={() => send(text)} style={[styles.send, (!text.trim() || busy) && { opacity: 0.4 }]} accessibilityLabel="Send">
          <Ionicons name="arrow-up" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, gap: space.md, maxWidth: 760, width: "100%", alignSelf: "center" },
  intro: { fontSize: 15, lineHeight: 21, color: colors.ink, marginBottom: space.sm },
  suggestion: { flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: space.md, alignSelf: "flex-start" },
  suggestionText: { fontSize: 14, color: colors.brandDark, fontWeight: "600" },
  bubble: { maxWidth: "88%", padding: space.md, borderRadius: radius.md },
  mine: { alignSelf: "flex-end", backgroundColor: colors.brand, borderBottomRightRadius: 4 },
  theirs: { alignSelf: "flex-start", backgroundColor: colors.card, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 15, lineHeight: 21, color: colors.ink },
  note: { marginTop: 6, fontSize: 12, fontWeight: "700", color: colors.brandDark },
  inputRow: { flexDirection: "row", gap: space.sm, padding: space.md, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card },
  input: { flex: 1, backgroundColor: colors.bg, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: 10, fontSize: 15, color: colors.ink },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brand, alignItems: "center", justifyContent: "center" },
});
