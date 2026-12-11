import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import { colors } from "@/lib/theme";
import { useYard } from "@/lib/yard";

export default function TabLayout() {
  const { state } = useYard();
  const openQuests = state?.quests.filter((q) => q.status === "open").length ?? 0;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: "800", color: colors.ink },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Yard", headerShown: false, tabBarIcon: ({ color, size }) => <Ionicons name="leaf" size={size} color={color as string} /> }} />
      <Tabs.Screen
        name="quests"
        options={{
          title: "Quests",
          tabBarBadge: openQuests || undefined,
          tabBarBadgeStyle: { backgroundColor: colors.gold, color: colors.ink, fontWeight: "800" },
          tabBarIcon: ({ color, size }) => <Ionicons name="trophy" size={size} color={color as string} />,
        }}
      />
      <Tabs.Screen name="rules" options={{ title: "Rules", tabBarIcon: ({ color, size }) => <Ionicons name="document-text" size={size} color={color as string} /> }} />
      <Tabs.Screen name="ask" options={{ title: "Ask MPGA", tabBarIcon: ({ color, size }) => <Ionicons name="chatbubbles" size={size} color={color as string} /> }} />
    </Tabs>
  );
}
