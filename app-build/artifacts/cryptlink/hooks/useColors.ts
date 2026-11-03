import { useSyncExternalStore } from 'react';
import colors from '@/constants/colors';
import { getTheme, getThemeIconError, setTheme, subscribeTheme } from '@/lib/theme-store';

/** Active theme name (Navy default, independent of OS appearance). */
export function useThemeName() {
  return useSyncExternalStore(subscribeTheme, getTheme, getTheme);
}
export function useTheme() { return { theme: useThemeName(), setTheme }; }
export function useThemeIconError() {
  return useSyncExternalStore(subscribeTheme, getThemeIconError, getThemeIconError);
}

/** Color tokens of the active theme plus `radius`. Re-renders on switch, no remounts. */
export function useColors() {
  const theme = useThemeName();
  return { ...colors.themes[theme], radius: colors.radius };
}
