import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { colors } from "@/lib/theme";
import { YardProvider } from "@/lib/yard";

export default function RootLayout() {
  return (
    <YardProvider>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerTintColor: colors.brandDark, headerStyle: { backgroundColor: colors.bg }, contentStyle: { backgroundColor: colors.bg }, headerShadowVisible: false }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="zone/[id]" options={{ title: "Zone" }} />
        <Stack.Screen name="settings" options={{ title: "Settings", presentation: "modal" }} />
        <Stack.Screen name="sensors" options={{ title: "Sensors" }} />
      </Stack>
    </YardProvider>
  );
}
