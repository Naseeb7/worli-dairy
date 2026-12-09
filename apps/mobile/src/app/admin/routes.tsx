import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { usePreventRemove } from 'expo-router';

import type { AdminCustomerListItemContract, RiderRouteContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { AppScreen } from '@/components/ui/app-screen';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import {
  assignAdminCustomerToRider,
  createAdminRoute,
  listAdminCustomers,
  listAdminRoutes,
  listAdminUsers,
  replaceAdminRouteStops,
  updateAdminRoute,
  type AdminUserAssignmentRecord,
} from '@/features/admin/api';
import { useTheme } from '@/hooks/use-theme';

type EditorMode = 'create' | 'edit' | null;
type RoutesData = {
  routes: RiderRouteContract[];
  customers: AdminCustomerListItemContract[];
  users: AdminUserAssignmentRecord[];
};

export default function AdminRoutesScreen() {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [routes, setRoutes] = useState<RiderRouteContract[]>([]);
  const [customers, setCustomers] = useState<AdminCustomerListItemContract[]>([]);
  const [users, setUsers] = useState<AdminUserAssignmentRecord[]>([]);
  const [editorMode, setEditorMode] = useState<EditorMode>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [directEditorOpen, setDirectEditorOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [routeName, setRouteName] = useState('');
  const [routeRiderId, setRouteRiderId] = useState('');
  const [routeActive, setRouteActive] = useState(true);
  const [customerIds, setCustomerIds] = useState<string[]>([]);
  const [routeReason, setRouteReason] = useState('');
  const [confirmStartedRoute, setConfirmStartedRoute] = useState(false);

  const [directCustomerId, setDirectCustomerId] = useState('');
  const [directRiderId, setDirectRiderId] = useState('');
  const [directReason, setDirectReason] = useState('');
  const [directConfirmStartedRoute, setDirectConfirmStartedRoute] = useState(false);

  const load = useCallback(async (pull = false): Promise<RoutesData | null> => {
    if (!accessToken) {
      setLoading(false);
      setError('An Admin session is required.');
      return null;
    }
    if (pull) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const [nextRoutes, nextCustomers, nextUsers] = await Promise.all([
        listAdminRoutes(accessToken),
        listAdminCustomers(accessToken),
        listAdminUsers(accessToken),
      ]);
      setRoutes(nextRoutes);
      setCustomers(nextCustomers);
      setUsers(nextUsers);
      return { routes: nextRoutes, customers: nextCustomers, users: nextUsers };
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load delivery routes and customer assignments.');
      return null;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accessToken, signOut]);

  useEffect(() => { void load(); }, [load]);

  usePreventRemove((Boolean(editorMode) || directEditorOpen) && !busy, ({ repeat }) => {
      Alert.alert('Leave this form?', 'Your unsaved route or customer assignment edits will be discarded.', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Leave and discard', style: 'destructive', onPress: () => {
          setEditorMode(null); setDirectEditorOpen(false); setSelectedRouteId(null); setRouteReason(''); setDirectReason('');
          repeat();
        } },
      ]);
  });

  const userById = useMemo(() => new Map(users.map((user) => [user._id, user])), [users]);
  const customerById = useMemo(() => new Map(customers.map((customer) => [customer.id, customer])), [customers]);
  const riders = users.filter((user) => user.role === 'rider');
  const activeRiders = riders.filter((rider) => rider.isActive);
  const unassignedCustomers = customers.filter((customer) => {
    const user = userById.get(customer.id);
    return user && !user.assignedRouteId && !user.assignedRiderId;
  });
  const directAssignments = customers.flatMap((customer) => {
    const user = userById.get(customer.id);
    return user?.assignedRiderId && !user.assignedRouteId ? [{ customer, user }] : [];
  });
  const selectedRoute = routes.find((route) => route.id === selectedRouteId) ?? null;
  const directCustomer = customers.find((customer) => customer.id === directCustomerId) ?? null;
  const directCustomerRecord = userById.get(directCustomerId);
  const routeCustomerCount = routes.reduce((count, route) => count + route.customers.length, 0);
  const selectedRouteCustomers = customerIds.flatMap((id) => {
    const customer = customerById.get(id);
    const routeCustomer = selectedRoute?.customers.find((item) => item.id === id);
    return customer || routeCustomer ? [{ id, name: customer?.name ?? routeCustomer!.name }] : [];
  });
  const assignmentEditingEnabled = Boolean(selectedRoute?.isActive || routeActive);

  function resetRouteForm() {
    setSelectedRouteId(null);
    setRouteName('');
    setRouteRiderId('');
    setRouteActive(true);
    setCustomerIds([]);
    setRouteReason('');
    setConfirmStartedRoute(false);
  }

  function resetDirectForm() {
    setDirectCustomerId('');
    setDirectRiderId('');
    setDirectReason('');
    setDirectConfirmStartedRoute(false);
  }

  function closeEditors() {
    if (busy) return;
    setEditorMode(null);
    setDirectEditorOpen(false);
    resetRouteForm();
    resetDirectForm();
    setError('');
    setMessage('');
  }

  function closeAfterSave(successMessage: string) {
    setEditorMode(null);
    setDirectEditorOpen(false);
    resetRouteForm();
    resetDirectForm();
    setError('');
    setMessage(successMessage);
  }

  async function openCreateRoute() {
    setError('');
    setMessage('');
    resetRouteForm();
    setBusy(true);
    const latest = await load(true);
    setBusy(false);
    if (latest) setEditorMode('create');
  }

  async function openRouteEditor(routeId: string) {
    setError('');
    setMessage('');
    setBusy(true);
    const latest = await load(true);
    setBusy(false);
    if (!latest) return;
    const route = latest.routes.find((item) => item.id === routeId);
    if (!route) {
      setError('This delivery route is no longer available. Refresh the list and try again.');
      return;
    }
    setSelectedRouteId(route.id);
    setRouteName(route.name);
    setRouteRiderId(route.riderId);
    setRouteActive(route.isActive);
    setCustomerIds(route.customers.map((customer) => customer.id));
    setRouteReason('');
    setConfirmStartedRoute(false);
    setEditorMode('edit');
    setDirectEditorOpen(false);
  }

  async function openDirectEditor(customerId: string) {
    setError('');
    setMessage('');
    resetDirectForm();
    setBusy(true);
    const latest = await load(true);
    setBusy(false);
    if (!latest) return;
    const customerRecord = latest.users.find((user) => user._id === customerId);
    if (!customerRecord || customerRecord.role !== 'consumer') {
      setError('This customer is no longer available. Refresh the list and try again.');
      return;
    }
    setDirectCustomerId(customerId);
    setDirectRiderId(customerRecord.assignedRiderId ?? '');
    setEditorMode(null);
    setDirectEditorOpen(true);
  }

  async function createRoute() {
    if (busy) return;
    if (!routeName.trim() || routeName.trim().length > 100 || !routeRiderId) {
      setError('Enter a route name (up to 100 characters) and select an active rider.');
      return;
    }
    if (!accessToken) { setError('An Admin session is required.'); return; }
    setBusy(true);
    setError('');
    try {
      const created = await createAdminRoute(accessToken, { name: routeName.trim(), riderId: routeRiderId });
      const refreshed = await load(true);
      closeAfterSave(refreshed ? `Delivery route “${created.name}” created.` : `Delivery route “${created.name}” was created; refresh to load the updated route list.`);
      if (!refreshed) setError('The route was created, but the route list could not be refreshed.');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not create the delivery route.');
    } finally { setBusy(false); }
  }

  async function saveRoute() {
    if (!selectedRoute || !accessToken || busy) return;
    const originalCustomerIds = selectedRoute.customers.map(({ id }) => id);
    const assignmentsChanged = JSON.stringify(customerIds) !== JSON.stringify(originalCustomerIds);
    const details: Parameters<typeof updateAdminRoute>[2] = {};
    if (routeName.trim() !== selectedRoute.name) {
      if (!routeName.trim() || routeName.trim().length > 100) {
        setError('Route name must contain 1 to 100 characters.');
        return;
      }
      details.name = routeName.trim();
    }
    if (routeRiderId !== selectedRoute.riderId) details.riderId = routeRiderId;
    if (routeActive !== selectedRoute.isActive) details.isActive = routeActive;

    const riderChanged = details.riderId !== undefined;
    if ((riderChanged || assignmentsChanged) && !routeReason.trim()) {
      setError(riderChanged
        ? 'Enter a reason when changing the route’s rider.'
        : 'Enter a reason for changing this delivery route’s stops.');
      return;
    }
    if (riderChanged) {
      details.reason = routeReason.trim();
      details.confirmStartedRoute = confirmStartedRoute;
    }
    if (!assignmentsChanged && Object.keys(details).length === 0) {
      setMessage('No delivery route details or stops changed.');
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');
    try {
      const saveStops = async () => {
        if (!assignmentsChanged) return;
        await replaceAdminRouteStops(accessToken, selectedRoute.id, {
          customerIds,
          reason: routeReason.trim(),
          confirmStartedRoute,
        });
      };
      const saveDetails = async () => {
        if (Object.keys(details).length === 0) return;
        await updateAdminRoute(accessToken, selectedRoute.id, details);
      };

      // Routes can be deactivated only after their customer assignments are removed.
      if (details.isActive === false) {
        await saveStops();
        await saveDetails();
      } else {
        await saveDetails();
        await saveStops();
      }

      const refreshed = await load(true);
      if (refreshed) closeAfterSave('Delivery route details and ordered stops were saved.');
      else setError('Changes were saved, but the latest route data could not be loaded. Refresh before continuing.');
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      await load(true);
      setError(cause instanceof Error ? cause.message : 'Could not save delivery route changes. Your form values are preserved.');
    } finally { setBusy(false); }
  }

  async function saveDirectAssignment() {
    if (!directCustomerId || !accessToken || busy) return;
    if (!directReason.trim()) { setError('Enter a reason for the direct rider assignment.'); return; }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await assignAdminCustomerToRider(accessToken, directCustomerId, {
        riderId: directRiderId || null,
        reason: directReason.trim(),
        confirmStartedRoute: directConfirmStartedRoute,
      });
      const refreshed = await load(true);
      if (refreshed) {
        closeAfterSave(directRiderId
          ? `${result.name} is assigned directly to a rider. Any delivery route and stop order were cleared.`
          : `${result.name} is unassigned and was not added to another delivery route.`);
      } else {
        setDirectEditorOpen(false);
        resetDirectForm();
        setError('The assignment was saved, but customers could not be refreshed. Refresh before continuing.');
      }
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not update the customer’s direct rider assignment.');
    } finally { setBusy(false); }
  }

  function toggleCustomer(customerId: string) {
    setCustomerIds((current) => current.includes(customerId)
      ? current.filter((id) => id !== customerId)
      : [...current, customerId]);
  }

  function moveCustomer(customerId: string, direction: -1 | 1) {
    setCustomerIds((current) => {
      const index = current.indexOf(customerId);
      const targetIndex = index + direction;
      if (index < 0 || targetIndex < 0 || targetIndex >= current.length) return current;
      const next = [...current];
      [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
      return next;
    });
  }

  if (loading) return <AppScreen><StatePanel kind="loading" title="Loading delivery routes" message="Getting delivery routes, riders and customers from the Admin APIs." /></AppScreen>;

  return (
    <AppScreen scroll={false}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} />} contentContainerStyle={styles.content}>
        {error ? <StatePanel kind="error" title="Route management needs attention" message={error} /> : null}
        {message ? <StatePanel kind="success" title="Delivery route updated" message={message} /> : null}
        <ActionButton title="Refresh routes" disabled={refreshing || busy} onPress={() => void load(true)} />

        <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Text variant="heading">Overview</Text>
          <Text>{routes.length} delivery routes · {routes.filter((route) => route.isActive).length} active</Text>
          <Text>{routeCustomerCount} customers on routes · {unassignedCustomers.length} unassigned · {directAssignments.length} direct rider assignments</Text>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeading}>
            <Text variant="heading">Routes</Text>
            <ActionButton title="Create route" disabled={busy || activeRiders.length === 0} onPress={() => void openCreateRoute()} />
          </View>
          {activeRiders.length === 0 ? <Text style={{ color: theme.textSecondary }}>No active riders are available for route creation.</Text> : null}
          {routes.length === 0 ? <StatePanel title="No routes" message="No delivery routes were found. Create one to prepare ordered delivery stops." /> : routes.map((route) => (
            <View key={route.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="heading">{route.name}</Text>
              <Text>Rider: {route.riderName || 'Name unavailable'} · {route.isActive ? 'Active' : 'Inactive'}</Text>
              <Text>Customer stops: {route.customers.length}</Text>
              {route.customers.length === 0
                ? <Text style={{ color: theme.textSecondary }}>No customers assigned. This route remains available for future delivery stops.</Text>
                : route.customers.map((customer) => <Text key={customer.id} style={{ color: theme.textSecondary }}>Stop {customer.stopOrder}: {customer.name}</Text>)}
              <ActionButton title="Manage route and stops" disabled={busy} onPress={() => void openRouteEditor(route.id)} />
            </View>
          ))}
        </View>

        <View style={styles.section}>
          <Text variant="heading">Unassigned customers</Text>
          {unassignedCustomers.length === 0
            ? <StatePanel title="No unassigned customers" message="Every customer has a delivery route or a direct rider assignment." />
            : unassignedCustomers.map((customer) => (
              <View key={customer.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                <Text variant="heading">{customer.name}</Text>
                <Text>{customer.phone}{customer.address ? ` · ${customer.address}` : ''}</Text>
                {!customer.isActive ? <Text style={{ color: theme.textSecondary }}>Inactive customer</Text> : null}
                <ActionButton title="Assign directly to rider" disabled={busy} onPress={() => void openDirectEditor(customer.id)} />
              </View>
            ))}
        </View>

        <View style={styles.section}>
          <Text variant="heading">Direct rider assignments</Text>
          {directAssignments.length === 0
            ? <StatePanel title="No direct rider assignments" message="Customers assigned to delivery routes are shown with their route stops." />
            : directAssignments.map(({ customer, user }) => {
              const rider = userById.get(user.assignedRiderId!);
              return (
                <View key={customer.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
                  <Text variant="heading">{customer.name}</Text>
                  <Text>{customer.phone} · Rider: {rider?.name ?? 'Inactive or unavailable rider'}</Text>
                  <ActionButton title="Edit direct assignment" disabled={busy} onPress={() => void openDirectEditor(customer.id)} />
                </View>
              );
            })}
        </View>
      </ScrollView>

      <Modal visible={editorMode !== null} transparent animationType="slide" onRequestClose={closeEditors}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View style={[styles.modalCard, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <View style={styles.modalHeader}>
              <Text variant="heading" style={styles.modalTitle}>{editorMode === 'create' ? 'Create delivery route' : `Edit delivery route: ${selectedRoute?.name ?? ''}`}</Text>
              <ActionButton title="Close" disabled={busy} onPress={closeEditors} style={styles.closeButton} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.form}>
              <Text variant="heading">Route details</Text>
              <TextInput accessibilityLabel="Route name" value={routeName} onChangeText={setRouteName} maxLength={101} placeholder="Route name" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
              <Text>Select an active rider</Text>
              {editorMode === 'edit' && routeRiderId && !activeRiders.some((rider) => rider._id === routeRiderId)
                ? <Text style={{ color: theme.textSecondary }}>Current rider: {userById.get(routeRiderId)?.name ?? selectedRoute?.riderName ?? 'Inactive or unavailable rider'} (inactive)</Text>
                : null}
              {activeRiders.map((rider) => <ActionButton key={rider._id} title={`${routeRiderId === rider._id ? '✓ ' : ''}${rider.name} · ${rider.phone}`} style={routeRiderId === rider._id ? undefined : { backgroundColor: theme.secondaryAction }} disabled={busy} onPress={() => setRouteRiderId(rider._id)} />)}
              {editorMode === 'edit' ? <View style={styles.switchRow}><Text>Route active</Text><Switch value={routeActive} onValueChange={setRouteActive} disabled={busy} /></View> : null}

              {editorMode === 'edit' ? <>
                <Text variant="heading">Ordered delivery stops</Text>
                {!routeActive && selectedRouteCustomers.length > 0 ? <Text style={{ color: theme.danger }}>Remove every customer from this route before deactivating it.</Text> : null}
                {!routeActive ? <Text style={{ color: theme.danger }}>Activate this route before changing its customer stops.</Text> : null}
                {selectedRouteCustomers.length === 0
                  ? <Text style={{ color: theme.textSecondary }}>No customers assigned. The route remains available for future delivery stops.</Text>
                  : selectedRouteCustomers.map((customer, index) => (
                    <View key={customer.id} style={styles.stopRow}>
                      <Text style={styles.stopName}>Stop {index + 1}: {customer.name}</Text>
                      <ActionButton title="↑" accessibilityLabel={`Move ${customer.name} up`} disabled={busy || !assignmentEditingEnabled || index === 0} onPress={() => moveCustomer(customer.id, -1)} style={styles.orderButton} />
                      <ActionButton title="↓" accessibilityLabel={`Move ${customer.name} down`} disabled={busy || !assignmentEditingEnabled || index === selectedRouteCustomers.length - 1} onPress={() => moveCustomer(customer.id, 1)} style={styles.orderButton} />
                      <ActionButton title="Remove" disabled={busy || !assignmentEditingEnabled} onPress={() => toggleCustomer(customer.id)} style={{ backgroundColor: theme.secondaryAction }} />
                    </View>
                  ))}
                <Text>Add or reassign customers to this route</Text>
                {customers.filter((customer) => !customerIds.includes(customer.id)).map((customer) => {
                  const assignment = userById.get(customer.id);
                  const currentRoute = assignment?.assignedRouteId ? routes.find((route) => route.id === assignment.assignedRouteId) : null;
                  const currentRider = assignment?.assignedRiderId && !assignment.assignedRouteId ? userById.get(assignment.assignedRiderId) : null;
                  const currentAssignment = currentRoute
                    ? ` · currently on ${currentRoute.name}`
                    : currentRider ? ` · direct to ${currentRider.name}` : '';
                  return <ActionButton key={customer.id} title={`Add ${customer.name}${currentAssignment}`} style={{ backgroundColor: theme.secondaryAction }} disabled={busy || !assignmentEditingEnabled} onPress={() => toggleCustomer(customer.id)} />;
                })}
                <Text style={{ color: theme.textSecondary }}>Saving replaces this route’s ordered customer stops. Selected customers move from their previous route, and direct rider assignments are cleared.</Text>
                <TextInput value={routeReason} onChangeText={setRouteReason} placeholder="Reason for assignment changes" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
                <View style={styles.switchRow}><Text style={styles.grow}>Confirm changes on a started route</Text><Switch value={confirmStartedRoute} onValueChange={setConfirmStartedRoute} disabled={busy} /></View>
              </> : null}

              {error ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{error}</Text> : null}
              <View style={styles.formActions}>
                <ActionButton title="Cancel" disabled={busy} onPress={closeEditors} style={styles.cancelButton} />
                <ActionButton title={busy ? 'Saving…' : editorMode === 'create' ? 'Create route' : 'Save route'} disabled={busy || !routeRiderId} onPress={() => void (editorMode === 'create' ? createRoute() : saveRoute())} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={directEditorOpen} transparent animationType="slide" onRequestClose={closeEditors}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined} style={[styles.modalBackdrop, { backgroundColor: theme.scrim }]}>
          <View style={[styles.modalCard, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
            <View style={styles.modalHeader}>
              <Text variant="heading">Direct rider assignment</Text>
              <ActionButton title="Close" disabled={busy} onPress={closeEditors} style={styles.closeButton} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.form}>
              <Text>Select a customer</Text>
              {customers.map((customer) => <ActionButton key={customer.id} title={`${directCustomerId === customer.id ? '✓ ' : ''}${customer.name} · ${customer.phone}`} style={directCustomerId === customer.id ? undefined : { backgroundColor: theme.secondaryAction }} disabled={busy} onPress={() => {
                setDirectCustomerId(customer.id);
                setDirectRiderId(userById.get(customer.id)?.assignedRiderId ?? '');
                setDirectReason('');
                setDirectConfirmStartedRoute(false);
              }} />)}
              {directCustomer ? <>
                <Text>Current rider: {riders.find((rider) => rider._id === directCustomerRecord?.assignedRiderId)?.name ?? (directCustomerRecord?.assignedRiderId ? 'Inactive or unavailable rider' : 'None')}</Text>
                {directCustomerRecord?.assignedRouteId ? <Text>Current delivery route: {routes.find((route) => route.id === directCustomerRecord.assignedRouteId)?.name ?? 'Unavailable route'}</Text> : null}
                <Text>Select an active rider or clear the direct rider assignment</Text>
                <ActionButton title={`${directRiderId === '' ? '✓ ' : ''}No direct rider`} style={directRiderId === '' ? undefined : { backgroundColor: theme.secondaryAction }} disabled={busy} onPress={() => setDirectRiderId('')} />
                {activeRiders.map((rider) => <ActionButton key={rider._id} title={`${directRiderId === rider._id ? '✓ ' : ''}${rider.name} · ${rider.phone}`} style={directRiderId === rider._id ? undefined : { backgroundColor: theme.secondaryAction }} disabled={busy} onPress={() => setDirectRiderId(rider._id)} />)}
                <Text style={{ color: theme.textSecondary }}>
                  {directRiderId
                    ? 'Saving assigns this customer directly to the selected rider and clears any delivery route and stop order.'
                    : 'Saving removes the direct rider assignment and leaves the customer unassigned. No other delivery route will be selected automatically.'}
                </Text>
                <TextInput value={directReason} onChangeText={setDirectReason} placeholder="Reason for assignment changes" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, backgroundColor: theme.backgroundElement, borderColor: theme.border }]} />
                <View style={styles.switchRow}><Text style={styles.grow}>Confirm changes on a started route</Text><Switch value={directConfirmStartedRoute} onValueChange={setDirectConfirmStartedRoute} disabled={busy} /></View>
              </> : null}
              {error ? <Text accessibilityRole="alert" style={{ color: theme.danger }}>{error}</Text> : null}
              <View style={styles.formActions}>
                <ActionButton title="Cancel" disabled={busy} onPress={closeEditors} style={styles.cancelButton} />
                <ActionButton title={busy ? 'Saving…' : 'Save assignment'} disabled={busy || !directCustomerId} onPress={() => void saveDirectAssignment()} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: { gap: Spacing.three, paddingBottom: Spacing.five },
  section: { gap: Spacing.two },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  card: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.two },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 10, paddingHorizontal: Spacing.three },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end' },
  modalCard: { maxHeight: '92%', borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, padding: Spacing.three, gap: Spacing.two },
  modalHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: Spacing.two },
  modalTitle: { flex: 1, flexShrink: 1 },
  closeButton: { minHeight: 40, alignSelf: 'auto' },
  form: { gap: Spacing.two, paddingBottom: Spacing.three },
  formActions: { flexDirection: 'row', gap: Spacing.two },
  cancelButton: { flex: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  grow: { flex: 1 },
  stopRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
  stopName: { flex: 1 },
  orderButton: { minHeight: 38, paddingHorizontal: Spacing.two },
});
