/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://unistyl.es/), etc.
 */

import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#17231D',
    background: '#F7F8F5',
    backgroundElement: '#FFFFFF',
    backgroundSelected: '#E8EFE9',
    textSecondary: '#66736A',
    primary: '#176B45',
    onPrimary: '#FFFFFF',
    secondaryAction: '#52606D',
    success: '#18794E',
    warning: '#8A5700',
    info: '#1769AA',
    scrim: 'rgba(0,0,0,0.45)',
    border: '#DDE4DE',
    danger: '#B42318',
  },
  dark: {
    text: '#F2F7F3',
    background: '#111914',
    backgroundElement: '#1B261F',
    backgroundSelected: '#29382F',
    textSecondary: '#B1BDB4',
    primary: '#2F7A50',
    onPrimary: '#FFFFFF',
    secondaryAction: '#46584C',
    success: '#71D0A0',
    warning: '#F6C56B',
    info: '#7AC5F5',
    scrim: 'rgba(0,0,0,0.65)',
    border: '#34443A',
    danger: '#FF8A80',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light;

export const Typography = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '700' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
};

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
  seven: 48,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
