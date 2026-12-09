import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Text } from './text';

type ActionButtonProps = Omit<PressableProps, 'children' | 'style'> & {
  title: string;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

export function ActionButton({ title, children, style, ...props }: ActionButtonProps) {
  const theme = useTheme();
  const customBackground = StyleSheet.flatten(style)?.backgroundColor;
  const labelColor = customBackground === theme.background
    || customBackground === theme.backgroundElement
    || customBackground === theme.backgroundSelected
    ? theme.text
    : theme.onPrimary;

  return (
    <Pressable {...props} accessibilityRole="button" style={({ pressed }) => [styles.button, { backgroundColor: theme.primary, opacity: props.disabled ? 0.55 : pressed ? 0.82 : 1 }, style]}>
      {children ?? <Text style={[styles.label, { color: labelColor }]}>{title}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 52, justifyContent: 'center', alignItems: 'center', paddingHorizontal: Spacing.four, borderRadius: 14 },
  label: { fontWeight: '700' },
});
