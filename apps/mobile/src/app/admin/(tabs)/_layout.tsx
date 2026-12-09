import { Tabs } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Colors } from '@/constants/theme';

export default function AdminTabsLayout() {
  return <Tabs screenOptions={{ headerShown: true, tabBarShowLabel: true, tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarActiveTintColor: Colors.light.primary, tabBarInactiveTintColor: Colors.light.textSecondary, tabBarStyle: { backgroundColor: Colors.light.backgroundElement, borderTopColor: Colors.light.border } }}>
    <Tabs.Screen name="index" options={{ title: 'Overview', tabBarIcon: ({ focused, size }) => <Ionicons name="speedometer-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="orders" options={{ title: 'Orders', tabBarIcon: ({ focused, size }) => <Ionicons name="receipt-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="reviews" options={{ title: 'Reviews', tabBarIcon: ({ focused, size }) => <Ionicons name="checkmark-done-circle-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: ({ focused, size }) => <Ionicons name="person-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
  </Tabs>;
}
