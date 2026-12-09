import { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

import type { AdminCustomerListItemContract, RiderRouteContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { assignAdminCustomerToRider, createAdminRoute, listAdminCustomers, listAdminRoutes, listAdminUsers, replaceAdminRouteStops, updateAdminRoute, type AdminUserAssignmentRecord } from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

export default function AdminRoutesScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [routes, setRoutes] = useState<RiderRouteContract[]>([]);
  const [customers, setCustomers] = useState<AdminCustomerListItemContract[]>([]);
  const [riders, setRiders] = useState<AdminUserAssignmentRecord[]>([]);
  const [userRecords, setUserRecords] = useState<AdminUserAssignmentRecord[]>([]);
  const [selectedRoute, setSelectedRoute] = useState<RiderRouteContract | null>(null);
  const selectedRouteIdRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [createName, setCreateName] = useState('');
  const [createRiderId, setCreateRiderId] = useState('');
  const [editName, setEditName] = useState('');
  const [editRiderId, setEditRiderId] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [customerIds, setCustomerIds] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [confirmStartedRoute, setConfirmStartedRoute] = useState(false);
  const [directCustomerId, setDirectCustomerId] = useState('');
  const [directRiderId, setDirectRiderId] = useState('');
  const [directReason, setDirectReason] = useState('');
  const [directConfirmStartedRoute, setDirectConfirmStartedRoute] = useState(false);

  const load = useCallback(async (pull = false) => {
    if (!accessToken) { setLoading(false); setError('An Admin session is required.'); return; }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const [nextRoutes, nextCustomers, users] = await Promise.all([
        listAdminRoutes(accessToken), listAdminCustomers(accessToken), listAdminUsers(accessToken),
      ]);
      setRoutes(nextRoutes);
      setCustomers(nextCustomers);
      setUserRecords(users);
      setRiders(users.filter((user) => user.role === 'rider' && user.isActive));
      if (selectedRouteIdRef.current) {
        const refreshed = nextRoutes.find((route) => route.id === selectedRouteIdRef.current) ?? null;
        setSelectedRoute(refreshed);
        if (refreshed) {
          setEditName(refreshed.name);
          setEditRiderId(refreshed.riderId);
          setEditActive(refreshed.isActive);
          setCustomerIds(refreshed.customers.map((customer) => customer.id));
        }
      }
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load route assignments.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function selectRoute(route: RiderRouteContract) {
    selectedRouteIdRef.current = route.id;
    setSelectedRoute(route);
    setEditName(route.name);
    setEditRiderId(route.riderId);
    setEditActive(route.isActive);
    setCustomerIds(route.customers.map((customer) => customer.id));
    setReason('');
    setError('');
    setMessage('');
  }

  async function createRoute() {
    if (busy) return;
    if (!createName.trim() || createName.trim().length > 100 || !createRiderId) {
      setError('Enter a route name (up to 100 characters) and select an active rider.');
      return;
    }
    if (!accessToken) { setError('An Admin session is required.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const created = await createAdminRoute(accessToken, { name: createName.trim(), riderId: createRiderId });
      setCreateName(''); setCreateRiderId('');
      setMessage(`Route “${created.name}” created.`);
      await load();
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not create route.');
    } finally { setBusy(false); }
  }

  async function saveRoute() {
    if (!selectedRoute || !accessToken || busy) return;
    const input: Parameters<typeof updateAdminRoute>[2] = {};
    if (editName.trim() !== selectedRoute.name) {
      if (!editName.trim() || editName.trim().length > 100) { setError('Route name must contain 1 to 100 characters.'); return; }
      input.name = editName.trim();
    }
    if (editRiderId !== selectedRoute.riderId) {
      if (!reason.trim()) { setError('Enter a reason when changing the route’s rider.'); return; }
      input.riderId = editRiderId;
      input.reason = reason.trim();
      input.confirmStartedRoute = confirmStartedRoute;
    }
    if (editActive !== selectedRoute.isActive) input.isActive = editActive;
    if (Object.keys(input).length === 0) { setMessage('No route details changed.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const updated = await updateAdminRoute(accessToken, selectedRoute.id, input);
      setMessage(`Route “${updated.name}” updated by the backend.`);
      await load();
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not update route.');
    } finally { setBusy(false); }
  }

  async function saveAssignments() {
    if (!selectedRoute || !accessToken || busy) return;
    if (!reason.trim()) { setError('Enter a reason for changing customer assignments.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await replaceAdminRouteStops(accessToken, selectedRoute.id, {
        customerIds, reason: reason.trim(), confirmStartedRoute,
      });
      setMessage(result.updated ? 'Customer assignments were saved.' : 'Assignments already matched; the backend made no changes.');
      await load();
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not save customer assignments.');
    } finally { setBusy(false); }
  }

  async function saveDirectRiderAssignment() {
    if (!directCustomerId || !accessToken || busy) return;
    if (!directReason.trim()) { setError('Enter a reason for the direct rider assignment.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await assignAdminCustomerToRider(accessToken, directCustomerId, {
        riderId: directRiderId || null,
        reason: directReason.trim(),
        confirmStartedRoute: directConfirmStartedRoute,
      });
      await load();
      setMessage(`${result.name} direct rider assignment was updated. Any route assignment was cleared by this backend workflow.`);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not update the customer’s rider assignment.');
    } finally { setBusy(false); }
  }

  function toggleCustomer(customerId: string) {
    setCustomerIds((current) => current.includes(customerId)
      ? current.filter((id) => id !== customerId)
      : [...current, customerId]);
  }

  const routeByCustomer = new Map(routes.flatMap((route) => route.customers.map((customer) => [customer.id, route.name] as const)));
  const directCustomer = customers.find((customer) => customer.id === directCustomerId);
  const directCustomerRecord = userRecords.find((user) => user._id === directCustomerId);

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading route assignments" message="Getting routes, riders and customers from the Admin APIs." /></AppScreen>;
  return (
    <AppScreen scroll={false}>
      <Text variant="title">Route management</Text>
      {error ? <StatePanel kind="error" title="Route update needs attention" message={error} /> : null}
      {message ? <StatePanel kind="success" title="Route update" message={message} /> : null}
      <ActionButton title="Refresh routes" disabled={refreshing || busy} onPress={() => void load(true)} />
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Create route</Text>
          <TextInput value={createName} onChangeText={setCreateName} maxLength={101} placeholder="Route name" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
          <Text>Select an active rider</Text>
          {riders.length === 0 ? <Text style={{ color: theme.textSecondary }}>No active riders were returned. Create or activate a rider first.</Text> : riders.map((rider) => (
            <ActionButton key={rider._id} title={`${createRiderId === rider._id ? '✓ ' : ''}${rider.name} · ${rider.phone}`} style={createRiderId === rider._id ? undefined : styles.secondary} onPress={() => setCreateRiderId(rider._id)} />
          ))}
          <ActionButton title={busy ? 'Creating…' : 'Create route'} disabled={busy} onPress={() => void createRoute()} />
        </View>

        <View style={styles.section}>
          <Text variant="heading">Existing routes and assignments</Text>
          {routes.length === 0 ? <StatePanel title="No routes" message="The backend returned no routes. Create one above to assign customers." /> : routes.map((route) => (
            <View key={route.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{route.name} · {route.isActive ? 'Active' : 'Inactive'}</Text>
              <Text>Rider: {route.riderName || 'Name unavailable'}</Text>
              <Text>Customers: {route.customers.length}</Text>
              {route.customers.map((customer) => <Text key={customer.id} style={{ color: theme.textSecondary }}>Stop {customer.stopOrder}: {customer.name}</Text>)}
              <ActionButton title={selectedRoute?.id === route.id ? 'Editing this route' : 'Manage route'} disabled={busy} onPress={() => selectRoute(route)} />
            </View>
          ))}
        </View>

        {selectedRoute ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Manage {selectedRoute.name}</Text>
          <TextInput value={editName} onChangeText={setEditName} maxLength={101} accessibilityLabel="Route name" style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
          <Text>Assign route to active rider</Text>
          {riders.map((rider) => <ActionButton key={rider._id} title={`${editRiderId === rider._id ? '✓ ' : ''}${rider.name} · ${rider.phone}`} style={editRiderId === rider._id ? undefined : styles.secondary} disabled={busy} onPress={() => setEditRiderId(rider._id)} />)}
          <View style={styles.switchRow}><Text>Route active</Text><Switch value={editActive} onValueChange={setEditActive} disabled={busy} /></View>
          <TextInput value={reason} onChangeText={setReason} placeholder="Reason for assignment changes" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
          <View style={styles.switchRow}><Text style={styles.grow}>Confirm changes on a started route</Text><Switch value={confirmStartedRoute} onValueChange={setConfirmStartedRoute} disabled={busy} /></View>
          <ActionButton title={busy ? 'Saving…' : 'Save route details'} disabled={busy} onPress={() => void saveRoute()} />

          <Text variant="heading">Assign customers to this route</Text>
          {customers.length === 0 ? <StatePanel title="No customers" message="The backend returned no customers to assign." /> : customers.map((customer) => {
            const isSelected = customerIds.includes(customer.id);
            const currentRoute = routeByCustomer.get(customer.id);
            return <ActionButton key={customer.id} title={`${isSelected ? '✓ ' : '＋ '}${customer.name}${currentRoute && currentRoute !== selectedRoute.name ? ` · currently on ${currentRoute}` : ''}`} style={isSelected ? undefined : styles.secondary} disabled={busy || !selectedRoute.isActive} onPress={() => toggleCustomer(customer.id)} />;
          })}
          {!selectedRoute.isActive ? <Text style={{ color: theme.danger }}>Inactive routes cannot receive customer assignments.</Text> : null}
          <Text style={{ color: theme.textSecondary }}>Saving replaces this route’s ordered customer list. Customers selected here may be reassigned from another route by the backend.</Text>
          <ActionButton title={busy ? 'Saving…' : 'Save customer assignments'} disabled={busy || !selectedRoute.isActive} onPress={() => void saveAssignments()} />
        </View> : null}

        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Assign customer directly to a rider</Text>
          <Text style={{ color: theme.textSecondary }}>This backend workflow clears the customer’s route and stop-order assignment. Use route management above to assign them to a route.</Text>
          {customers.length === 0 ? <Text>No customers were returned.</Text> : customers.map((customer) => (
            <ActionButton key={`direct-${customer.id}`} title={`${directCustomerId === customer.id ? '✓ ' : ''}${customer.name}`} style={directCustomerId === customer.id ? undefined : { backgroundColor: theme.backgroundSelected }} disabled={busy} onPress={() => {
              setDirectCustomerId(customer.id);
              setDirectRiderId(userRecords.find((record) => record._id === customer.id)?.assignedRiderId ?? '');
              setDirectReason('');
            }} />
          ))}
          {directCustomer ? <>
            <Text>Current rider: {riders.find((rider) => rider._id === directCustomerRecord?.assignedRiderId)?.name ?? (directCustomerRecord?.assignedRiderId ? 'Inactive or unavailable rider' : 'None')}</Text>
            <Text>Select an active rider or clear the direct rider assignment</Text>
            <ActionButton title={`${directRiderId === '' ? '✓ ' : ''}No direct rider`} style={directRiderId === '' ? undefined : { backgroundColor: theme.backgroundSelected }} disabled={busy} onPress={() => setDirectRiderId('')} />
            {riders.map((rider) => <ActionButton key={`direct-rider-${rider._id}`} title={`${directRiderId === rider._id ? '✓ ' : ''}${rider.name} · ${rider.phone}`} style={directRiderId === rider._id ? undefined : { backgroundColor: theme.backgroundSelected }} disabled={busy} onPress={() => setDirectRiderId(rider._id)} />)}
            <TextInput value={directReason} onChangeText={setDirectReason} placeholder="Reason for direct rider assignment" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
            <View style={styles.switchRow}><Text style={styles.grow}>Confirm changes on a started route</Text><Switch value={directConfirmStartedRoute} onValueChange={setDirectConfirmStartedRoute} disabled={busy} /></View>
            <ActionButton title={busy ? 'Saving…' : 'Save direct rider assignment'} disabled={busy} onPress={() => void saveDirectRiderAssignment()} />
          </> : <Text style={{ color: theme.textSecondary }}>Select a customer to view or update their direct rider assignment.</Text>}
        </View>
      </ScrollView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  section: { gap: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  grow: { flex: 1 },
  secondary: { backgroundColor: '#52606D' },
});
