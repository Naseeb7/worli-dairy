import { Tabs } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Colors } from '@/constants/theme';

export default function ConsumerTabsLayout() {
  return <Tabs screenOptions={{ headerShown: true, tabBarShowLabel: true, tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarActiveTintColor: Colors.light.primary, tabBarInactiveTintColor: Colors.light.textSecondary, tabBarStyle: { backgroundColor: Colors.light.backgroundElement, borderTopColor: Colors.light.border } }}>
    <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: ({ focused, size }) => <Ionicons name="home-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="catalog" options={{ title: 'Catalogue', tabBarIcon: ({ focused, size }) => <Ionicons name="basket-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="subscriptions" options={{ title: 'Subscriptions', tabBarIcon: ({ focused, size }) => <Ionicons name="repeat-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="wallet" options={{ title: 'Wallet', tabBarIcon: ({ focused, size }) => <Ionicons name="wallet-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
    <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: ({ focused, size }) => <Ionicons name="person-outline" size={size} color={focused ? Colors.light.primary : Colors.light.textSecondary} /> }} />
  </Tabs>;
}
