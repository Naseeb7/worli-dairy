import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Text } from './text';

export type NotificationKind = 'success' | 'error' | 'warning' | 'info';
type NotificationInput = { kind: NotificationKind; title: string; message: string };
type NotificationContextValue = {
  showNotification: (notification: NotificationInput) => void;
  notification: NotificationInput | null;
  dismissNotification: () => void;
};

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function useNotification() {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotification must be used inside NotificationProvider.');
  return context;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notification, setNotification] = useState<NotificationInput | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotification = useCallback((next: NotificationInput) => {
    if (timer.current) clearTimeout(timer.current);
    setNotification(next);
    timer.current = setTimeout(() => setNotification(null), next.kind === 'error' ? 6000 : 4000);
  }, []);
  const dismissNotification = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setNotification(null);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <NotificationContext.Provider value={{ showNotification, notification, dismissNotification }}>
      <View style={styles.root}>
        {children}
        <NotificationViewport />
      </View>
    </NotificationContext.Provider>
  );
}

/** Render this inside a native Modal when notifications must appear above the Modal window. */
export function NotificationViewport() {
  const { notification, dismissNotification } = useNotification();
  return notification ? <NotificationPopup notification={notification} onDismiss={dismissNotification} /> : null;
}

function NotificationPopup({ notification, onDismiss }: { notification: NotificationInput; onDismiss: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const color = notification.kind === 'error' ? theme.danger
    : notification.kind === 'success' ? theme.success
      : notification.kind === 'warning' ? theme.warning : theme.info;

  return (
    <View pointerEvents="box-none" style={[styles.overlay, { top: insets.top + Spacing.two }]}>
      <Pressable accessibilityRole="alert" accessibilityLabel={`${notification.title}. ${notification.message}`} onPress={onDismiss} style={[styles.popup, { backgroundColor: theme.backgroundElement, borderColor: color }]}>
        <Text variant="heading" style={{ color }}>{notification.title}</Text>
        <Text style={{ color: theme.text }}>{notification.message}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: { position: 'absolute', left: Spacing.three, right: Spacing.three, zIndex: 1000, alignItems: 'center' },
  popup: { width: '100%', maxWidth: 520, paddingHorizontal: Spacing.three, paddingVertical: Spacing.two, borderWidth: 1, borderRadius: 12, gap: Spacing.one, elevation: 5, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
});
