import { Tabs } from 'expo-router';

export default function AdminLayout() {
  return <Tabs screenOptions={{ headerShown: false }}>
    <Tabs.Screen name="index" options={{ title: 'Overview' }} />
    <Tabs.Screen name="orders" options={{ title: 'Orders' }} />
    <Tabs.Screen name="catalog" options={{ title: 'Catalog' }} />
    <Tabs.Screen name="account" options={{ title: 'Account' }} />
  </Tabs>;
}
