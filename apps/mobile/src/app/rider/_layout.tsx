import { Tabs } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';
import { Colors } from '@/constants/theme';

export default function RiderLayout() {
  return <RoleRouteGuard role="rider">
    <Tabs screenOptions={{ headerShown: true, tabBarShowLabel: true, tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarActiveTintColor: Colors.light.primary, tabBarInactiveTintColor: Colors.light.textSecondary, tabBarStyle: { backgroundColor: Colors.light.backgroundElement, borderTopColor: Colors.light.border } }}>
      <Tabs.Screen name="index" options={{ title: 'Overview', tabBarIcon: ({ focused, size }) => <Ionicons name="speedometer-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
      <Tabs.Screen name="deliveries" options={{ title: 'Deliveries', tabBarIcon: ({ focused, size }) => <Ionicons name="bicycle-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: ({ focused, size }) => <Ionicons name="person-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    </Tabs>
  </RoleRouteGuard>;
}
