import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { DeliveryActionContract } from '@worli-dairy/shared';
import { ActionButton } from '@/components/ui/action-button';
import { StatePanel } from '@/components/ui/state-panel';
import { Text } from '@/components/ui/text';
import { Spacing } from '@/constants/theme';
import { isUnauthorizedError } from '@/features/auth/api';
import { useSession } from '@/features/auth/session-context';
import { useTheme } from '@/hooks/use-theme';
import { displayLabel } from '@/features/display-labels';
import { listDeliveryActionHistory } from './api';

export function DeliveryActionHistory({ orderId }: { orderId: string }) {
  const theme = useTheme();
  const { accessToken, signOut } = useSession();
  const [expanded, setExpanded] = useState(false);
  const [actions, setActions] = useState<DeliveryActionContract[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  async function loadHistory() {
    if (!accessToken) return;
    setLoading(true);
    setError('');
    try {
      setActions(await listDeliveryActionHistory(accessToken, orderId));
      setLoaded(true);
    } catch (cause) {
      if (isUnauthorizedError(cause)) signOut();
      setError(cause instanceof Error ? cause.message : 'Could not load delivery action history.');
    } finally {
      setLoading(false);
    }
  }

  function toggleHistory() {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    if (nextExpanded && !loaded) void loadHistory();
  }

  return (
    <View style={styles.container}>
      <ActionButton
        title={expanded ? 'Hide action history' : 'View action history'}
        style={{ backgroundColor: theme.backgroundSelected }}
        onPress={toggleHistory}
      />
      {expanded ? (
        <View style={styles.content}>
          {loaded ? <ActionButton title={loading ? 'Refreshing history…' : 'Refresh history'} disabled={loading} style={{ backgroundColor: theme.backgroundSelected }} onPress={() => void loadHistory()} /> : null}
          {loading ? <ActivityIndicator color={theme.primary} /> : null}
          {error ? <StatePanel kind="error" title="History could not load" message={error} /> : null}
          {error ? <ActionButton title="Try again" onPress={() => void loadHistory()} /> : null}
          {!loading && loaded && actions.length === 0 ? <StatePanel title="No delivery actions" message="There is no action history for this order yet." /> : null}
          {actions.map((action) => (
            <View key={action.id} style={[styles.action, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
              <Text variant="caption" style={{ color: theme.textSecondary }}>Action {action.id} · source {action.source}</Text>
              <Text variant="heading">{action.outcome === 'delivered' ? 'Delivered' : 'Not delivered'} · {displayLabel(action.status)}</Text>
              {action.reason ? <Text>Reason: {displayLabel(action.reason)}</Text> : null}
              <Text variant="caption" style={{ color: theme.textSecondary }}>Received: {formatTimestamp(action.serverReceivedAt)}</Text>
              {action.deviceTimestamp ? <Text variant="caption" style={{ color: theme.textSecondary }}>Device timestamp: {formatTimestamp(action.deviceTimestamp)}</Text> : null}
              {action.effectiveAt ? <Text variant="caption" style={{ color: theme.textSecondary }}>Effective: {formatTimestamp(action.effectiveAt)}</Text> : null}
              {action.processedAt ? <Text variant="caption" style={{ color: theme.textSecondary }}>Processed: {formatTimestamp(action.processedAt)}</Text> : null}
              {action.gps ? <Text variant="caption" style={{ color: theme.textSecondary }}>
                Device-reported GPS evidence: {action.gps.latitude}, {action.gps.longitude}
                {action.gps.accuracyMeters === undefined ? '' : ` · reported accuracy ${action.gps.accuracyMeters} m`}
                . This is evidence only; the app does not validate a geofence or GPS accuracy.
              </Text> : null}
              {action.reviewDecision ? <Text>Review: {action.reviewDecision}{action.reviewReason ? ` · ${action.reviewReason}` : ''}</Text> : null}
              {action.reviewedAt ? <Text variant="caption" style={{ color: theme.textSecondary }}>Reviewed: {formatTimestamp(action.reviewedAt)}</Text> : null}
              {action.reviewedBy ? <Text variant="caption" style={{ color: theme.textSecondary }}>Reviewer ID: {action.reviewedBy}</Text> : null}
              {action.riderId ? <Text variant="caption" style={{ color: theme.textSecondary }}>Rider ID: {action.riderId}</Text> : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function formatTimestamp(value: string): string {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? value : timestamp.toLocaleString();
}

const styles = StyleSheet.create({
  container: { gap: Spacing.two },
  content: { gap: Spacing.two },
  action: { padding: Spacing.three, borderWidth: 1, borderRadius: 14, gap: Spacing.one },
});
