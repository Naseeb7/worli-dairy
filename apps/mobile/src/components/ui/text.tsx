import type { ReactNode } from 'react';
import { Text as NativeText, type TextProps } from 'react-native';

import { Typography } from '@/constants/theme';

type TextVariant = keyof typeof Typography;

export function Text({ variant = 'body', children, style, ...props }: TextProps & { variant?: TextVariant; children: ReactNode }) {
  return <NativeText {...props} style={[Typography[variant], style]}>{children}</NativeText>;
}
