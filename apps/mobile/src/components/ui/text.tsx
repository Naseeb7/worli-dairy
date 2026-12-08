import type { ReactNode } from 'react';
import { Text as NativeText, type TextProps } from 'react-native';

import { Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type TextVariant = keyof typeof Typography;

export function Text({ variant = 'body', children, style, ...props }: TextProps & { variant?: TextVariant; children: ReactNode }) {
  const theme = useTheme();
  return <NativeText {...props} style={[Typography[variant], { color: theme.text }, style]}>{children}</NativeText>;
}
