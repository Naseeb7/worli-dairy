import { Tabs } from 'expo-router';

export default function AdminTabsLayout() {
  return <Tabs screenOptions={{ headerShown: false }}>
    <Tabs.Screen name="index" options={{ title: 'Overview' }} />
    <Tabs.Screen name="orders" options={{ title: 'Orders' }} />
    <Tabs.Screen name="reviews" options={{ title: 'Reviews' }} />
    <Tabs.Screen name="account" options={{ title: 'Account' }} />
  </Tabs>;
}
