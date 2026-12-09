import { Tabs } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function AdminLayout() {
  return <RoleRouteGuard role="admin">
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Overview' }} />
      <Tabs.Screen name="orders" options={{ title: 'Orders' }} />
      <Tabs.Screen name="reviews" options={{ title: 'Reviews' }} />
      <Tabs.Screen name="account" options={{ title: 'Account' }} />
      <Tabs.Screen name="catalog" options={{ href: null }} />
      <Tabs.Screen name="demand" options={{ href: null }} />
      <Tabs.Screen name="customers" options={{ href: null }} />
      <Tabs.Screen name="customer/[id]" options={{ href: null }} />
      <Tabs.Screen name="riders" options={{ href: null }} />
      <Tabs.Screen name="routes-status" options={{ href: null }} />
      <Tabs.Screen name="routes" options={{ href: null }} />
      <Tabs.Screen name="offers" options={{ href: null }} />
      <Tabs.Screen name="rewards" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
      <Tabs.Screen name="sign-in" options={{ href: null }} />
    </Tabs>
  </RoleRouteGuard>;
}
