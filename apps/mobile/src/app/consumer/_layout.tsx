import { Tabs } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function ConsumerLayout() {
  return <RoleRouteGuard role="consumer">
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="catalog" options={{ title: 'Catalogue' }} />
      <Tabs.Screen name="subscriptions" options={{ title: 'Subscriptions' }} />
      <Tabs.Screen name="wallet" options={{ title: 'Wallet' }} />
      <Tabs.Screen name="account" options={{ title: 'Account' }} />
      <Tabs.Screen name="sign-in" options={{ href: null }} />
      <Tabs.Screen name="create-subscription" options={{ href: null }} />
      <Tabs.Screen name="subscription/[id]" options={{ href: null }} />
      <Tabs.Screen name="add-on" options={{ href: null }} />
      <Tabs.Screen name="delivery-calendar" options={{ href: null }} />
      <Tabs.Screen name="delivery-instructions" options={{ href: null }} />
      <Tabs.Screen name="offers-rewards" options={{ href: null }} />
    </Tabs>
  </RoleRouteGuard>;
}
