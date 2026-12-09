import { Stack } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function AdminLayout() {
  return <RoleRouteGuard role="admin">
    <Stack screenOptions={{ headerShown: true }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="catalog" options={{ title: 'Product catalogue' }} />
      <Stack.Screen name="customer/[id]" options={{ title: 'Customer details' }} />
      <Stack.Screen name="customers" options={{ title: 'Customers' }} />
      <Stack.Screen name="demand" options={{ title: 'Tomorrow demand' }} />
      <Stack.Screen name="offers" options={{ title: 'Offers management' }} />
      <Stack.Screen name="rewards" options={{ title: 'Reward configuration' }} />
      <Stack.Screen name="riders" options={{ title: 'Create rider' }} />
      <Stack.Screen name="routes" options={{ title: 'Delivery routes' }} />
      <Stack.Screen name="routes-status" options={{ title: 'Route delivery status' }} />
      <Stack.Screen name="settings" options={{ title: 'Business settings' }} />
    </Stack>
  </RoleRouteGuard>;
}
