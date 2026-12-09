import { Stack } from 'expo-router';

import { RoleRouteGuard } from '@/components/auth/role-route-guard';

export default function ConsumerLayout() {
  return <RoleRouteGuard role="consumer">
    <Stack screenOptions={{ headerShown: true }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="add-on" options={{ title: 'One-time add-on' }} />
      <Stack.Screen name="add-on-history" options={{ title: 'Add-on history' }} />
      <Stack.Screen name="create-subscription" options={{ title: 'Create subscription' }} />
      <Stack.Screen name="delivery-calendar" options={{ title: 'Delivery calendar' }} />
      <Stack.Screen name="delivery-instructions" options={{ title: 'Delivery instructions' }} />
      <Stack.Screen name="offers-rewards" options={{ title: 'Offers and rewards' }} />
      <Stack.Screen name="subscription/[id]" options={{ title: 'Subscription details' }} />
    </Stack>
  </RoleRouteGuard>;
}
