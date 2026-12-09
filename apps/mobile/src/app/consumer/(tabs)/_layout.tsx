import { Tabs } from 'expo-router';

export default function ConsumerTabsLayout() {
  return <Tabs screenOptions={{ headerShown: false }}>
    <Tabs.Screen name="index" options={{ title: 'Home' }} />
    <Tabs.Screen name="catalog" options={{ title: 'Catalogue' }} />
    <Tabs.Screen name="subscriptions" options={{ title: 'Subscriptions' }} />
    <Tabs.Screen name="wallet" options={{ title: 'Wallet' }} />
    <Tabs.Screen name="account" options={{ title: 'Account' }} />
  </Tabs>;
}
