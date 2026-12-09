import { Stack } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function AdminLayout() {
  return <RoleRouteGuard role="admin">
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  </RoleRouteGuard>;
}
