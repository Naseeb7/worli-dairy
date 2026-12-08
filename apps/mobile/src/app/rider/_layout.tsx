import { Tabs } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function RiderLayout() {
  return <RoleRouteGuard role="rider">
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" options={{ title: 'Overview' }} />
      <Tabs.Screen name="deliveries" options={{ title: 'Deliveries' }} />
      <Tabs.Screen name="account" options={{ title: 'Account' }} />
      <Tabs.Screen name="sign-in" options={{ href: null }} />
    </Tabs>
  </RoleRouteGuard>;
}
