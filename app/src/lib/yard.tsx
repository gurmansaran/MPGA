// Keeps the yard's state fresh (asks the server every few seconds) and gives
// every screen the same data, plus a little "+10 XP" pop-up for wins.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, StyleSheet, Text } from "react-native";
import { defaultServer, defaultToken, getJSON, postJSON, setAuthToken } from "./api";
import { colors, radius } from "./theme";
import type { YardState } from "./types";

interface YardContextValue {
  server: string;
  setServer: (url: string) => void;
  token: string;
  setToken: (token: string) => void;
  state: YardState | null;
  error: string | null;
  refresh: () => Promise<void>;
  /** POST to the server, then refresh. Throws with a readable message on failure. */
  act: <T = unknown>(path: string, body?: unknown, timeoutMs?: number) => Promise<T>;
  celebrate: (text: string) => void;
}

const YardContext = createContext<YardContextValue | null>(null);
const POLL_MS = 5000;

export function YardProvider({ children }: { children: ReactNode }) {
  const [server, setServer] = useState(defaultServer);
  const [token, setTokenState] = useState(defaultToken);
  const setToken = useCallback((t: string) => { setAuthToken(t); setTokenState(t.trim()); }, []);
  const [state, setState] = useState<YardState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const fade = useRef(new Animated.Value(0)).current;

  const refresh = useCallback(async () => {
    try {
      setState(await getJSON<YardState>(server, "/api/state"));
      setError(null);
    } catch (e) {
      setError(`Can't reach the MPGA server at ${server}. ${(e as Error).message}`);
    }
  }, [server, token]);

  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  const act = useCallback(async <T,>(path: string, body?: unknown, timeoutMs?: number) => {
    const result = await postJSON<T>(server, path, body, timeoutMs);
    await refresh();
    return result;
  }, [server, refresh]);

  const celebrate = useCallback((text: string) => {
    setToast(text);
    fade.setValue(0);
    Animated.sequence([
      Animated.spring(fade, { toValue: 1, useNativeDriver: true }),
      Animated.delay(1200),
      Animated.timing(fade, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start(() => setToast(null));
  }, [fade]);

  return (
    <YardContext.Provider value={{ server, setServer, token, setToken, state, error, refresh, act, celebrate }}>
      {children}
      {toast && (
        <Animated.View pointerEvents="none" style={[styles.toast, { opacity: fade, transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }]}>
          <Text style={styles.toastText}>{toast}</Text>
        </Animated.View>
      )}
    </YardContext.Provider>
  );
}

export function useYard() {
  const ctx = useContext(YardContext);
  if (!ctx) throw new Error("useYard must be used inside YardProvider");
  return ctx;
}

const styles = StyleSheet.create({
  toast: {
    position: "absolute", top: "40%", alignSelf: "center",
    backgroundColor: colors.gold, paddingHorizontal: 28, paddingVertical: 14, borderRadius: radius.lg,
    boxShadow: "0 6px 24px rgba(0,0,0,0.18)",
  },
  toastText: { fontSize: 26, fontWeight: "800", color: colors.ink },
});
