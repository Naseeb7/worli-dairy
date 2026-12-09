import { Stack } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function ConsumerLayout() {
  return <RoleRouteGuard role="consumer">
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
    </Stack>
  </RoleRouteGuard>;
}
