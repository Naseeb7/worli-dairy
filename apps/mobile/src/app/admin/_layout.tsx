import { Tabs } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function AdminLayout() {
  return <RoleRouteGuard role="admin">
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Overview' }} />
      <Tabs.Screen name="orders" options={{ title: 'Orders' }} />
      <Tabs.Screen name="catalog" options={{ title: 'Catalog' }} />
      <Tabs.Screen name="account" options={{ title: 'Account' }} />
      <Tabs.Screen name="sign-in" options={{ href: null }} />
    </Tabs>
  </RoleRouteGuard>;
}
