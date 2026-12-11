// Talking to the MPGA server on the laptop.
//
// The app guesses the server's address: the laptop that runs `npx expo start`
// also runs the server, so it uses the same IP with port 8787. To point it
// somewhere else, set EXPO_PUBLIC_MPGA_SERVER or change it in Settings.

import Constants from "expo-constants";
import { Platform } from "react-native";

export function defaultServer(): string {
  const fromEnv = process.env.EXPO_PUBLIC_MPGA_SERVER;
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  if (Platform.OS === "web" && typeof window !== "undefined") return `${window.location.protocol}//${window.location.hostname}:8787`;
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return host ? `http://${host}:8787` : "http://localhost:8787";
}

async function call<T>(server: string, path: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${server}${path}`, { ...init, signal: controller.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error ?? `Server said ${res.status}`);
    return body as T;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error("The server took too long to answer.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export const getJSON = <T>(server: string, path: string, timeoutMs?: number) => call<T>(server, path, undefined, timeoutMs);

export const postJSON = <T>(server: string, path: string, body?: unknown, timeoutMs?: number) =>
  call<T>(server, path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }, timeoutMs);
